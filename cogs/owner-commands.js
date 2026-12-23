// ════════════════════════════════════════════════
//  👑  Owner Commands Cog
//     أوامر المالك المتقدمة — جميعها محمية بـOwner check.
//     - /maintenance [enable/disable] [reason]
//     - /reload <cog>
//     - /broadcast <message> <target>
//     - /permissions-audit [guild_id]
//     - /bot-status
//     كل الأوامر مقيدة بالأونرز فقط.
// ════════════════════════════════════════════════

import {
    SlashCommandBuilder,
    EmbedBuilder,
    PermissionFlagsBits,
    ChannelType,
} from 'discord.js';
import { openDb } from '../lib/db-common.js';
import { existsSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureDataDir } from '../lib/data-dir.js';

import {
    isOwnerInteraction,
    maintenanceState,
    setMaintenanceEnabled,
    isMaintenanceEnabled,
    shouldBlockForMaintenance,
} from '../lib/owner-auth.js';
import { resolveOwnerIds } from '../lib/owners.js';
import {
    initOwnerLogSchema,
    logOwnerAction,
    listOwnerActions,
    countOwnerActions,
} from '../lib/owner-log.js';
import {
    addBotWhitelist,
    removeBotWhitelist,
    listBotWhitelist,
} from '../lib/security-phase3-db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = ensureDataDir();

const db = openDb(join(dataDir, 'owner.db'));
db.pragma('journal_mode = WAL');
initOwnerLogSchema(db);

const secDb = openDb(join(dataDir, 'security.db'));

// ── Maintenance state (في الذاكرة) ──
const maintState = maintenanceState();

// ── Owner gate — مصدر الحقيقة الواحد (lib/owners.js) ──
//  resolveOwnerIds: guild.ownerId أولًا ثم OWNER_IDS من الـenv.
//  ⚠️ ملاحظة أمان (fix/owner-infinite Task A): مالك السيرفر دلوقتي
//  معتمد كأونر في كل بوابات المالك هنا (maintenance/reload/broadcast/
//  permissions-audit/bot-status/owner-log) — ده مقصود وموثّق في CHANGES.md.
function ownerGuard(client, interaction) {
    const ids = resolveOwnerIds(client, interaction?.guild);
    if (!isOwnerInteraction(interaction, ids)) {
        return { ok: false, reply: '❌ هذا الأمر مخصص للمالك فقط.' };
    }
    return { ok: true };
}

export function setup(client) {
    // ── ضع الـowner IDs في client.ownerIds (من الـenv — نفس مصدر index.js) ──
    const envOwnerIds = (process.env.OWNER_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean);
    if (!client.ownerIds) client.ownerIds = new Set(envOwnerIds);
    for (const id of envOwnerIds) client.ownerIds.add(id);

    const cogsPath = join(__dirname);

    // ═══════════════════════════════════════
    //  /maintenance
    // ═══════════════════════════════════════
    const maintenanceCmd = {
        data: new SlashCommandBuilder()
            .setName('maintenance')
            .setDescription('تفعيل/تعطيل وضع الصيانة (Owner only)')
            .addStringOption(o => o
                .setName('mode')
                .setDescription('enable أو disable')
                .setRequired(true)
                .addChoices(
                    { name: 'تفعيل', value: 'enable' },
                    { name: 'تعطيل', value: 'disable' },
                ))
            .addStringOption(o => o
                .setName('reason')
                .setDescription('سبب الصيانة (اختياري)')
                .setRequired(false)
                .setMaxLength(200)),
        async execute(interaction) {
            const guard = ownerGuard(client, interaction);
            if (!guard.ok) return interaction.reply({ content: guard.reply, ephemeral: true });

            const mode = interaction.options.getString('mode');
            const reason = interaction.options.getString('reason');
            const enable = mode === 'enable';

            setMaintenanceEnabled(maintState, enable, reason, interaction.user.id);

            logOwnerAction(db, {
                owner_id: interaction.user.id,
                action: enable ? 'maintenance_enable' : 'maintenance_disable',
                guild_id: interaction.guild?.id ?? null,
                details: reason ?? null,
            });

            const embed = new EmbedBuilder()
                .setTitle(enable ? '🛠️ تم تفعيل وضع الصيانة' : '✅ تم إنهاء وضع الصيانة')
                .setColor(enable ? 0xf59e0b : 0x22c55e)
                .addFields(
                    { name: 'الحالة', value: enable ? 'مفعّل' : 'معطّل', inline: true },
                    { name: 'بواسطة', value: `<@${interaction.user.id}>`, inline: true },
                    { name: 'السبب', value: reason || '—', inline: false },
                )
                .setTimestamp();
            return interaction.reply({ embeds: [embed], ephemeral: true });
        },
    };

    // ═══════════════════════════════════════
    //  /reload
    // ═══════════════════════════════════════
    const reloadCmd = {
        data: new SlashCommandBuilder()
            .setName('reload')
            .setDescription('إعادة تحميل cog بدون restart (Owner only)')
            .addStringOption(o => o
                .setName('cog')
                .setDescription('اسم ملف الـcog بدون .js')
                .setRequired(true)),
        async execute(interaction) {
            const guard = ownerGuard(client, interaction);
            if (!guard.ok) return interaction.reply({ content: guard.reply, ephemeral: true });

            const cogName = interaction.options.getString('cog');
            // تنظيف الاسم
            const safeName = cogName.replace(/[^a-zA-Z0-9_-]/g, '');
            if (!safeName) {
                return interaction.reply({ content: '❌ اسم cog غير صالح.', ephemeral: true });
            }
            const filePath = join(cogsPath, `${safeName}.js`);
            if (!existsSync(filePath)) {
                return interaction.reply({
                    content: `❌ الـcog غير موجود: \`${safeName}.js\``,
                    ephemeral: true,
                });
            }

            try {
                // تفريغ الـcache
                const fileUrl = pathToFileURL(filePath).href + '?t=' + Date.now();
                const mod = await import(fileUrl);
                if (typeof mod.setup !== 'function') {
                    return interaction.reply({
                        content: `❌ الـmodule \`${safeName}\` لا يصدّر \`setup\`.`,
                        ephemeral: true,
                    });
                }
                mod.setup(client);

                logOwnerAction(db, {
                    owner_id: interaction.user.id,
                    action: 'reload_cog',
                    details: safeName,
                });

                return interaction.reply({
                    content: `✅ تم إعادة تحميل \`${safeName}\`.`,
                    ephemeral: true,
                });
            } catch (err) {
                console.error(`[reload] ${safeName}:`, err);
                return interaction.reply({
                    content: `❌ فشل التحميل: ${err.message}`,
                    ephemeral: true,
                });
            }
        },
    };

    // ═══════════════════════════════════════
    //  /broadcast
    // ═══════════════════════════════════════
    const broadcastCmd = {
        data: new SlashCommandBuilder()
            .setName('broadcast')
            .setDescription('إرسال إشعار لكل السيرفرات (Owner only)')
            .addStringOption(o => o
                .setName('message')
                .setDescription('نص الإعلان')
                .setRequired(true)
                .setMaxLength(1500))
            .addStringOption(o => o
                .setName('target')
                .setDescription('من يستلم الإعلان')
                .setRequired(true)
                .addChoices(
                    { name: 'كل السيرفرات', value: 'all' },
                    { name: 'فقط الأونرز', value: 'owners' },
                )),
        async execute(interaction) {
            const guard = ownerGuard(client, interaction);
            if (!guard.ok) return interaction.reply({ content: guard.reply, ephemeral: true });

            const message = interaction.options.getString('message');
            const target = interaction.options.getString('target');

            await interaction.deferReply({ ephemeral: true });

            let sent = 0, failed = 0, skipped = 0;
            const guilds = [...client.guilds.cache.values()];

            for (const guild of guilds) {
                try {
                    let recipient = null;
                    if (target === 'owners') {
                        const ownerMember = await guild.fetchOwner().catch(() => null);
                        recipient = ownerMember?.user;
                    } else {
                        // ابحث عن أول قناة text-based متاحة (يفضل system)
                        recipient = guild.systemChannel
                            ?? guild.channels.cache.find(c =>
                                c.type === ChannelType.GuildText
                                && c.permissionsFor(guild.members.me).has('SendMessages')
                            );
                    }
                    if (!recipient) { skipped++; continue; }

                    const embed = new EmbedBuilder()
                        .setTitle('📢 إعلان رسمي')
                        .setDescription(message)
                        .setColor(0x8b5cf6)
                        .setFooter({ text: 'من إدارة البوت' })
                        .setTimestamp();

                    if (typeof recipient.send === 'function') {
                        await recipient.send({ embeds: [embed] });
                    } else if (recipient.isTextBased?.()) {
                        await recipient.send({ embeds: [embed] });
                    } else {
                        skipped++;
                        continue;
                    }
                    sent++;
                } catch (err) {
                    failed++;
                    console.error(`[broadcast] ${guild.id}:`, err.message);
                }
            }

            logOwnerAction(db, {
                owner_id: interaction.user.id,
                action: 'broadcast',
                details: `target=${target} sent=${sent} failed=${failed} skipped=${skipped}`,
            });

            return interaction.editReply({
                embeds: [
                    new EmbedBuilder()
                        .setTitle('📤 نتيجة الـBroadcast')
                        .setColor(0x8b5cf6)
                        .addFields(
                            { name: 'تم الإرسال', value: `${sent}`, inline: true },
                            { name: 'فشل', value: `${failed}`, inline: true },
                            { name: 'تم التخطي', value: `${skipped}`, inline: true },
                        )
                        .setTimestamp(),
                ],
            });
        },
    };

    // ═══════════════════════════════════════
    //  /permissions-audit
    // ═══════════════════════════════════════
    const auditCmd = {
        data: new SlashCommandBuilder()
            .setName('permissions-audit')
            .setDescription('فحص صلاحيات البوت في سيرفر (Owner only)')
            .addStringOption(o => o
                .setName('guild_id')
                .setDescription('ID السيرفر (افتراضي: الحالي)')
                .setRequired(false)),
        async execute(interaction) {
            const guard = ownerGuard(client, interaction);
            if (!guard.ok) return interaction.reply({ content: guard.reply, ephemeral: true });

            const targetId = interaction.options.getString('guild_id') ?? interaction.guild?.id;
            if (!targetId) {
                return interaction.reply({ content: '❌ حدد guild_id.', ephemeral: true });
            }
            const guild = client.guilds.cache.get(targetId);
            if (!guild) {
                return interaction.reply({
                    content: `❌ البوت ليس في هذا السيرفر: \`${targetId}\``,
                    ephemeral: true,
                });
            }

            const me = guild.members.me ?? await guild.members.fetchMe().catch(() => null);
            if (!me) {
                return interaction.reply({
                    content: `❌ تعذّر جلب member البوت في \`${targetId}\`.`,
                    ephemeral: true,
                });
            }

            const criticalPerms = [
                'Administrator', 'ManageGuild', 'ManageRoles',
                'ManageChannels', 'BanMembers', 'KickMembers',
                'ManageWebhooks', 'SendMessages', 'ReadMessageHistory',
            ];

            const missing = criticalPerms.filter(p => !me.permissions.has(p));

            logOwnerAction(db, {
                owner_id: interaction.user.id,
                action: 'permissions_audit',
                guild_id: targetId,
                details: missing.length ? `missing=${missing.join(',')}` : 'all_ok',
            });

            const embed = new EmbedBuilder()
                .setTitle(`🔍 صلاحيات البوت — ${guild.name}`)
                .setColor(missing.length ? 0xef4444 : 0x22c55e)
                .addFields(
                    { name: 'السيرفر', value: `${guild.name} (\`${guild.id}\`)`, inline: false },
                    { name: 'الحالة', value: missing.length ? `⚠️ ينقص ${missing.length} صلاحية` : '✅ كل الصلاحيات موجودة', inline: false },
                    { name: 'الصلاحيات الناقصة', value: missing.length ? missing.map(p => `\`${p}\``).join(', ') : '—', inline: false },
                )
                .setTimestamp();
            return interaction.reply({ embeds: [embed], ephemeral: true });
        },
    };

    // ═══════════════════════════════════════
    //  /bot-status
    // ═══════════════════════════════════════
    const statusCmd = {
        data: new SlashCommandBuilder()
            .setName('bot-status')
            .setDescription('عرض حالة البوت والأنظمة (Owner only)'),
        async execute(interaction) {
            const guard = ownerGuard(client, interaction);
            if (!guard.ok) return interaction.reply({ content: guard.reply, ephemeral: true });

            const mem = process.memoryUsage();
            const embed = new EmbedBuilder()
                .setTitle('🤖 حالة البوت')
                .setColor(0x22c55e)
                .addFields(
                    { name: 'السيرفرات', value: `${client.guilds.cache.size}`, inline: true },
                    { name: 'الأوامر المحملة', value: `${client.slashCommands?.size ?? 0}`, inline: true },
                    { name: 'الأعضاء في الكاش', value: `${client.users.cache.size}`, inline: true },
                    { name: 'الصيانة', value: isMaintenanceEnabled(maintState) ? `🛠️ مفعّل (${maintState.reason ?? 'بدون سبب'})` : '✅ معطّلة', inline: true },
                    { name: 'RSS', value: `${(mem.rss / 1024 / 1024).toFixed(1)} MB`, inline: true },
                    { name: 'Heap', value: `${(mem.heapUsed / 1024 / 1024).toFixed(1)} MB`, inline: true },
                    { name: 'Uptime', value: `${Math.floor(process.uptime() / 60)} دقيقة`, inline: true },
                    { name: 'Ping', value: `${Math.round(client.ws.ping)} ms`, inline: true },
                    { name: 'سجلات المالك', value: `${countOwnerActions(db)}`, inline: true },
                )
                .setTimestamp();
            return interaction.reply({ embeds: [embed], ephemeral: true });
        },
    };

    // ═══════════════════════════════════════
    //  /owner-log
    // ═══════════════════════════════════════
    const logCmd = {
        data: new SlashCommandBuilder()
            .setName('owner-log')
            .setDescription('عرض آخر إجراءات المالك (Owner only)')
            .addIntegerOption(o => o
                .setName('limit')
                .setDescription('عدد السجلات')
                .setMinValue(1)
                .setMaxValue(50)
                .setRequired(false)),
        async execute(interaction) {
            const guard = ownerGuard(client, interaction);
            if (!guard.ok) return interaction.reply({ content: guard.reply, ephemeral: true });

            const limit = interaction.options.getInteger('limit') ?? 10;
            const actions = listOwnerActions(db, limit);

            if (actions.length === 0) {
                return interaction.reply({ content: '⚠️ لا توجد سجلات.', ephemeral: true });
            }
            const lines = actions.map((a, i) =>
                `**${i + 1}.** \`${a.action}\` بواسطة <@${a.owner_id}> في ${a.created_at}${
                    a.details ? ` — ${a.details}` : ''
                }${a.guild_id ? ` (guild: ${a.guild_id})` : ''}`
            );
            const embed = new EmbedBuilder()
                .setTitle(`📜 آخر ${actions.length} إجراءات`)
                .setColor(0x8b5cf6)
                .setDescription(lines.join('\n'))
                .setTimestamp();
            return interaction.reply({ embeds: [embed], ephemeral: true });
        },
    };

    // ═══════════════════════════════════════
    //  /whitelist-bot
    // ═══════════════════════════════════════
    const whitelistBotCmd = {
        data: new SlashCommandBuilder()
            .setName('whitelist-bot')
            .setDescription('إدارة القائمة البيضاء للبوتات المصرح بها في السيرفر (Owner only)')
            .addSubcommand(sub => sub
                .setName('add')
                .setDescription('إضافة بوت إلى القائمة البيضاء (يسمح له بالدخول دون طرد)')
                .addStringOption(o => o
                    .setName('bot_id')
                    .setDescription('ID البوت أو منشن البوت')
                    .setRequired(true))
                .addStringOption(o => o
                    .setName('note')
                    .setDescription('ملاحظة أو اسم البوت (اختياري)')
                    .setRequired(false)))
            .addSubcommand(sub => sub
                .setName('remove')
                .setDescription('إزالة بوت من القائمة البيضاء')
                .addStringOption(o => o
                    .setName('bot_id')
                    .setDescription('ID البوت المراد إزالته')
                    .setRequired(true)))
            .addSubcommand(sub => sub
                .setName('list')
                .setDescription('عرض قائمة البوتات المصرح بها في السيرفر')),
        async execute(interaction) {
            const guard = ownerGuard(client, interaction);
            if (!guard.ok) return interaction.reply({ content: guard.reply, ephemeral: true });

            const sub = interaction.options.getSubcommand();
            const guildId = interaction.guild?.id;
            if (!guildId) return interaction.reply({ content: '❌ يجب استخدام الأمر داخل سيرفر.', ephemeral: true });

            if (sub === 'add') {
                const rawId = interaction.options.getString('bot_id', true).trim().replace(/[<@!>]/g, '');
                const note = interaction.options.getString('note') || 'Authorized bot';

                if (!/^\d{17,20}$/.test(rawId)) {
                    return interaction.reply({ content: '❌ صيغة ID غير صحيحة، يجب أن يكون 17-20 رقماً.', ephemeral: true });
                }

                addBotWhitelist(secDb, guildId, rawId, `${interaction.user.tag}: ${note}`);
                logOwnerAction(db, {
                    owner_id: interaction.user.id,
                    action: 'whitelist_bot_add',
                    guild_id: guildId,
                    details: `bot_id=${rawId} note=${note}`,
                });

                const botUser = await client.users.fetch(rawId).catch(() => null);
                const botName = botUser ? `${botUser.tag} (<@${rawId}>)` : `<@${rawId}> (\`${rawId}\`)`;

                const embed = new EmbedBuilder()
                    .setTitle('✅ تم إضافة البوت إلى القائمة البيضاء')
                    .setColor(0x22c55e)
                    .setDescription(`تم السماح للبوت **${botName}** بالانضمام والعمل في السيرفر دون أن يتعرض للطرد التلقائي.`)
                    .addFields(
                        { name: 'ID البوت', value: `\`${rawId}\``, inline: true },
                        { name: 'بواسطة', value: `<@${interaction.user.id}>`, inline: true },
                        { name: 'ملاحظة', value: note, inline: true }
                    )
                    .setTimestamp();

                return interaction.reply({ embeds: [embed] });
            }

            if (sub === 'remove') {
                const rawId = interaction.options.getString('bot_id', true).trim().replace(/[<@!>]/g, '');
                removeBotWhitelist(secDb, guildId, rawId);

                logOwnerAction(db, {
                    owner_id: interaction.user.id,
                    action: 'whitelist_bot_remove',
                    guild_id: guildId,
                    details: `bot_id=${rawId}`,
                });

                const embed = new EmbedBuilder()
                    .setTitle('🗑️ تم إزالة البوت من القائمة البيضاء')
                    .setColor(0xef4444)
                    .setDescription(`تم حذف البوت \`${rawId}\` من القائمة البيضاء. إذا حاول الدخول مرة أخرى سيتم طرده.`)
                    .setTimestamp();

                return interaction.reply({ embeds: [embed] });
            }

            if (sub === 'list') {
                const list = listBotWhitelist(secDb, guildId);
                const envBots = (process.env.BOT_WHITELIST_IDS || '')
                    .split(',')
                    .map(s => s.trim())
                    .filter(Boolean);

                const lines = [];
                if (envBots.length > 0) {
                    lines.push('**⚙️ من إعدادات البيئة (ENV):**');
                    for (const bid of envBots) {
                        lines.push(`• <@${bid}> (\`${bid}\`)`);
                    }
                    lines.push('');
                }

                if (list.length > 0) {
                    lines.push('**🗄️ من قاعدة البيانات المباشرة:**');
                    for (const item of list) {
                        lines.push(`• <@${item.bot_id}> (\`${item.bot_id}\`) — أضيف في: \`${item.created_at}\``);
                    }
                }

                if (lines.length === 0) {
                    return interaction.reply({ content: 'ℹ️ لا توجد بوتات مسجلة في القائمة البيضاء حالياً.', ephemeral: true });
                }

                const embed = new EmbedBuilder()
                    .setTitle('🤖 قائمة البوتات المصرح بها (Bot Whitelist)')
                    .setColor(0x38bdf8)
                    .setDescription(lines.join('\n'))
                    .setFooter({ text: 'هذه البوتات مسموح بدخولها دون طرد تلقائي' })
                    .setTimestamp();

                return interaction.reply({ embeds: [embed] });
            }
        },
    };

    for (const cmd of [maintenanceCmd, reloadCmd, broadcastCmd, auditCmd, statusCmd, logCmd, whitelistBotCmd]) {
        client.slashCommands.set(cmd.data.name, cmd);
    }

    // ═══════════════════════════════════════
    //  Maintenance guard على باقي الـcommands
    //  (يصدّ أي command من غير الأونرز عند تفعيل الصيانة)
    //
    //  NOTE: Discord.js runs *every* `interactionCreate` listener, so a
    //  listener here could only reply “maintenance” while index.js still
    //  executed the command. We therefore expose the check as a function
    //  that the central dispatcher (index.js) calls before `execute()`.
    // ═══════════════════════════════════════
    const ownerOnlyCommands = new Set([
        'maintenance', 'reload', 'broadcast',
        'permissions-audit', 'bot-status', 'owner-log', 'whitelist-bot',
    ]);
    client.maintenanceGuard = (interaction) => {
        if (ownerOnlyCommands.has(interaction.commandName)) return false;
        const decision = shouldBlockForMaintenance(maintState, interaction, resolveOwnerIds(client, interaction?.guild));
        if (!decision.block) return false;
        try { interaction.reply({ content: decision.message, ephemeral: true }).catch(() => {}); } catch { /* already replied */ }
        return true;
    };
}
