// ═══════════════════════════════════════════════════════════════
//  🚫  Honeypot / Quarantine Cog
//
//  الفكرة:
//   - قناة فخ اسمها 🚫│do-not-send — مفيش حد المفروض يبعت فيها.
//   - أي عضو (بشري) يبعت فيها = باعتباره حساب مخترق.
//   - البوت: يـDM العضو → يشيل رولاته → يديله رول 🚫 | Quarantined
//     → يسجّل الحالة في قناة اللوجات مع زر "فك الحجر".
//   - العضو المحجور: ميقدرش يبعت في أي حاجة غير "الشات المستقل" وقنوات
//     التذاكر، عشان لما يرجّع حسابه يقدر يفتح تذكرة ويتكلّم.
//
//  ملاحظة صلاحيات مهمة:
//   - بنحط deny للسند على رول الحجر في كل قناة (channel overwrite)،
//     وبنسيبه يشوف القنوات العادية عشان يقدر يوصل لبانل التذاكر.
//   - القنوات المخفية (ستاف/لوجات) @everyone deny View فبالتالي مش هيشوفها.
// ═══════════════════════════════════════════════════════════════

import {
    EmbedBuilder,
    PermissionFlagsBits,
    MessageFlags,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
} from 'discord.js';
import { openDb } from '../lib/db-common.js';
import path from 'node:path';
import { ensureDataDir } from '../lib/data-dir.js';

const dataDir = ensureDataDir();
const DB_FILE = path.join(dataDir, 'honeypot.db');

const DANGER = 0xef4444;
const BRAND = 0x8b5cf6;

import { GUILD_ID } from '../config.js';
const LOG_CHANNEL_ID =
    process.env.HONEYPOT_LOG_CHANNEL_ID ||
    process.env.SECURITY_LOG_CHANNEL_ID ||
    '1558936639731015763';
const CONTACT = process.env.HONEYPOT_CONTACT || 'iam.alpha';
const TICKET_PANEL_ID = process.env.TICKET_PANEL_CHANNEL_ID || '';
const BYPASS_ROLE_IDS = (process.env.HONEYPOT_BYPASS_ROLE_IDS || '1558925206863610068')
    .split(',').map((s) => s.trim()).filter(Boolean);

const UNLOCK_PREFIX = 'honeypot_unlock:';

// ── DB ──
let db;
function initDb() {
    db = openDb(DB_FILE);
    db.exec(`
        CREATE TABLE IF NOT EXISTS honeypot_config (
            key   TEXT PRIMARY KEY,
            value TEXT
        );
        CREATE TABLE IF NOT EXISTS quarantine (
            guild_id   TEXT NOT NULL,
            user_id    TEXT NOT NULL,
            roles      TEXT,
            created_at INTEGER,
            PRIMARY KEY (guild_id, user_id)
        );
    `);
}
function cfg(key, fallback = null) {
    try {
        const row = db.prepare('SELECT value FROM honeypot_config WHERE key = ?').get(key);
        return row?.value ?? fallback;
    } catch { return fallback; }
}
function setCfg(key, value) {
    try { db.prepare('INSERT OR REPLACE INTO honeypot_config (key, value) VALUES (?, ?)').run(key, String(value)); } catch { /* نتجاوز */ }
}
function getQ(guildId, userId) {
    try { return db.prepare('SELECT * FROM quarantine WHERE guild_id = ? AND user_id = ?').get(guildId, userId); } catch { return null; }
}
function addQ(guildId, userId, roles) {
    try {
        db.prepare('INSERT OR REPLACE INTO quarantine (guild_id, user_id, roles, created_at) VALUES (?, ?, ?, ?)')
            .run(guildId, userId, JSON.stringify(roles || []), Date.now());
    } catch { /* نتجاوز */ }
}
function delQ(guildId, userId) {
    try { db.prepare('DELETE FROM quarantine WHERE guild_id = ? AND user_id = ?').run(guildId, userId); } catch { /* نتجاوز */ }
}

function roleId() { return cfg('quarantine_role_id') || process.env.QUARANTINE_ROLE_ID || null; }
function trapId() { return cfg('trap_channel_id') || process.env.HONEYPOT_TRAP_CHANNEL_ID || null; }
function sharedId() { return cfg('quarantine_channel_id') || process.env.QUARANTINE_CHANNEL_ID || null; }

function isBypass(member) {
    if (!member) return false;
    if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
    return BYPASS_ROLE_IDS.some((id) => member.roles?.cache?.has?.(id));
}

// ── Deny send (بدون المساس بالـView حتى يقدر يوصل لبانل التذاكر) ──
const DENY_SEND = {
    SendMessages: false,
    SendMessagesInThreads: false,
    CreatePublicThreads: false,
    CreatePrivateThreads: false,
    AddReactions: false,
    Speak: false,
    RequestToSpeak: false,
};
async function applyDeny(channel, rid) {
    try {
        await channel.permissionOverwrites?.edit?.(rid, DENY_SEND, { reason: '𝐓𝐨𝐤𝐲𝐨 Honeypot — quarantine' });
    } catch { /* نتجاوز */ }
}
async function applyDenyToAll(guild, rid) {
    const shared = sharedId();
    for (const ch of guild.channels.cache.values()) {
        if (ch.id === shared) continue;
        if (typeof ch.name === 'string' && ch.name.startsWith('ticket-')) continue;
        await applyDeny(ch, rid);
    }
}

// ── Purge: امسح كل رسايل العضو في آخر N ساعة من كل القنوات ──
async function purgeRecentMessages(guild, userId, hours = 24) {
    const cutoff = Date.now() - hours * 3600 * 1000;
    let total = 0;
    for (const channel of guild.channels.cache.values()) {
        if (!channel?.messages?.fetch) continue;
        if (channel.id === sharedId()) continue; // نسيب الشات المستقل
        const isThread = typeof channel.isThread === 'function' && channel.isThread();
        try {
            let lastId = null;
            for (let page = 0; page < 10; page++) {
                const fetched = await channel.messages
                    .fetch({ limit: 100, ...(lastId ? { before: lastId } : {}) })
                    .catch(() => null);
                if (!fetched || fetched.size === 0) break;
                lastId = fetched.last()?.id ?? null;

                const mine = fetched.filter(
                    (m) => m.author?.id === userId && m.createdTimestamp >= cutoff,
                );
                if (mine.size) {
                    if (!isThread && mine.size >= 2) {
                        const del = await channel.bulkDelete(mine, true).catch(() => null);
                        if (del) total += del.size;
                        else for (const m of mine.values()) { await m.delete().catch(() => {}); total++; }
                    } else {
                        for (const m of mine.values()) { await m.delete().catch(() => {}); total++; }
                    }
                }
                const oldest = fetched.last();
                if (!oldest || oldest.createdTimestamp < cutoff) break;
            }
        } catch { /* نتجاوز القناة */ }
    }
    return total;
}

// ── DM ──
function buildDm(member) {
    const embed = new EmbedBuilder()
        .setColor(DANGER)
        .setTitle('🚫 تم حظرك مؤقتًا')
        .setDescription(
            'تم حظرك **لأن حسابك قد اخترق**.\n' +
            `تواصل مع اليوزر دا في حال إنك قد رجّعت حسابك: **${CONTACT}**\n\n` +
            'لو إنت صاحب الحساب ورجّعته، افتح تذكرة وكلّمنا وهنرجّع حسابك على طول.',
        )
        .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • حماية الحسابات' })
        .setTimestamp();
    const row = new ActionRowBuilder();
    if (TICKET_PANEL_ID) {
        row.addComponents(
            new ButtonBuilder()
                .setStyle(ButtonStyle.Link)
                .setLabel('🎫 افتح تذكرة')
                .setURL(`https://discord.com/channels/${GUILD_ID}/${TICKET_PANEL_ID}`),
        );
    }
    return { embeds: [embed], components: row.components.length ? [row] : [] };
}

// ── Log ──
async function sendLog(guild, { member, message, already = false, purged = null }) {
    const ch = guild.channels.cache.get(LOG_CHANNEL_ID)
        ?? await guild.channels.fetch(LOG_CHANNEL_ID).catch(() => null);
    if (!ch?.isTextBased?.()) return null;
    const content = (message?.content || '—').slice(0, 1000);
    const embed = new EmbedBuilder()
        .setColor(already ? BRAND : DANGER)
        .setTitle(already ? '🚫 Honeypot — محاولة تانية من حساب محجور' : '🚫 Honeypot — حساب مخترق مشتبه فيه')
        .setDescription(
            `العضو: <@${member.id}> \`${member.user?.tag ?? member.id}\`\n` +
            `القناة: <#${message?.channelId ?? trapId()}>\n` +
            `الرسالة: \`\`\`${content}\`\`\``,
        )
        .addFields(
            { name: '🆔 ID', value: `\`${member.id}\``, inline: true },
            { name: '📅 الوقت', value: `<t:${Math.floor(Date.now() / 1000)}:R>`, inline: true },
            ...(purged !== null ? [{ name: '🗑️ رسائل محذوفة (24س)', value: String(purged), inline: true }] : []),
        )
        .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • Honeypot' })
        .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`${UNLOCK_PREFIX}${member.id}`)
            .setLabel('🔓 فك الحجر')
            .setStyle(ButtonStyle.Success),
    );

    return ch.send({ embeds: [embed], components: [row] }).catch(() => null);
}

async function notifyShared(guild, member) {
    const id = sharedId();
    if (!id) return;
    const ch = guild.channels.cache.get(id) ?? await guild.channels.fetch(id).catch(() => null);
    if (!ch?.isTextBased?.()) return;
    const body =
        `🚫 <@${member.id}> — تم حجر حسابك مؤقتًا.\n` +
        'لو إنت صاحب الحساب: اكتب هنا وافتح تذكرة لما ترجّع حسابك وهنرجّعك على طول.';
    await ch.send({ content: body }).catch(() => {});
}

// ── Quarantine ──
async function quarantineMember(guild, member, message) {
    const rid = roleId();
    if (!rid) { console.warn('⚠️ [honeypot] مفيش رول حجر متظبط'); return; }

    if (member.roles.cache.has(rid)) {
        await sendLog(guild, { member, message, already: true });
        return;
    }

    const me = guild.members.me ?? await guild.members.fetchMe().catch(() => null);
    const botTop = me?.roles?.highest?.position ?? 0;
    const toRemove = member.roles.cache
        .filter((r) => r.id !== guild.id && r.id !== rid && !r.managed && r.position < botTop)
        .map((r) => r.id);

    // DM الأول قبل تغيير الرولات
    await member.send(buildDm(member)).catch(() => {});

    if (toRemove.length) {
        await member.roles.remove(toRemove, '𝐓𝐨𝐤𝐲𝐨 Honeypot — compromised account').catch(() => {});
    }
    await member.roles.add(rid, '𝐓𝐨𝐤𝐲𝐨 Honeypot — compromised account').catch(() => {});
    addQ(guild.id, member.id, toRemove);

    // امسح كل رسايله في آخر 24 ساعة من كل القنوات
    const purged = await purgeRecentMessages(guild, member.id, 24).catch(() => 0);
    console.log(`🗑️ [honeypot] purged ${purged} message(s) from ${member.user?.tag ?? member.id}`);

    await sendLog(guild, { member, message, purged });
    await notifyShared(guild, member);
}

// ── Unquarantine ──
async function unquarantine(guild, userId) {
    const row = getQ(guild.id, userId);
    if (!row) return false;
    const rid = roleId();
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member) {
        if (rid) await member.roles.remove(rid, '𝐓𝐨𝐤𝐲𝐨 Honeypot — released').catch(() => {});
        let roles = [];
        try { roles = JSON.parse(row.roles || '[]'); } catch { roles = []; }
        roles = roles.filter((id) => id !== rid && guild.roles.cache.has(id));
        if (roles.length) await member.roles.add(roles, '𝐓𝐨𝐤𝐲𝐨 Honeypot — roles restored').catch(() => {});
    }
    delQ(guild.id, userId);
    return true;
}

// ── Setup ──
export function setup(client) {
    if (!GUILD_ID) {
        console.log('  ⏭️  [honeypot] skipped (GUILD_ID غير معرّف في .env — الوحده دي خاصة بسيرفر محدد)');
        return;
    }
    initDb();

    async function onReady() {
        const guild = client.guilds.cache.get(GUILD_ID) ?? client.guilds.cache.first();
        if (!guild) return;
        const rid = roleId();
        if (rid && guild.roles.cache.has(rid)) {
            await applyDenyToAll(guild, rid).catch(() => {});
            console.log(`✅ [honeypot] جاهز — trap=${trapId() || '—'} role=${rid} shared=${sharedId() || '—'}`);
        } else {
            console.warn('⚠️ [honeypot] رول الحجر مش متظبط — شغّل scripts/at-setup-honeypot.mjs');
        }
    }

    if (client.isReady()) setTimeout(onReady, 2000);
    else client.once('ready', () => setTimeout(onReady, 2000));

    // ── الفخ ──
    client.on('messageCreate', async (message) => {
        try {
            if (!message.guild || message.author?.bot) return;
            if (message.guild.id !== GUILD_ID) return;
            const t = trapId();
            if (!t || message.channelId !== t) return;

            const member = message.member
                ?? await message.guild.members.fetch(message.author.id).catch(() => null);
            if (!member) return;

            await message.delete().catch(() => {});

            if (isBypass(member)) return; // الستاف/الأدمن مش بيتحجروا
            await quarantineMember(message.guild, member, message);
        } catch (err) {
            console.error('[honeypot] trap error:', err?.message ?? err);
        }
    });

    // ── قنوات جديدة: نضيف الـdeny للحجر عليها ──
    client.on('channelCreate', async (channel) => {
        try {
            if (!channel.guild || channel.guild.id !== GUILD_ID) return;
            const rid = roleId();
            if (!rid) return;
            if (channel.id === sharedId()) return;
            if (typeof channel.name === 'string' && channel.name.startsWith('ticket-')) return;
            await applyDeny(channel, rid);
        } catch { /* نتجاوز */ }
    });

    // ── زر فك الحجر ──
    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isButton?.()) return;
        if (!interaction.customId.startsWith(UNLOCK_PREFIX)) return;

        if (!isBypass(interaction.member)) {
            return interaction.reply({
                content: '❌ الزر ده للستاف بس.',
                flags: MessageFlags.Ephemeral,
            }).catch(() => {});
        }
        const userId = interaction.customId.slice(UNLOCK_PREFIX.length);
        await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
        const ok = await unquarantine(interaction.guild, userId);
        return interaction.editReply({
            content: ok ? `✅ فكّينا الحجر عن <@${userId}> ورجّعنا رولاته.` : 'ℹ️ العضو ده مش محجور.',
        }).catch(() => {});
    });

    // مساعدين لأي كوج/سكربت تاني
    client.honeypot = { unquarantine, cfg, setCfg };
}
