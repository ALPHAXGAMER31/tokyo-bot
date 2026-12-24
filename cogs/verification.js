// ════════════════════════════════════════════════
//  🔒  Verification Cog
//     - /verify-embed: يرسل embed بزر تحقق
//     - /verify-config set/view: يضبط الإعدادات
//     - Button "Verify" handler: يفتح Modal CAPTCHA
//     - Modal submit: يفحص الإجابة + عمر الحساب
//     - log channel: تسجيل كل محاولة
// ════════════════════════════════════════════════

import {
    SlashCommandBuilder,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    PermissionFlagsBits,
    ComponentType,
    StringSelectMenuBuilder,
} from 'discord.js';
import { openDb } from '../lib/db-common.js';
import { join } from 'node:path';
import { ensureDataDir } from '../lib/data-dir.js';

import {
    generateCaptcha,
    isCaptchaAnswerCorrect,
    rejectionReason,
    resolveVerificationMode,
} from '../lib/verification.js';
import {
    initVerificationSchema,
    getVerificationConfig,
    setVerificationConfig,
    logVerificationAttempt,
} from '../lib/verification-db.js';
import { createMenuRegistry } from '../lib/menu-registry.js';

const dataDir = ensureDataDir();

const db = openDb(join(dataDir, 'verification.db'));
db.pragma('journal_mode = WAL');
initVerificationSchema(db);

// In-memory captcha store: key = `${guildId}:${userId}` → { question, answer, expiresAt }
const pendingCaptchas = new Map();
const CAPTCHA_TTL_MS = 60 * 1000;

// رتب "غير متحقق" اللي بنشيلها لحظة ما العضو يعدّي التحقق (يفكّ الحصر التام فورًا)
const UNVERIFIED_ROLE_ID = process.env.UNVERIFIED_ROLE_ID || '1558925400384733264';
const LEGACY_UNVERIFIED_ROLE_ID = process.env.LEGACY_UNVERIFIED_ROLE_ID || '1539284350053654558';

async function clearUnverifiedRoles(member) {
    for (const roleId of [UNVERIFIED_ROLE_ID, LEGACY_UNVERIFIED_ROLE_ID]) {
        if (roleId && member.roles.cache.has(roleId)) {
            await member.roles.remove(roleId, 'Verification: member verified').catch(() => {});
        }
    }
}

// ── أقسام شروط السيرفر (Terms Accordion) ──
const TERMS_SECTIONS = [
    {
        value: 'membership',
        emoji: '🛡️',
        label: 'شروط العضوية',
        text:
            '— الحساب لازم يعدّي التحقق ✅\n' +
            '— ممنوع الدخول بأكتر من حساب\n' +
            '— التحقق بيديك رتبة Verified وتشوف باقي السيرفر',
    },
    {
        value: 'conduct',
        emoji: '🤝',
        label: 'قواعد السلوك',
        text:
            '— احترم الكل، مفيش تنمّر أو إهانة\n' +
            '— اكتب في القناة الصح لكل موضوع\n' +
            '— ساعد غيرك وكن قدوة حلوة',
    },
    {
        value: 'forbidden',
        emoji: '🚫',
        label: 'الممنوعات',
        text:
            '— ممنوع السبام والـ toxicity\n' +
            '— ممنوع نشر روابط أو سكربتات مش مصرّح بيها\n' +
            '— ممنوع الإعلانات الخارجة عن السيرفر',
    },
    {
        value: 'penalties',
        emoji: '⚠️',
        label: 'العقوبات',
        text:
            '— مخالفة بسيطة = إنذار\n' +
            '— تكرار المخالفة = كتم/طرد مؤقت\n' +
            '— الخروقات الخطيرة = بان نهائي',
    },
];

// روم الترحيب الصوتي إذا اتُضبط في .env (اختياري — ننقل العضو له بعد التحقق لو كان في VC)
const WELCOME_VOICE_CHANNEL_ID = process.env.WELCOME_CHANNEL_ID ? String(process.env.WELCOME_CHANNEL_ID).trim() : null;
// لافتة روم الترحيب النصي اللي بنوجّه لها العضو بعد التحقق
const WELCOME_MENTION = process.env.WELCOME_CHANNEL_ID
    ? `\n🎉 اتفتح لك السيرفر كله — أهلاً بيك في <#${String(process.env.WELCOME_CHANNEL_ID).trim()}>`
    : '';

async function autoMoveToWelcome(member) {
    try {
        if (!WELCOME_VOICE_CHANNEL_ID || !member.voice?.channel) return;
        const welcomeCh = await member.guild.channels.fetch(WELCOME_VOICE_CHANNEL_ID).catch(() => null);
        if (welcomeCh?.isVoiceBased?.()) await member.voice.setChannel(welcomeCh);
    } catch (_) {}
}

function setPending(guildId, userId, captcha) {
    pendingCaptchas.set(`${guildId}:${userId}`, {
        ...captcha,
        expiresAt: Date.now() + CAPTCHA_TTL_MS,
    });
}
function getPending(guildId, userId) {
    const key = `${guildId}:${userId}`;
    const entry = pendingCaptchas.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
        pendingCaptchas.delete(key);
        return null;
    }
    return entry;
}
function clearPending(guildId, userId) {
    pendingCaptchas.delete(`${guildId}:${userId}`);
}

// ── Helper: send verification log to configured channel ──
async function sendLog(client, config, embed) {
    if (!config?.log_channel_id) return;
    try {
        const channel = await client.channels.fetch(config.log_channel_id);
        if (channel?.isTextBased?.()) await channel.send({ embeds: [embed] });
    } catch (err) {
        console.error('[verification] failed to send log:', err.message);
    }
}

function accountAgeDays(user) {
    const createdMs = user?.createdAt ? new Date(user.createdAt).getTime() : NaN;
    return Number.isFinite(createdMs) ? Math.floor((Date.now() - createdMs) / 86_400_000) : null;
}

function buildSuccessLogEmbed(user, ageDays = accountAgeDays(user)) {
    return new EmbedBuilder()
        .setAuthor({ name: '✅ تحقق ناجح', iconURL: user.displayAvatarURL() })
        .setColor(0x22c55e)
        .setDescription(`<@${user.id}> اجتازت عملية التحقق بنجاح 🎉`)
        .addFields(
            { name: 'الاسم',      value: user.username,     inline: true },
            { name: 'عمر الحساب', value: ageDays == null ? 'غير معروف' : `${ageDays} يوم`, inline: true },
            { name: 'المعرف',     value: `\`${user.id}\``,   inline: true },
        )
        .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • سجل التحقق' })
        .setTimestamp();
}
function buildFailureLogEmbed(user, reason, ageDays) {
    return new EmbedBuilder()
        .setAuthor({ name: '❌ تحقق مرفوض', iconURL: user.displayAvatarURL() })
        .setColor(0xef4444)
        .setDescription(`<@${user.id}> رُفض طلب التحقق الخاص بها`)
        .addFields(
            { name: 'الاسم',   value: user.username,      inline: true },
            { name: 'السبب',   value: rejectionReason(reason, { ageDays }), inline: false },
            { name: 'المعرف',  value: `\`${user.id}\``,    inline: true },
        )
        .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • سجل التحقق' })
        .setTimestamp();
}

export function setup(client) {
    if (process.env.VERIFICATION_ENABLED === 'false') {
        console.log('  ⏭️  [verification] disabled via VERIFICATION_ENABLED=false');
        return;
    }
    if (!client.menuRegistry) client.menuRegistry = createMenuRegistry();
    const reg = client.menuRegistry;

    // ═══════════════════════════════════════════════════════════
    //  🔧 verify-config (set|view) — modal-based editor
    // ═══════════════════════════════════════════════════════════
    reg.register({
        scope: 'mod', section: 'systems',
        id: 'verify-config',
        label: '🔒 إعدادات التحقق',
        emoji: '✅',
        description: 'تفعيل/تعطيل، رتبة التحقق، CAPTCHA، قناة السجل',
        usage: '/tokyo-admin → "إعدادات التحقق" → تعديل',
        button: { customId: 'verify:config:open', label: '✅ تعديل', style: 'Primary' },
        handler: async (ctx) => {
            const interaction = ctx.interaction;
            if (!interaction) return { ok: false, error: 'no interaction' };
            try { await interaction.deferReply({ ephemeral: true }); } catch {}
            const cfg = getVerificationConfig(db, interaction.guild.id);
            await interaction.editReply({
                embeds: [renderVerifyConfigEmbed(cfg)],
                components: [verifyConfigEditRow],
            });
            return { ok: true };
        },
    });

    const verifyConfigEditRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('verify:config:edit')
            .setLabel('✏️ تعديل إعدادات التحقق')
            .setStyle(ButtonStyle.Primary),
    );

    function renderVerifyConfigEmbed(cfg) {
        return new EmbedBuilder()
            .setTitle('🔧 إعدادات التحقق')
            .setColor(0x8b5cf6)
            .addFields(
                { name: 'الحالة', value: cfg?.enabled ? '✅ مفعّل' : '⛔ معطّل', inline: true },
                { name: 'الرتبة', value: cfg?.role_id ? `<@&${cfg.role_id}>` : '—', inline: true },
                { name: 'CAPTCHA', value: cfg?.captcha_enabled ? '✅' : '⛔', inline: true },
                { name: 'روم اللوج', value: cfg?.log_channel_id ? `<#${cfg.log_channel_id}>` : '—', inline: true },
            )
            .setTimestamp();
    }

    // ═══════════════════════════════════════════════════════════
    //  Modal handlers for verify-config edit
    // ═══════════════════════════════════════════════════════════
    client.on('interactionCreate', async (interaction) => {
        if (interaction.isButton?.() && interaction.customId === 'verify:config:edit') {
            const cfg = getVerificationConfig(db, interaction.guild.id);
            const modal = new ModalBuilder()
                .setCustomId('verify:config:modal')
                .setTitle('🔒 تعديل إعدادات التحقق');
            const enabled = new TextInputBuilder()
                .setCustomId('enabled')
                .setLabel('1=مفعّل، 0=معطّل')
                .setStyle(TextInputStyle.Short)
                .setValue(`${cfg?.enabled ? 1 : 0}`)
                .setRequired(true);
            const roleId = new TextInputBuilder()
                .setCustomId('role_id')
                .setLabel('ID رتبة التحقق (اختياري)')
                .setStyle(TextInputStyle.Short)
                .setValue(`${cfg?.role_id ?? ''}`)
                .setRequired(false);
            const captcha = new TextInputBuilder()
                .setCustomId('captcha_enabled')
                .setLabel('CAPTCHA: 1=مفعّل، 0=معطّل')
                .setStyle(TextInputStyle.Short)
                .setValue(`${cfg?.captcha_enabled ? 1 : 0}`)
                .setRequired(true);
            const logch = new TextInputBuilder()
                .setCustomId('log_channel')
                .setLabel('ID قناة السجل (اختياري)')
                .setStyle(TextInputStyle.Short)
                .setValue(`${cfg?.log_channel_id ?? ''}`)
                .setRequired(false);
            modal.addComponents(
                new ActionRowBuilder().addComponents(enabled),
                new ActionRowBuilder().addComponents(roleId),
                new ActionRowBuilder().addComponents(captcha),
                new ActionRowBuilder().addComponents(logch),
            );
            return interaction.showModal(modal);
        }
        if (interaction.isModalSubmit?.() && interaction.customId === 'verify:config:modal') {
            try { await interaction.deferReply({ ephemeral: true }); } catch {}
            const enabled = interaction.fields.getTextInputValue('enabled') === '1';
            const role = interaction.fields.getTextInputValue('role_id').trim().replace(/[<>#&@]/g, '');
            const captcha = interaction.fields.getTextInputValue('captcha_enabled') === '1';
            const logch = interaction.fields.getTextInputValue('log_channel').trim().replace(/[<>#]/g, '');
            const partial = { enabled, captcha_enabled: captcha };
            if (role) partial.role_id = role;
            if (logch) partial.log_channel_id = logch;
            setVerificationConfig(db, interaction.guild.id, partial);
            await interaction.editReply({ content: '✅ تم تحديث إعدادات التحقق.' });
            return;
        }
    });

    // ── Button click: grant role directly ──

    // ── Button click: grant role directly ──
    client.on('interactionCreate', async (interaction) => {
        if (!interaction.isButton()) return;
        if (interaction.customId !== 'verify_open') return;

        const config = getVerificationConfig(db, interaction.guild.id);
        if (!config?.enabled) {
            return interaction.reply({ content: '⚠️ نظام التحقق غير مفعّل.', ephemeral: true });
        }

        const verifiedRoleId = config?.role_id || process.env.VERIFIED_ROLE_ID || '1558925386786799687';

        // Already verified?
        const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
        if (member?.roles?.cache?.has(verifiedRoleId)) {
            return interaction.reply({ content: rejectionReason('already_verified'), ephemeral: true });
        }

        const mode = resolveVerificationMode(config);

        // Mode: button-only → grant role immediately, no questions
        if (mode === 'button') {
            try {
                await member.roles.add(verifiedRoleId);
            } catch (err) {
                return interaction.reply({
                    content: `❌ تعذر منح الرتبة (${err.message}). تأكد أن رتبة البوت أعلى من رتبة التحقق.`,
                    ephemeral: true,
                });
            }

            // فكّ الحصر التام: شيل رتبة Unverified فيشوف السيرفر كله
            await clearUnverifiedRoles(member);

            // Auto-move to welcome voice channel (if in VC) + hide verification room
            await autoMoveToWelcome(member);

            // 🎉 ترحيب فوري بعد التحقق (welcome.js بيتسلم الحدث ويرحب بيه في 👋│الترحيب)
            try { client.emit('at:memberVerified', member); } catch {}
            try {
                if (interaction.channel?.id) {
                    const ch = await interaction.guild.channels.fetch(interaction.channel.id).catch(() => null);
                    if (ch) await ch.permissionOverwrites.create(member.id, { ViewChannel: false });
                }
                if (config?.log_channel_id) {
                    const logCh = await interaction.guild.channels.fetch(config.log_channel_id).catch(() => null);
                    if (logCh) await logCh.permissionOverwrites.create(member.id, { ViewChannel: false });
                }
            } catch (_) {}

            logVerificationAttempt(db, {
                guild_id: interaction.guild.id,
                user_id: interaction.user.id,
                success: true,
            });
            await sendLog(client, config, buildSuccessLogEmbed(interaction.user));
            return interaction.reply({
                content: `✅ تم تحقّقك بنجاح ومُنحت رتبة العضو الموثق! مرحباً بك في السيرفر 🎉`,
                ephemeral: true,
            });
        }

        // Mode: captcha → open modal with a math question
        const captcha = generateCaptcha();
        setPending(interaction.guild.id, interaction.user.id, captcha);

        const modal = new ModalBuilder()
            .setCustomId('verify_submit')
            .setTitle(`أجب على: ${captcha.question}`);

        const answerInput = new TextInputBuilder()
            .setCustomId('captcha_answer')
            .setLabel(`حاصل ${captcha.question}`)
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMaxLength(20);

        const row = new ActionRowBuilder().addComponents(answerInput);
        modal.addComponents(row);

        return interaction.showModal(modal);
    });

    // ── Modal submit: check answer ──
    client.on('interactionCreate', async (interaction) => {
        if (!interaction.isModalSubmit()) return;
        if (interaction.customId !== 'verify_submit') return;

        const config = getVerificationConfig(db, interaction.guild.id);
        if (!config?.enabled) {
            return interaction.reply({ content: '⚠️ نظام التحقق غير مفعّل.', ephemeral: true });
        }

        const pending = getPending(interaction.guild.id, interaction.user.id);
        if (!pending) {
            return interaction.reply({
                content: rejectionReason('captcha_expired'),
                ephemeral: true,
            });
        }

        const answer = interaction.fields.getTextInputValue('captcha_answer');
        if (!isCaptchaAnswerCorrect(answer, pending)) {
            clearPending(interaction.guild.id, interaction.user.id);
            await sendLog(client, config, buildFailureLogEmbed(interaction.user, 'captcha_failed'));
            logVerificationAttempt(db, {
                guild_id: interaction.guild.id,
                user_id: interaction.user.id,
                success: false,
                reason: 'captcha_failed',
                captcha_question: pending.question,
            });
            return interaction.reply({
                content: rejectionReason('captcha_failed'),
                ephemeral: true,
            });
        }

        // Pass! Grant the role.
        clearPending(interaction.guild.id, interaction.user.id);
        const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
        if (!member) {
            return interaction.reply({ content: '❌ تعذّر إيجاد العضو.', ephemeral: true });
        }
        try {
            await member.roles.add(config.role_id);
        } catch (err) {
            return interaction.reply({
                content: `❌ تعذر منح الرتبة (${err.message}).`,
                ephemeral: true,
            });
        }

        // فكّ الحصر التام: شيل رتبة Unverified فيشوف السيرفر كله
        await clearUnverifiedRoles(member);

        // ── Auto-move to welcome voice channel (if in VC) + hide verification room ──
        await autoMoveToWelcome(member);

        // 🎉 ترحيب فوري بعد التحقق (welcome.js بيتسلم الحدث ويرحب بيه في 👋│الترحيب)
        try { client.emit('at:memberVerified', member); } catch {}

        try {
            // Hide verification room/interaction channel from verified user
            if (interaction.channel?.id) {
                const ch = await interaction.guild.channels.fetch(interaction.channel.id).catch(() => null);
                if (ch) await ch.permissionOverwrites.create(member.id, { ViewChannel: false });
            }
            // Also hide configured log/verify room if set
            if (config?.log_channel_id) {
                const logCh = await interaction.guild.channels.fetch(config.log_channel_id).catch(() => null);
                if (logCh) await logCh.permissionOverwrites.create(member.id, { ViewChannel: false });
            }
        } catch (_) {}

        logVerificationAttempt(db, {
            guild_id: interaction.guild.id,
            user_id: interaction.user.id,
            success: true,
            captcha_question: pending.question,
        });
        await sendLog(client, config, buildSuccessLogEmbed(interaction.user));

        return interaction.reply({
            content: `✅ تم تحقّقك، <@${interaction.user.id}>!${WELCOME_MENTION}`,
            ephemeral: true,
        });
    });

    // ═══════════════════════════════════════════════════════════
    //  📜 Terms Accordion — زر "الشروط" بجانب زر التحقق
    //  يفتح قائمة أقسام متدرجة، وكل قسم يعرض تعليماته
    // ═══════════════════════════════════════════════════════════
    client.on('interactionCreate', async (interaction) => {
        if (interaction.isButton?.() && interaction.customId === 'verify_terms') {
            const select = new StringSelectMenuBuilder()
                .setCustomId('verify_terms_select')
                .setPlaceholder('📜 اختر قسم الشروط لعرضه')
                .addOptions(TERMS_SECTIONS.map((s) => ({
                    label: s.label,
                    value: s.value,
                    emoji: s.emoji,
                })));
            return interaction.reply({
                content: '📜 **شروط السيرفر** — اختر قسمًا من القائمة لعرض تفاصيله:',
                components: [new ActionRowBuilder().addComponents(select)],
                ephemeral: true,
            });
        }
        if (interaction.isStringSelectMenu?.() && interaction.customId === 'verify_terms_select') {
            const section = TERMS_SECTIONS.find((s) => s.value === interaction.values?.[0]);
            if (!section) return interaction.update({ content: '❌ قسم غير معروف.', components: [] });
            return interaction.update({
                content: `${section.emoji} **${section.label}**\n${section.text}`,
                components: [],
            });
        }
    });

    // ═══════════════════════════════════════════════════════════
    //  📩 تذكير الـ Unverified — DM للعضو الجديد للتحقق
    // ═══════════════════════════════════════════════════════════
    client.on('guildMemberAdd', async (member) => {
        if (member.user.bot) return;
        const config = getVerificationConfig(db, member.guild.id);
        if (!config?.enabled || !config.role_id) return;
        if (member.roles.cache.has(config.role_id)) return; // كان متحقق قبل كده
        try {
            const verifyChannel = member.guild.channels.cache.find(
                (c) => c.isTextBased?.() && typeof c.name === 'string' &&
                    (c.name.includes('التحقق') || c.name.includes('verify')),
            );
            const channelRef = verifyChannel
                ? `قناة <#${verifyChannel.id}>`
                : 'قناة التحقق';
            await member.send({
                embeds: [
                    new EmbedBuilder()
                        .setTitle('👋 أهلاً بيك في 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬')
                        .setDescription(
                            `لسه محتاج تتحقق يا صديقي 😊\n\nادخل ${channelRef} واضغط زر **التحقق** ✅ عشان تشوف باقي السيرفر وتلعب معانا.`,
                        )
                        .setColor(0x8b5cf6)
                        .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • تذكير التحقق' })
                        .setTimestamp(),
                ],
            });
            logVerificationAttempt(db, {
                guild_id: member.guild.id,
                user_id: member.user.id,
                success: false,
                reason: 'reminder_dm',
            });
        } catch (_) {
            // العضو عامل إغلاق الـ DM — نتجاهل بصمت
        }
    });
}
