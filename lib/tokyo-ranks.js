// ════════════════════════════════════════════════
//  🎖️  𝐓𝐨𝐤𝐲𝐨 Ranks — سلّم الرتب والمستويات
// ════════════════════════════════════════════════

export const RANK_BRAND = '𝐓𝐨𝐤𝐲𝐨';

export const RANK_TIERS = Object.freeze([
    { key: 'newbie',   emoji: '🌱', en: 'Newbie',   ar: 'مبتدئ',   level: 0  },
    { key: 'bronze',   emoji: '🥉', en: 'Bronze',   ar: 'برونز',   level: 5  },
    { key: 'silver',   emoji: '🥈', en: 'Silver',   ar: 'فضي',     level: 10 },
    { key: 'gold',     emoji: '🥇', en: 'Gold',     ar: 'ذهبي',    level: 15 },
    { key: 'platinum', emoji: '💎', en: 'Platinum', ar: 'بلاتيني', level: 30 },
    { key: 'global',   emoji: '👑', en: 'Global',   ar: 'جلوبال',  level: 50 },
]);

export const RANK_GROUPS = Object.freeze([
    {
        id: 'staff',
        title: '👑 الإدارة والوسطاء',
        items: [
            { emoji: '👑', name: 'Emperor',          note: 'مسؤول وسطاء' },
            { emoji: '👑', name: 'Co Owner',         note: 'نائب مسؤول وسطاء' },
            { emoji: '👑', name: 'Owner',            note: 'المالك' },
            { emoji: '👑', name: 'Mm Owners',        note: 'نائب مسؤول وسطاء' },
            { emoji: '👑', name: 'MmS',              note: 'وسطاء القمة' },
            { emoji: '💰', name: 'Pricing Officer',  note: 'مسؤول التسعير' },
            { emoji: '🐎', name: 'Mm3',              note: 'وسيط مبتدئ' },
            { emoji: '♟️', name: 'Mm1',              note: 'وسيط السيرفر' },
        ],
    },
    {
        id: 'special',
        title: '🌟 الرتب المميزة',
        items: [
            { emoji: '🪐', name: "Famous's" },
            { emoji: '👑', name: 'VIP Customer' },
            { emoji: '🛸', name: 'Special Customer' },
            { emoji: '🤖', name: 'Developer' },
            { emoji: '🟣', name: 'Designer' },
            { emoji: '⭐', name: 'Special' },
            { emoji: '💸', name: "Friend's" },
        ],
    },
    {
        id: 'games',
        title: '🎮 رتب اللاعبين',
        items: [
            { emoji: '🍧', name: 'Warrior' },
            { emoji: '🐲', name: 'Champion' },
            { emoji: '🗡️', name: 'Shadow' },
            { emoji: '🌟', name: 'Demon' },
            { emoji: '🌙', name: 'Overlord' },
        ],
    },
    {
        id: 'anime',
        title: '⛩️ رتب الأنمي',
        items: [
            { emoji: '⛩️', name: 'Gojo' },
            { emoji: '🏮', name: 'Sukuna' },
            { emoji: '👒', name: 'Luffy' },
            { emoji: '🗡️', name: 'Zoro' },
            { emoji: '🥷', name: 'Itachi' },
            { emoji: '🥷', name: 'Naruto' },
            { emoji: '🎩', name: 'Levi' },
            { emoji: '🐇', name: 'Aizen' },
            { emoji: '🧣', name: 'Mikasa' },
            { emoji: '🔮', name: 'Kashimo' },
        ],
    },
    {
        id: 'warnings',
        title: '⚠️ التحذيرات',
        items: [
            { emoji: '🏴‍☠️', name: 'Blacklist', note: 'محظور' },
            { emoji: '⚠️', name: 'Warn 3' },
            { emoji: '⚠️', name: 'Warn 2' },
            { emoji: '⚠️', name: 'Warn 1' },
        ],
    },
    {
        id: 'honor',
        title: '🎖️ التقدير والشارات',
        items: [
            { emoji: '⭐', name: 'شكراً لخدمتك', note: 'الوسطاء' },
            { emoji: '💐', name: 'شكراً لخدمتك', note: 'الإدارة' },
            { emoji: '💐', name: 'شكراً لخدمتك' },
            { emoji: '🧤', name: 'Family' },
            { emoji: '⚖️', name: '2FA' },
            { emoji: '✅', name: '2FA مُفعّل' },
            { emoji: '🏖️', name: 'إجازة' },
        ],
    },
]);

export function rankTierForLevel(level) {
    const lvl = Number.isFinite(Number(level)) ? Math.max(0, Math.floor(Number(level))) : 0;
    let current = RANK_TIERS[0];
    for (const tier of RANK_TIERS) {
        if (lvl >= tier.level) current = tier;
    }
    return current;
}

export function nextRankTier(level) {
    const lvl = Number.isFinite(Number(level)) ? Math.max(0, Math.floor(Number(level))) : 0;
    for (const tier of RANK_TIERS) {
        if (tier.level > lvl) return tier;
    }
    return null;
}

export function formatTier(tier) {
    if (!tier) return '—';
    return `${tier.emoji} ${tier.en}`;
}

export function tokyoRoleName(item) {
    const label = item?.name ?? '';
    const emoji = item?.emoji ? ` ${item.emoji}` : '';
    return `${RANK_BRAND} ♯ ${label}${emoji}`;
}

export function formatRankLine(item) {
    const note = item?.note ? ` — ${item.note}` : '';
    return `${tokyoRoleName(item)}${note}`;
}

export const RANK_GROUP_COLORS = Object.freeze({
    staff:    0xE74C3C,
    special:  0x9B59B6,
    games:    0x3498DB,
    anime:    0x1ABC9C,
    warnings: 0xF1C40F,
    honor:    0x2ECC71,
});

export const TIER_COLORS = Object.freeze({
    newbie:   0x95A5A6,
    bronze:   0xCD7F32,
    silver:   0xC0C0C0,
    gold:     0xFFD700,
    platinum: 0x4FD1C5,
    global:   0x8B5CF6,
});

const DUPLICATE_NOTE_NAMES = new Set(['شكراً لخدمتك']);

export function tokyoRoleNameForCreation(item) {
    const label = item?.name ?? '';
    const emoji = item?.emoji ? ` ${item.emoji}` : '';
    const note = item?.note && DUPLICATE_NOTE_NAMES.has(label) ? ` — ${item.note}` : '';
    return `${RANK_BRAND} ♯ ${label}${note}${emoji}`;
}

export function tierRoleName(tier) {
    if (!tier) return '—';
    return `${RANK_BRAND} ♯ ${tier.en} ${tier.emoji}`;
}

export function allRankRoleDefs() {
    const defs = [];
    const compact = process.env.COMPACT_RANK_ROLES === 'true';
    for (const group of RANK_GROUPS) {
        if (compact && group.id !== 'warnings') continue;
        for (const item of group.items) {
            defs.push({
                name: tokyoRoleNameForCreation(item),
                label: item.name,
                group: group.id,
                color: RANK_GROUP_COLORS[group.id] ?? 0,
                hoist: group.id === 'staff',
            });
        }
    }
    for (const tier of RANK_TIERS) {
        defs.push({
            name: tierRoleName(tier),
            label: tier.en,
            group: 'tier',
            tierKey: tier.key,
            level: tier.level,
            color: TIER_COLORS[tier.key] ?? 0,
            hoist: tier.key !== 'newbie',
        });
    }
    return defs;
}

export function buildRankFields() {
    const fields = [];
    fields.push({
        name: '📈 مستويات النشاط (تلقائي)',
        value: RANK_TIERS.map((t) => `${t.emoji} **${t.en}** — Level ${t.level}`).join('\n'),
        inline: false,
    });
    for (const group of RANK_GROUPS) {
        fields.push({
            name: group.title,
            value: group.items.map(formatRankLine).join('\n'),
            inline: false,
        });
    }
    return fields;
}
