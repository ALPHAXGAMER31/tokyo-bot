// ═══════════════════════════════════════════════════════════════
//  🧭  lib/menu.js — command allow-list + registration plan + help
//
//   ux/hub-redesign (Task E) deleted the old interactive menu
//   layer — action/section/button catalogs, planners, per-page
//   embeds and deferral helpers — because the hub (lib/hub.js +
//   cogs/menu.js) fully replaced it. What remains is everything
//   that still has live non-test usage:
//
//     • ALLOWED_COMMAND_NAMES / shouldKeepCommand
//       → index.js filters typed messages to /tokyo + /tokyo-admin.
//     • buildMasterRegistrationPlan
//       → cogs/menu.js registers exactly these 2 commands with
//         Discord and wipes the rest on startup.
//     • canUserAccessAdminAction
//       → the shared admin/owner gate (guild owner, Administrator
//         bit, or an id in OWNER_IDS).
//     • buildHelpEmbed / buildStaffHelpEmbed
//       → the text-only help embeds, rendered live from
//         lib/menu-registry.js (the hub help buttons use them).
// ═══════════════════════════════════════════════════════════════

import {
    EmbedBuilder,
    SlashCommandBuilder,
    PermissionFlagsBits,
} from 'discord.js';

const ADMIN_BIT = 1n << 3n; // 0x8

// ── Master command allow-list ──
//
// Per the refactor: the bot only exposes two slash commands
// going forward. Anything else registered previously is removed
// on startup.

export const ALLOWED_COMMAND_NAMES = new Set([
    'tokyo',
    'tokyo-admin',
]);

export function shouldKeepCommand(name) {
    return ALLOWED_COMMAND_NAMES.has(name);
}

// ── Master registration plan ──
//
// Builds the final command set the cog will register with
// Discord. Anything not on the allow-list is flagged for removal.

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

export function buildMasterRegistrationPlan() {
    return {
        keep: [
            { name: 'tokyo',       data: buildTokyoCommandData() },
            { name: 'tokyo-admin', data: buildTokyoAdminCommandData() },
        ],
        // Names of every previously-registered command we should
        // ask Discord to drop. Empty by default; the cog fills
        // it in by reading client.application.commands.cache.
        remove: [],
        clearAll: true, // also wipe guild-scoped commands on startup
    };
}

// ── Access gate ──
//
// Mirrors the existing admin guard pattern from the other cogs:
//   1. Guild owner is always allowed
//   2. Any member with the Administrator permission bit is allowed
//   3. Anyone whose id is in the configured owner list (Owner Immunity)
//      is allowed, even if they're not technically a guild admin.

export function canUserAccessAdminAction(member, { ownerIds = [] } = {}) {
    if (!member) return false;
    if (member.owner) return true;
    if (Array.isArray(ownerIds) && ownerIds.includes(member.id)) return true;
    // discord.js Member.permissions is a PermissionsBitField with .has()
    if (member.permissions?.has?.(ADMIN_BIT)) return true;
    return false;
}

// ── Text-only help embeds ────────────────────────────────────
//
// The hub "دليل" button renders these from the live registry.
// Fixed section titles in display order. Cogs tag items with
// `section: 'profile'` etc. via register(); we group them here.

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
    // Bucket the items by `section` and preserve the title order.
    const groups = new Map();
    for (const t of titles) groups.set(t.id, { title: t.title, items: [] });

    // Cogs without a section land in the first bucket ("overview" for
    // public, "systems" for mod).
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

/**
 * Split a list of formatted entries into chunks whose joined text is
 * at most `maxChunk` characters. Returns an array of chunks, each
 * preserving the entry order. Used to keep every embed field value
 * under Discord's 1024-character limit.
 */
function _chunkEntries(formattedEntries, maxChunk = 900) {
    const chunks = [];
    let current = [];
    let currentLen = 0;

    for (const entry of formattedEntries) {
        const len = entry.length + (current.length ? 2 : 0); // 2 = '\n\n'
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

/**
 * Convert a list of grouped sections into ready-to-addFields() rows,
 * splitting any field whose value would exceed Discord's 1024-char
 * limit into multiple fields with the same name plus "(تابع)".
 */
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
            'كل الأوامر المتاحة للأعضاء العاديين. اضغط أي زر من `/tokyo` للتنقل، ' +
            'أو اكتب الأمر بعد `/` مباشرة في أي قناة.'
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
