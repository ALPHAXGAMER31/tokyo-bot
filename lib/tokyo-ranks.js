// ════════════════════════════════════════════════
//  🎖️  𝐓𝐨𝐤𝐲𝐨 Ranks — سلّم الرتب والمستويات
//     منطق نقي بدون discord.js (قابل للاختبار)
// ════════════════════════════════════════════════

export const RANK_BRAND = '𝐓𝐨𝐤𝐲𝐨';

// ── مستويات النشاط: كل ما يوصل العضو لمستوى بياخد رتبته ──
export const RANK_TIERS = Object.freeze([
    { key: 'newbie',   emoji: '🌱', en: 'Newbie',   ar: 'مبتدئ',   level: 0  },
    { key: 'bronze',   emoji: '🥉', en: 'Bronze',   ar: 'برونز',   level: 5  },
    { key: 'silver',   emoji: '🥈', en: 'Silver',   ar: 'فضي',     level: 10 },
    { key: 'gold',     emoji: '🥇', en: 'Gold',     ar: 'ذهبي',    level: 15 },
    { key: 'platinum', emoji: '💎', en: 'Platinum', ar: 'بلاتيني', level: 30 },
    { key: 'global',   emoji: '👑', en: 'Global',   ar: 'جلوبال',  level: 50 },
]);

// ── مجموعات رتب السيرفر (بنفس ترتيب الهيئة بس بعلامة 𝐓𝐨𝐤𝐲𝐨) ──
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

// ── رتبة العضو حسب مستواه ──
export function rankTierForLevel(level) {
    const lvl = Number.isFinite(Number(level)) ? Math.max(0, Math.floor(Number(level))) : 0;
    let current = RANK_TIERS[0];
    for (const tier of RANK_TIERS) {
        if (lvl >= tier.level) current = tier;
    }
    return current;
}

// ── الرتبة الجاية (أو null لو وصل لأعلى رتبة) ──
export function nextRankTier(level) {
    const lvl = Number.isFinite(Number(level)) ? Math.max(0, Math.floor(Number(level))) : 0;
    for (const tier of RANK_TIERS) {
        if (tier.level > lvl) return tier;
    }
    return null;
}

// ── الاسم الكامل للرتبة (مثال: "🥉 Bronze") ──
export function formatTier(tier) {
    if (!tier) return '—';
    return `${tier.emoji} ${tier.en}`;
}

// ── اسم الرتبة بصيغة السيرفر: 𝐓𝐨𝐤𝐲𝐨 ♯ Emperor 👑 ──
export function tokyoRoleName(item) {
    const label = item?.name ?? '';
    const emoji = item?.emoji ? ` ${item.emoji}` : '';
    return `${RANK_BRAND} ♯ ${label}${emoji}`;
}

// ── سطر عرض لمجموعة: "👑 𝐓𝐨𝐤𝐲𝐨 ♯ Emperor — مسؤول وسطاء" ──
export function formatRankLine(item) {
    const note = item?.note ? ` — ${item.note}` : '';
    return `${tokyoRoleName(item)}${note}`;
}

// ── حقول الإيمبد للوحة الرتب (كل حقل ≤ 1024 حرف) ──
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
