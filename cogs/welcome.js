// ════════════════════════════════════════════════
//  👋  Welcome Cog
//     - /welcome-config set|leave|view
//     - /welcome-test (معاينة الرسالة)
//     - guildMemberAdd: ترحيب + auto-role
//     - guildMemberRemove: مغادرة
// ════════════════════════════════════════════════

import {
    EmbedBuilder,
    AttachmentBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    SlashCommandBuilder,
    PermissionFlagsBits,
} from 'discord.js';
import { openDb } from '../lib/db-common.js';
import { join } from 'node:path';
import { ensureDataDir } from '../lib/data-dir.js';

import {
    interpolateTemplate,
    preprocessLegacyTags,
} from '../lib/welcome.js';
import {
    initWelcomeSchema,
    getWelcomeConfig,
    setWelcomeConfig,
    invalidateWelcomeConfigCache,
} from '../lib/welcome-db.js';
import {
    initVerificationSchema,
    getVerificationConfig,
} from '../lib/verification-db.js';
import {
    buildWelcomeImage,
    invalidateBgCache,
    resolveLocalBackground,
} from '../lib/welcome-canvas.js';
import { createMenuRegistry } from '../lib/menu-registry.js';

function renderConfigEmbed(cfg) {
    let autoRoles = [];
    try { autoRoles = JSON.parse(cfg?.auto_role_ids || '[]'); } catch {}
    return new EmbedBuilder()
        .setTitle('👋 إعدادات الترحيب')
        .setColor(0x8b5cf6)
        .addFields(
            { name: 'الحالة', value: cfg?.enabled ? '✅ مفعّل' : '⛔ معطّل', inline: true },
            { name: 'قناة الترحيب', value: cfg?.welcome_channel_id ? `<#${cfg.welcome_channel_id}>` : '—', inline: true },
            { name: 'الصورة', value: cfg?.image_enabled ? `✅ ${cfg.image_url ?? ''}` : '⛔', inline: true },
            { name: 'الرتب التلقائية', value: autoRoles.length ? autoRoles.map(r => `<@&${r}>`).join(' ') : '—', inline: false },
            { name: 'رسالة الترحيب', value: cfg?.welcome_message || DEFAULT_WELCOME_MESSAGE, inline: false },
            { name: 'قناة المغادرة', value: cfg?.leave_channel_id ? `<#${cfg.leave_channel_id}>` : '—', inline: true },
            { name: 'رسالة المغادرة', value: cfg?.leave_message || '—', inline: false },
        )
        .setTimestamp();
}

const editRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
        .setCustomId('welcome:edit:open')
        .setLabel('✏️ تعديل الإعدادات')
        .setStyle(ButtonStyle.Primary),
);

const dataDir = ensureDataDir();

const db = openDb(join(dataDir, 'welcome.db'));
db.pragma('journal_mode = WAL');
initWelcomeSchema(db);

const vdb = openDb(join(dataDir, 'verification.db'));
vdb.pragma('journal_mode = WAL');
initVerificationSchema(vdb);

const DEFAULT_WELCOME_MESSAGE = 'مرحبًا {user} بـ{server}! 🎉 (العضو رقم {memberCountOrdinal})';

// هل التحقق إجباري بعد الدخول (عضو جديد هيعدّي زرار التحقق)؟
// لو آه — الترحيب بيتأجل لِلحظة التحقق نفسه.
export function isVerificationGated(veriConfig) {
    return Boolean(veriConfig?.enabled && veriConfig.role_id);
}

function buildEmbed(color, title, description, thumbnailUrl) {
    const embed = new EmbedBuilder()
        .setColor(color)
        .setTitle(title)
        .setDescription(description)
        .setTimestamp();
    if (thumbnailUrl) embed.setThumbnail(thumbnailUrl);
    return embed;
}

async function sendWelcome(member, config) {
    if (!config?.enabled || !config.welcome_channel_id) return;

    const channel = await member.guild.channels
        .fetch(config.welcome_channel_id)
        .catch(() => null);
    if (!channel?.isTextBased?.()) return;

    // ── Build canvas image (دوائر + كلام جوا) ──
    let buffer = null;
    try {
        buffer = await buildWelcomeImage(member, { backgroundUrl: config.image_url });
    } catch (err) {
        console.error('[welcome] canvas build failed:', err.message);
    }

    // ── Build embed description (يدعم {user} و ?user) ──
    const rawMessage = config.welcome_message || DEFAULT_WELCOME_MESSAGE;
    const normalized = preprocessLegacyTags(rawMessage);
    const ctx = {
        userMention: `<@${member.id}>`,
        username: member.user.username,
        tag: member.user.tag,
        server: member.guild.name,
        memberCount: member.guild.memberCount,
        useravatar: member.user.displayAvatarURL(),
        serveravatar: member.guild.iconURL() ?? '',
    };
    const description = interpolateTemplate(normalized, ctx);

    const embed = new EmbedBuilder()
        .setColor(0x22c55e)
        .setTitle(`👋 أهلاً بك في ${member.guild.name}`)
        .setDescription(description)
        .setThumbnail(member.user.displayAvatarURL())
        .setTimestamp();

    // لو الـcanvas اتبنى، ارفقه كـattachment وضيفه للـembed image
    const payload = { embeds: [embed] };
    if (buffer) {
        embed.setImage('attachment://welcome.png');
        payload.files = [new AttachmentBuilder(buffer, { name: 'welcome.png' })];
    } else if (config.image_url) {
        // لو الكارت فشل: الصورة المحلية تتبعت كـattachment بدل لينك مش صالح
        const localBg = resolveLocalBackground(config.image_url);
        if (localBg) {
            embed.setImage('attachment://welcome-bg.png');
            payload.files = [new AttachmentBuilder(localBg, { name: 'welcome-bg.png' })];
        } else {
            embed.setImage(config.image_url);
        }
    }

    // ── زر قوانين السيرفر: بينقلك فوراً لروم القوانين ──
    const rulesChannelId = String(process.env.RULES_CHANNEL_ID || '').trim();
    const normalizeName = (n) => String(n ?? '').normalize('NFKC').toLowerCase();
    const rulesChannel = (rulesChannelId ? member.guild.channels.cache.get(rulesChannelId) : null)
        ?? member.guild.channels.cache.find(
            (c) => c.isTextBased?.() && (normalizeName(c.name).includes('rules') || normalizeName(c.name).includes('القوانين'))
        ) ?? null;
    if (rulesChannel) {
        payload.components = [
            new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setStyle(ButtonStyle.Link)
                    .setLabel('📜 قوانين السيرفر')
                    .setURL(`https://discord.com/channels/${member.guild.id}/${rulesChannel.id}`)
            ),
        ];
    }

    await channel.send(payload).catch(err => {
        console.error('[welcome] failed to send:', err.message);
    });
}

async function grantAutoRoles(member, config) {
    if (!config?.auto_role_ids) return;
    let ids = [];
    try { ids = JSON.parse(config.auto_role_ids); }
    catch { return; }
    if (!Array.isArray(ids) || ids.length === 0) return;

    for (const roleId of ids) {
        try {
            const role = await member.guild.roles.fetch(roleId).catch(() => null);
            if (!role) continue;
            await member.roles.add(role).catch(() => null);
        } catch (err) {
            console.error('[welcome] auto-role error:', err.message);
        }
    }
}

function formatDuration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '—';
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const parts = [];
    if (d) parts.push(`${d} يوم`);
    if (h) parts.push(`${h} ساعة`);
    if (m) parts.push(`${m} دقيقة`);
    if (!parts.length) parts.push('أقل من دقيقة');
    return parts.join(' و ');
}

async function sendLeave(member, config) {
    const ctx = {
        userMention: `<@${member.id}>`,
        username: member.user.username,
        tag: member.user.tag,
        server: member.guild.name,
        memberCount: member.guild.memberCount,
        useravatar: member.user.displayAvatarURL(),
        serveravatar: member.guild.iconURL() ?? '',
    };

    const description = interpolateTemplate(preprocessLegacyTags(config?.leave_message || ''), ctx);
    const embed = buildEmbed(
        0xef4444,
        `👋 وداعًا ${member.user.username}`,
        description,
        member.user.displayAvatarURL(),
    );

    // 1) رسالة الوداع في قناة المغادرة (لو متظبطة)
    if (config?.leave_channel_id && config.leave_message) {
        const channel = await member.guild.channels
            .fetch(config.leave_channel_id)
            .catch(() => null);
        if (channel?.isTextBased?.()) {
            await channel.send({ embeds: [embed] }).catch(err => {
                console.error('[welcome-leave] failed to send:', err.message);
            });
        }
    }

    // 2) لوج وداع منسق في 📋 اللوجات مع مدة القضاء في السيرفر
    const logChannelId = process.env.BACKUP_LOG_CHANNEL_ID;
    if (logChannelId && String(logChannelId) !== String(config?.leave_channel_id ?? '')) {
        const logChannel = await member.guild.channels.fetch(logChannelId).catch(() => null);
        if (logChannel?.isTextBased?.()) {
            const joined = member.joinedAt?.getTime?.();
            const leaveLog = new EmbedBuilder()
                .setAuthor({
                    name: `👋 عضو غادر السيرفر — ${member.user.username}`,
                    iconURL: member.user.displayAvatarURL(),
                })
                .setColor(0xef4444)
                .addFields(
                    { name: 'العضو',   value: `<@${member.id}> (\`${member.id}\`)`, inline: true },
                    { name: '⏱️ مدة القضاء', value: joined ? formatDuration(Date.now() - joined) : '—', inline: true },
                    { name: '📅 تاريخ الانضمام', value: joined ? `<t:${Math.floor(joined / 1000)}:R>` : '—', inline: true },
                    { name: '👥 الأعضاء بعد المغادرة', value: `${member.guild.memberCount}`, inline: true },
                )
                .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • لوج المغادرة' })
                .setTimestamp();
            await logChannel.send({ embeds: [leaveLog] }).catch(err => {
                console.error('[welcome-leave-log] failed to send:', err.message);
            });
        }
    }
}

export function setup(client) {
    
    // ── Register with the dynamic menu registry (replaces the old
    //    /welcome-config slash command). The menu cog surfaces these
    //    as buttons inside /mod-menu.
    if (!client.menuRegistry) client.menuRegistry = createMenuRegistry();
    const reg = client.menuRegistry;
    reg.register({
        scope: 'mod',
        section: 'systems',
        id: 'welcome-config',
        label: '⚙️ إعدادات الترحيب',
        emoji: '👋',
        description: 'قناة الترحيب، الرسالة، الرتب التلقائية، والمعاينة',
        usage: '/tokyo-admin → "إعدادات الترحيب" → تعديل',
        button: { customId: 'welcome:config:open', label: '⚙️ إعدادات الترحيب', style: 'Primary' },
        handler: async (ctx) => {
            const interaction = ctx.interaction;
            try { await interaction.deferReply({ ephemeral: true }); } catch {}
            const cfg = getWelcomeConfig(db, interaction.guild.id);
            await interaction.editReply({
                embeds: [renderConfigEmbed(cfg)],
                components: [editRow],
            });
            return { ok: true };
        },
    });
    // Component router: the "welcome:edit:open" button opens a modal,
    // and modal submit publishes back through setWelcomeConfig.
    client.on('interactionCreate', async (interaction) => {
        if (interaction.isButton?.() && interaction.customId === 'welcome:edit:open') {
            const modal = new ModalBuilder()
                .setCustomId('welcome:config:edit')
                .setTitle('⚙️ تعديل إعدادات الترحيب');
            const cfg = getWelcomeConfig(db, interaction.guild.id);
            const channelField = new TextInputBuilder()
                .setCustomId('welcome_channel')
                .setLabel('ID قناة الترحيب')
                .setStyle(TextInputStyle.Short)
                .setValue(cfg?.welcome_channel_id ?? '')
                .setRequired(false);
            const messageField = new TextInputBuilder()
                .setCustomId('welcome_message')
                .setLabel('رسالة الترحيب (يدعم {user} {server})')
                .setStyle(TextInputStyle.Paragraph)
                .setValue(cfg?.welcome_message ?? DEFAULT_WELCOME_MESSAGE)
                .setRequired(false);
            const imageField = new TextInputBuilder()
                .setCustomId('welcome_image_url')
                .setLabel('رابط أو مسار صورة الخلفية (مثال: me.png)')
                .setStyle(TextInputStyle.Short)
                .setValue(cfg?.image_url ?? '')
                .setRequired(false);
            modal.addComponents(
                new ActionRowBuilder().addComponents(channelField),
                new ActionRowBuilder().addComponents(messageField),
                new ActionRowBuilder().addComponents(imageField),
            );
            return interaction.showModal(modal);
        }
        if (interaction.isModalSubmit?.() && interaction.customId === 'welcome:config:edit') {
            try { await interaction.deferReply({ ephemeral: true }); } catch {}
            const channel = interaction.fields.getTextInputValue('welcome_channel').trim();
            const message = interaction.fields.getTextInputValue('welcome_message').trim();
            const imageUrl = interaction.fields.getTextInputValue('welcome_image_url').trim();
            const partial = { enabled: true, image_enabled: !!imageUrl };
            if (channel) partial.welcome_channel_id = channel.replace(/[<>#]/g, '');
            if (message) partial.welcome_message = message;
            if (imageUrl) {
                partial.image_url = imageUrl;
                invalidateBgCache(interaction.guild.id);
            }
            setWelcomeConfig(db, interaction.guild.id, partial);
            invalidateWelcomeConfigCache(interaction.guild.id);
            await interaction.editReply({ content: '✅ تم تحديث إعدادات الترحيب.' });
        }
    });

    // ── منع التكرار: نفس العضو في نفس السيرفر خلال 10 ثواني مايترحّبش مرتين ──
    // (حماية من double-emit أو ضغط الزرار مرتين — كانت بتحصل رسايل متطابقة بفرق ثواني)
    const recentWelcomes = new Map();
    function wasWelcomedRecently(member) {
        const key = `${member.guild.id}:${member.id}`;
        const last = recentWelcomes.get(key) ?? 0;
        if (Date.now() - last < 10_000) return true;
        recentWelcomes.set(key, Date.now());
        if (recentWelcomes.size > 500) {
            const now = Date.now();
            for (const [k, t] of recentWelcomes) {
                if (now - t >= 10_000) recentWelcomes.delete(k);
            }
        }
        return false;
    }

    // ── ترحيب لحظة التحقق: بيشتغل لما verification.js يعمل emit بعد نجاح زر التحقق ──
    // وقتها العضو خلاص شايل Unverified وشايف روم 👋│الترحيب — فبيلاقي الترحيب قدامه.
    client.on('at:memberVerified', async (member) => {
        if (!member?.guild) return;
        if (wasWelcomedRecently(member)) return;
        const config = getWelcomeConfig(db, member.guild.id);
        if (!config?.enabled || !config.welcome_channel_id) return;
        await sendWelcome(member, config);
        await grantAutoRoles(member, config);
    });

    client.on('guildMemberAdd', async (member) => {
        const config = getWelcomeConfig(db, member.guild.id);
        if (!config?.enabled) return;
        // لو التحقق إجباري عند الدخول (عضو جديد لسه هيعدّي التحقق) —
        // الترحيب بيتأجل لِلحظة التحقق عشان العضو يلاقيه وقت ما يشوف السيرفر كله.
        const veri = getVerificationConfig(vdb, member.guild.id);
        if (isVerificationGated(veri)) return;
        if (wasWelcomedRecently(member)) return;
        await sendWelcome(member, config);
        await grantAutoRoles(member, config);
    });

    client.on('guildMemberRemove', async (member) => {
        const config = getWelcomeConfig(db, member.guild.id);
        if (!config) return;
        await sendLeave(member, config);
    });
}
