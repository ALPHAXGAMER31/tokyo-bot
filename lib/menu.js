// ═══════════════════════════════════════════════════════════════
//  🧭  lib/menu.js — command allow-list + registration plan + help
// ═══════════════════════════════════════════════════════════════

import {
    EmbedBuilder,
    SlashCommandBuilder,
    PermissionFlagsBits,
} from 'discord.js';

const ADMIN_BIT = 1n << 3n; // 0x8

// ── Master command allow-list (deduplicated & clean) ──
export const ALLOWED_COMMAND_NAMES = new Set([
    'tokyo',
    'tokyo-admin',
    'store',
    'vouch',
    'rank',
    'leaderboard',
    'eco',
    'eco-daily',
]);

export function shouldKeepCommand(name) {
    return ALLOWED_COMMAND_NAMES.has(name);
}

function buildTokyoCommandData() {
    return new SlashCommandBuilder()
        .setName('tokyo')
        .setDescription('🧭 مركز 𝐓𝐨𝐤𝐲𝐨 — كل ميزات البوت في لوحة أزرار واحدة');
}

function buildTokyoAdminCommandData() {
    return new SlashCommandBuilder()
        .setName('tokyo-admin')
        .setDescription('👑 لوحة إدارة 𝐓𝐨𝐤𝐲𝐨 — الأنظمة والحماية وأوامر المالك')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);
}

function buildStoreCommandData() {
    return new SlashCommandBuilder()
        .setName('store')
        .setDescription('🛒 ربط حسابك بمتجر طوكيو واللانشر: كود المجاني، خصم المستوى، واستبدال النقاط')
        .addSubcommand((s) => s.setName('panel').setDescription('عرض لوحة المتجر الكاملة الخاصة بك'))
        .addSubcommand((s) => s.setName('freecode').setDescription('الحصول على كود اللايف تايم لفتح المنتجات المجانية'))
        .addSubcommand((s) => s.setName('link').setDescription('الحصول على كود ورابط ربط حسابك بالموقع واللانشر'))
        .addSubcommand((s) => s.setName('discount').setDescription('معرفة خصم مستواك الحالي في المتجر'))
        .addSubcommand((s) => s.setName('redeem').setDescription('استبدال نقاط التفاعل بمفتاح يوم أو 30 يوم'));
}

export function buildMasterRegistrationPlan() {
    return {
        keep: [
            { name: 'tokyo',       data: buildTokyoCommandData() },
            { name: 'tokyo-admin', data: buildTokyoAdminCommandData() },
            { name: 'store',       data: buildStoreCommandData() },
        ],
        remove: [],
        clearAll: true,
    };
}

export function canUserAccessAdminAction(member, { ownerIds = [] } = {}) {
    if (!member) return false;
    if (member.owner) return true;
    if (Array.isArray(ownerIds) && ownerIds.includes(member.id)) return true;
    if (member.permissions?.has?.(ADMIN_BIT)) return true;
    return false;
}

const PUBLIC_SECTION_TITLES = Object.freeze([
    { id: 'overview',  title: '🏠 نظرة عامة' },
    { id: 'profile',   title: '👤 البروفايل والمستوى' },
    { id: 'community', title: '💬 المجتمع والاقتراحات' },
    { id: 'tickets',   title: '🎟️ التذاكر والدعم' },
    { id: 'utility',   title: '🛠️ أدوات مساعدة' },
]);

const MOD_SECTION_TITLES = Object.freeze([
    { id: 'systems',    title: '⚙️ إعدادات النظم' },
    { id: 'protection', title: '🛡️ الحماية والإشراف' },
    { id: 'community',  title: '💬 إدارة المجتمع' },
    { id: 'owner',      title: '👑 أوامر المالك' },
    { id: 'backup',     title: '💾 النسخ والصيانة' },
]);

function _bucket(items, titles) {
    const groups = new Map();
    for (const t of titles) groups.set(t.id, { title: t.title, items: [] });
    const fallback = titles[0].id;
    for (const it of items) {
        const key = (it.section ?? '').toString().toLowerCase();
        let matched = null;
        for (const t of titles) {
            if (key.includes(t.id)) { matched = t.id; break; }
        }
        const bucket = matched ?? fallback;
        groups.get(bucket).items.push(it);
    }
    return [...groups.values()].filter(g => g.items.length > 0);
}

function _chunkEntries(formattedEntries, maxChunk = 900) {
    const chunks = [];
    let current = [];
    let currentLen = 0;
    for (const entry of formattedEntries) {
        const len = entry.length + (current.length ? 2 : 0);
        if (current.length && currentLen + len > maxChunk) {
            chunks.push(current.join('\n\n'));
            current = [entry];
            currentLen = entry.length;
        } else {
            current.push(entry);
            currentLen += len;
        }
    }
    if (current.length) chunks.push(current.join('\n\n'));
    return chunks;
}

function _fmtItem(item, withUsage = false) {
    const emoji = item.emoji ? `${item.emoji} ` : '';
    const desc  = item.description ? `\n> ${item.description}` : '';
    const usage = (withUsage && item.usage) ? ` \`${item.usage}\`` : '';
    return `**${emoji}${item.label}**${usage}${desc}`;
}

function _fieldsFromBuckets(buckets, withUsage) {
    const fields = [];
    for (const g of buckets) {
        const entries = g.items.map(it => _fmtItem(it, withUsage));
        const chunks  = _chunkEntries(entries);
        if (!chunks.length) {
            fields.push({ name: g.title, value: '_لا توجد عناصر._', inline: false });
            continue;
        }
        chunks.forEach((value, idx) => {
            fields.push({
                name   : idx === 0 ? g.title : `${g.title} (تابع)`,
                value,
                inline : false,
            });
        });
    }
    return fields;
}

export function buildHelpEmbed(ctx = {}, registry) {
    const { guildName = 'السيرفر' } = ctx;
    const items = registry ? registry.getItems() : [];
    const sections = _bucket(items, PUBLIC_SECTION_TITLES);
    const fields = _fieldsFromBuckets(sections, true);
    if (!fields.length) {
        fields.push({ name: '📖 الأوامر', value: '_لا توجد أوامر بعد._', inline: false });
    }
    return new EmbedBuilder()
        .setTitle(`📖 دليل الأعضاء — ${guildName}`)
        .setColor(0x57F287)
        .setDescription(
            'كل الأوامر المتاحة للأعضاء العاديين: `/tokyo`، `/store`، `/vouch`، `/rank`، `/leaderboard`، `/eco`، `/eco-daily`.'
        )
        .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬' })
        .addFields(fields)
        .setTimestamp();
}

export function buildStaffHelpEmbed(ctx = {}, registry) {
    const { guildName = 'السيرفر', memberCount = 0 } = ctx;
    const items = registry ? registry.getModItems() : [];
    const sections = _bucket(items, MOD_SECTION_TITLES);
    const fields = _fieldsFromBuckets(sections, true);
    if (!fields.length) {
        fields.push({ name: '👑 الأوامر', value: '_لا توجد أوامر إدارة بعد._', inline: false });
    }
    return new EmbedBuilder()
        .setTitle(`👑 دليل المشرفين — ${guildName}`)
        .setColor(0xED4245)
        .setDescription(
            'كل الأوامر المتاحة للإدارة والمالك. الأوامر مكتوبة كاملة بدون اختصارات.\n' +
            `👥 أعضاء السيرفر الحاليون: **${memberCount}**\n` +
            'استخدم `/tokyo-admin` للأزرار التفاعلية.'
        )
        .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬' })
        .addFields(fields)
        .setTimestamp();
}
