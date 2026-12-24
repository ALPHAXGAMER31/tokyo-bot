// ═══════════════════════════════════════════════════════════════
//  🧭  lib/hub.js — 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋 JS two-command hub
//
//   The whole bot is driven by exactly two slash commands:
//
//     /tokyo        → the member hub  (many embeds + buttons)
//     /tokyo-admin  → the admin/owner hub (many embeds + buttons)
//
//   Every button on a hub panel carries a customId of the form
//
//     at:<scope>:<actionId>        scope = 'public' | 'admin'
//
//   and resolves to one of these action kinds:
//
//     nav     → open another panel (target = panel id)
//     back    → return to the scope main panel
//     reg     → run a feature that registered itself in the menu
//               registry (target = registry button customId)
//     cmd     → run a slash command internally through a synthetic
//               interaction adapter (target = command name, plus an
//               optional subcommand / static options)
//     modal   → open a Modal, then run the mapped command on submit
//     help    → render the text-only help embed for the scope
//
//   Nothing here touches Discord directly except building the
//   component objects — the dispatcher lives in cogs/menu.js.
// ═══════════════════════════════════════════════════════════════

import {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
} from 'discord.js';

import { buildRankFields } from './tokyo-ranks.js';

export const BRAND_NAME  = '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬';
export const BRAND_COLOR = 0x8b5cf6;
export const ADMIN_COLOR = 0xED4245;
export const OK_COLOR    = 0x57F287;

const STYLE = {
    primary:   ButtonStyle.Primary,
    secondary: ButtonStyle.Secondary,
    success:   ButtonStyle.Success,
    danger:    ButtonStyle.Danger,
};

// ── Media gating (music/quran) ───────────────────────────────
//
// عشان lib/hub.js يفضل «pure» من غير dotenv/قراءة secrets، بدالة
// flag معرفة من بره: الـcaller بيعدّي `{ mediaEnabled: true|false }`
// (cogs/menu.js بتقرا `process.env.MEDIA_ENABLED` عند التشغيل).
// الافتراضي false = الميديا مخفية وشكلها «غير متاحة» لحد ما حد
// يعدّي flag صريح بتاع التشغيل.
//
// بتحكم على: أزرار التنقل (music/quran) + كل محتوى اللوحات بتاعتها
// عشان الأزرار القديمة في رسائل ديسكورد الأقدم متفضلش قابلة للعمل،
// وكذلك الميديا متتعرضش في اللوحة أبداً.

export const MEDIA_ACTIONS = Object.freeze(new Set([
    'music', 'quran',                              // أزرار التنقل
    'play', 'skip', 'stop', 'queue', 'loop',       // محتوى الموسيقى
    'reciters', 'surah', 'search',                 // محتوى القرآن
]));

const MEDIA_PANELS = Object.freeze(new Set([
    'public_music',
    'public_quran',
]));

export function isMediaGated(key, { mediaEnabled = false } = {}) {
    if (mediaEnabled) return false;
    return MEDIA_ACTIONS.has(key) || MEDIA_PANELS.has(key);
}

// ── Action catalog ───────────────────────────────────────────
//
// label/emoji/style are display only; kind/target/subcommand/options
// decide what the dispatcher does.

export const HUB_ACTIONS = Object.freeze({

    // ── navigation ──
    back:       { scope: 'public', kind: 'back',  label: 'رجوع',      emoji: '↩️', style: 'secondary' },

    // ── public: lookups ──
    //  (ux/slim-hub Task 1): أزرار stats / help اتشالت من اللوحة العامة —
    //  الإحصائيات والدليل ليهم قنوات مخصصة، وأكوادهم نفسها فضلة زي ما هي.
    rank:        { scope: 'public', kind: 'cmd',   target: 'rank',        label: 'بطاقتي',        emoji: '🪪', style: 'primary' },
    leaderboard: { scope: 'public', kind: 'cmd',   target: 'leaderboard', label: 'المتصدرين',     emoji: '🏆', style: 'primary' },

    // ── public: sub panels ──
    music:   { scope: 'public', kind: 'nav', target: 'public_music',   label: 'الموسيقى',  emoji: '🎵', style: 'primary' },
    quran:   { scope: 'public', kind: 'nav', target: 'public_quran',   label: 'القرآن',    emoji: '📖', style: 'primary' },
    ticket:  { scope: 'public', kind: 'nav', target: 'public_tickets', label: 'تذكرة دعم', emoji: '🎫', style: 'primary' },
    rooms:   { scope: 'public', kind: 'nav', target: 'public_rooms',   label: 'غرفة خاصة', emoji: '🏠', style: 'success' },
    ranks:   { scope: 'public', kind: 'nav', target: 'public_ranks',   label: 'الرتب',     emoji: '🎖️', style: 'primary' },

    // ── public: private rooms (الفئات الخاصة) ──
    'rooms-create':  { scope: 'public', kind: 'reg', target: 'pc:create',  label: 'إنشاء كاتيجوري', emoji: '🏗️', style: 'success' },
    'rooms-join':    { scope: 'public', kind: 'reg', target: 'pc:join',    label: 'انضم بكود',      emoji: '🔑', style: 'primary' },
    'rooms-manage':  { scope: 'public', kind: 'reg', target: 'pc:manage',  label: 'إدارة غرفتي',    emoji: '⚙️', style: 'secondary' },
    'rooms-history': { scope: 'public', kind: 'reg', target: 'pc:history', label: 'سجل عملياتي',    emoji: '📋', style: 'secondary' },
    'rooms-help':    { scope: 'public', kind: 'reg', target: 'pc:help',    label: 'مساعدة',         emoji: '❓', style: 'secondary' },
    'rooms-admin':   { scope: 'admin',  kind: 'reg', target: 'pc:admin',   label: 'إدارة الغرف',    emoji: '🛡️', style: 'danger' },

    // ── public: forms + media ──
    suggest: { scope: 'public', kind: 'modal', target: 'suggest', label: 'اقتراح',   emoji: '💡', style: 'success' },
    ai:      { scope: 'public', kind: 'modal', target: 'ai',      label: 'اسأل البوت (TOKYO BOT)', emoji: '🤖', style: 'primary' },
    'ai-reset': { scope: 'public', kind: 'cmd', target: 'ai-reset', label: 'مسح المحادثة', emoji: '🧹', style: 'secondary' },

    // ── public: 💰 نظام نقاط 𝐓𝐨𝐤𝐲𝐨 (economy) ──
    eco:            { scope: 'public', kind: 'nav',   target: 'public_economy', label: 'نقاطي',        emoji: '💰', style: 'success' },
    'eco-balance':  { scope: 'public', kind: 'cmd',   target: 'eco',            label: 'رصيدي',        emoji: '💰', style: 'primary' },
    'eco-daily':    { scope: 'public', kind: 'cmd',   target: 'eco-daily',      label: 'اليومية',      emoji: '🎁', style: 'success' },
    'eco-pay':      { scope: 'public', kind: 'modal', target: 'eco-pay',        label: 'تحويل نقاط',   emoji: '💸', style: 'primary' },
    'eco-shop':     { scope: 'public', kind: 'cmd',   target: 'eco-shop',       label: 'المتجر',       emoji: '🛒', style: 'primary' },
    'eco-buy':      { scope: 'public', kind: 'modal', target: 'eco-buy',        label: 'شراء',         emoji: '🛍️', style: 'success' },
    'eco-flip':     { scope: 'public', kind: 'modal', target: 'eco-coinflip',   label: 'لعبة العملة',  emoji: '🪙', style: 'secondary' },
    'eco-top':      { scope: 'public', kind: 'cmd',   target: 'eco-top',        label: 'الأغنى',       emoji: '🏆', style: 'secondary' },
    play:    { scope: 'public', kind: 'modal', target: 'play',    label: 'تشغيل',    emoji: '▶️', style: 'success' },
    search:  { scope: 'public', kind: 'modal', target: 'search',  label: 'بحث',      emoji: '🔎', style: 'primary' },
    skip:    { scope: 'public', kind: 'cmd',   target: 'skip',    label: 'تخطي',     emoji: '⏭️', style: 'primary' },
    stop:    { scope: 'public', kind: 'cmd',   target: 'stop',    label: 'إيقاف',    emoji: '⏹️', style: 'danger' },
    queue:   { scope: 'public', kind: 'cmd',   target: 'queue',   label: 'القائمة',  emoji: '📜', style: 'secondary' },
    loop:    { scope: 'public', kind: 'cmd',   target: 'loop',    label: 'تكرار',    emoji: '🔁', style: 'secondary' },
    reciters:{ scope: 'public', kind: 'cmd',   target: 'reciters',label: 'القرّاء',  emoji: '🎙️', style: 'primary' },
    surah:   { scope: 'public', kind: 'cmd',   target: 'surah',   label: 'سورة',     emoji: '🎧', style: 'primary' },

    // ── admin ──

    // ⚡ أزرار الأقسام (ux/hub-redesign Task C) — open sub-panels
    'admin-systems':  { scope: 'admin', kind: 'nav', target: 'admin_systems',  label: 'الأنظمة',          emoji: '⚙️',  style: 'primary' },
    'admin-security': { scope: 'admin', kind: 'nav', target: 'admin_security', label: 'الحماية والإشراف', emoji: '🛡️', style: 'danger' },
    'admin-owner':    { scope: 'admin', kind: 'nav', target: 'admin_owner',    label: 'أدوات المالك',     emoji: '👑', style: 'primary', ownerOnly: true },
    'admin-backups':  { scope: 'admin', kind: 'nav', target: 'admin_backups',  label: 'النسخ الاحتياطي',  emoji: '💾', style: 'primary' },
    'admin-economy':  { scope: 'admin', kind: 'nav', target: 'admin_economy',  label: 'النقاط والاقتصاد', emoji: '💰', style: 'primary' },

    'ticket-config':      { scope: 'admin', kind: 'reg',  target: 'ticket:config:open',  label: 'إعدادات التذاكر', emoji: '🎟️', style: 'primary' },
    'verify-config':      { scope: 'admin', kind: 'reg',  target: 'verify:config:open',  label: 'إعدادات التحقق', emoji: '✅', style: 'primary' },
    'welcome-config':     { scope: 'admin', kind: 'reg',  target: 'welcome:config:open', label: 'إعدادات الترحيب', emoji: '👋', style: 'primary' },
    'security-config':    { scope: 'admin', kind: 'reg',  target: 'security:config:open',label: 'إعدادات الحماية', emoji: '🛡️', style: 'danger' },
    'punisher':           { scope: 'admin', kind: 'reg',  target: 'punisher:dashboard:open', label: 'لوحة الإشراف', emoji: '🔨', style: 'danger' },
    'punisher-status':    { scope: 'admin', kind: 'reg',  target: 'punisher:status:open',    label: 'حالة عضو',     emoji: '🔍', style: 'secondary' },
    'lockdown-off':       { scope: 'admin', kind: 'reg',  target: 'security:lockdown:disable', label: 'فتح السيرفر', emoji: '🔓', style: 'success' },
    'lockdown-on':        { scope: 'admin', kind: 'reg',  target: 'security:lockdown:enable',  label: 'قفل السيرفر', emoji: '🔒', style: 'danger' },
    'backups-list':       { scope: 'admin', kind: 'reg',  target: 'security:backups:list',   label: 'قائمة النسخ',  emoji: '📂', style: 'secondary' },
    'backups-create':     { scope: 'admin', kind: 'reg',  target: 'security:backups:create', label: 'نسخة حماية',   emoji: '🛡️', style: 'primary' },

    // 💰 إدارة الاقتصاد (admin-scope — نفس بوابة /tokyo-admin)
    'eco-shop-add':       { scope: 'admin', kind: 'modal', target: 'eco-shop-add',    label: 'إضافة منتج',   emoji: '➕', style: 'success' },
    'eco-shop-remove':    { scope: 'admin', kind: 'modal', target: 'eco-shop-remove', label: 'حذف منتج',     emoji: '🗑️', style: 'danger' },
    'eco-give':           { scope: 'admin', kind: 'modal', target: 'eco-give',        label: 'منح نقاط',     emoji: '🎁', style: 'primary' },

    'level-config':       { scope: 'admin', kind: 'cmd',  target: 'level-config',  subcommand: 'list', label: 'إعدادات المستويات', emoji: '⭐', style: 'primary' },
    'suggest-config':     { scope: 'admin', kind: 'cmd',  target: 'suggest-config', subcommand: 'view', label: 'إعدادات الاقتراحات', emoji: '💡', style: 'primary' },
    'set-logs':           { scope: 'admin', kind: 'modal',target: 'setlogs',       label: 'قناة السجلات', emoji: '📝', style: 'primary' },
    'roles':              { scope: 'admin', kind: 'cmd',  target: 'roles',        subcommand: 'manage', label: 'مدير الرتب', emoji: '🎭', style: 'primary' },
    'command-channel':    { scope: 'admin', kind: 'modal',target: 'commandchannel', label: 'قناة الأوامر', emoji: '📡', style: 'secondary' },

    // 📈 لوحة المستويات (ux/finish Task L) — أدوات المستويات وصلت للـhub.
    //  كل الأزرار admin-scope (نفس بوابة /tokyo-admin)؛ الأوامر نفسها كلها
    //  Administrator-gated أصلًا، والديسباشر بيطبّق isAdmin قبل التنفيذ.
    'admin-levels':       { scope: 'admin', kind: 'nav',   target: 'admin_levels',        label: 'المستويات',          emoji: '📈', style: 'primary' },
    'level-debug':        { scope: 'admin', kind: 'cmd',   target: 'level-debug',         label: 'تشخيص المستويات',    emoji: '🔧', style: 'secondary' },
    'level-add-xp':       { scope: 'admin', kind: 'modal', target: 'addxp',               label: 'إضافة XP',           emoji: '➕', style: 'success' },
    'level-remove-xp':    { scope: 'admin', kind: 'modal', target: 'removexp',            label: 'خصم XP',             emoji: '➖', style: 'danger' },
    'level-set':          { scope: 'admin', kind: 'modal', target: 'setlevel',            label: 'تعيين مستوى',        emoji: '🎯', style: 'primary' },
    'level-reset':        { scope: 'admin', kind: 'modal', target: 'resetlevel',          label: 'تصفير مستوى',        emoji: '🧹', style: 'danger' },
    'level-simulate':     { scope: 'admin', kind: 'modal', target: 'simulate',            label: 'محاكاة رسالة',       emoji: '🧪', style: 'secondary' },
    'unsetcommandchannel':{ scope: 'admin', kind: 'cmd',   target: 'unsetcommandchannel', label: 'إلغاء قناة الأوامر', emoji: '📴', style: 'secondary' },

    // 👑 أدوات المالك — ownerOnly: مش بتظهر ولا بتشتغل غير للمالك
    'restart':    { scope: 'admin', kind: 'cmd', target: 'restart',   ownerOnly: true, label: 'إعادة تشغيل', emoji: '🔄', style: 'danger' },
    'owner-status':{ scope: 'admin', kind: 'cmd', target: 'bot-status', ownerOnly: true, label: 'حالة البوت', emoji: '🤖', style: 'secondary' },
    'owner-log':  { scope: 'admin', kind: 'cmd', target: 'owner-log', ownerOnly: true, label: 'سجل المالك',  emoji: '📜', style: 'secondary' },
    'owner-perms':{ scope: 'admin', kind: 'cmd', target: 'permissions-audit', ownerOnly: true, label: 'تدقيق الصلاحيات', emoji: '🔐', style: 'secondary' },
    'backup-db':  { scope: 'admin', kind: 'cmd', target: 'backup-db', subcommand: 'list', ownerOnly: true, label: 'قائمة النسخ', emoji: '💾', style: 'primary' },
    'backup-db-create': { scope: 'admin', kind: 'cmd', target: 'backup-db', subcommand: 'create', ownerOnly: true, label: 'نسخة الآن', emoji: '📥', style: 'success' },
    'backup-export':    { scope: 'admin', kind: 'cmd', target: 'export', ownerOnly: true, label: 'تصدير snapshot', emoji: '📤', style: 'secondary' },
    'maintenance':{ scope: 'admin', kind: 'modal', target: 'maintenance', ownerOnly: true, label: 'الصيانة', emoji: '🛠️', style: 'danger' },
    'broadcast':  { scope: 'admin', kind: 'modal', target: 'broadcast', ownerOnly: true, label: 'إذاعة', emoji: '📢', style: 'primary' },
    'reload':     { scope: 'admin', kind: 'modal', target: 'reload', ownerOnly: true, label: 'إعادة تحميل', emoji: '♻️', style: 'primary' },
    'staff-help': { scope: 'admin', kind: 'help',  label: 'دليل المشرفين', emoji: '📖', style: 'secondary' },
});

// ── Removed actions (backward compatibility) ─────────────────
//
// أزرار كانت موجودة في نسخ قديمة من اللوحة واتحذفت. لو حد دسّ
// على زر قديم من رسالة قديمة في ديسكورد، الـديسباشر بيرد عليه برسالة
// لطيفة «الزر ده اتشال» بدل «زر غير معروف».
//
//   verify / welcome           → اتحذفوا في ux/hub-redesign (Task B)
//   server-stats / bot-stats / ping → اتدمجوا في زر الإحصائيات الواحد
//   stats / help               → اتشالوا من اللوحة العامة في ux/slim-hub —
//                                 الإحصائيات والدليل ليهم قنوات مخصصة
//                                 والأكواد نفسها فضلة زي ما هي
//   ticket                     → اتشال في ux/slim-hub، رجع مؤقتًا في
//                                 fix/owner-infinite (Task D)، وبعدين
//                                 اتشال تاني بطلب المالك — التذاكر من
//                                 لوحة قناة الدعم المخصصة بس

export const REMOVED_HUB_ACTIONS = Object.freeze(new Set([
    'verify',
    'welcome',
    'server-stats',
    'bot-stats',
    'ping',
    'stats',
    'help',
]));

// ── Panels ───────────────────────────────────────────────────
//
// Each panel = embed builder + button rows (action keys). A row
// may hold at most 5 buttons; the message may hold at most 5 rows.

export const PANELS = Object.freeze({

    public_home: {
        scope: 'public',
        embed: (ctx) => baseEmbed(ctx)
            .setTitle('🧭 مركز 𝐓𝐨𝐤𝐲𝐨 — كل حاجة في مكان واحد')
            .setDescription(
                'أهلاً بيك في **𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋** 👋\n' +
                'كل ميزات البوت تحت في أزرار — دوس على اللي عايزه ومفيش أوامر تانية تحتاجها.\n\n' +
                '> 🪪 مستواك وترتيبك\n' +
                '> 💰 نقاط ومتجر وألعاب\n' +
                '> 🏠 غرفة خاصة (كاتيجوري برايفت)\n' +
                '> 💡 اقتراحات' +
                (ctx.mediaEnabled ? '\n> 🎵 موسيقى · 📖 قرآن' : ''),
            ),
        rows: [
            ['rank', 'leaderboard', 'eco', 'rooms', 'suggest'],
            ['ai', 'ai-reset', 'music', 'quran'],
        ],
    },

    public_economy: {
        scope: 'public',
        embed: (ctx) => baseEmbed(ctx)
            .setTitle('💰 نقاط 𝐓𝐨𝐤𝐲𝐨')
            .setDescription(
                'اكسب نقاط من الرسائل، استلم مكافأة يومية، وحوّل لصحابك.\n\n' +
                '> 💰 **رصيدي** — محفظتك وترتيبك\n' +
                '> 🎁 **اليومية** — مكافأة كل يوم وبونص للسلسلة\n' +
                '> 💸 **تحويل نقاط** — ابعت نقاط لعضو\n' +
                '> 🛒 **المتجر** · 🛍️ **شراء** — منتجات ورتب\n' +
                '> 🪙 **لعبة العملة** — راهن على شعار أو كتابة\n' +
                '> 🏆 **الأغنى** — ترتيب أغنى الأعضاء',
            ),
        rows: [
            ['back', 'eco-balance', 'eco-daily', 'eco-pay'],
            ['eco-shop', 'eco-buy', 'eco-flip', 'eco-top'],
        ],
    },

    public_rooms: {
        scope: 'public',
        embed: (ctx) => baseEmbed(ctx)
            .setTitle('🏠 الغرف الخاصة')
            .setDescription(
                'اعمل **كاتيجوري برايفت** لنفسك، ومحدش يشوفه غير اللي إنت تدعوه. 👑\n\n' +
                '> 🏗️ **إنشاء كاتيجوري** — فئتك الخاصة + روم نصي وصوتي\n' +
                '> 🔑 **انضم بكود** — لو حد بعتلك كود الدخول\n' +
                '> ⚙️ **إدارة غرفتي** — ضيف/شيل أعضاء، الكود واللينك، اسم، حذف\n\n' +
                '📌 لكل عضو **3** كاتيجوريات كحد أقصى — ولو اتحذفت واحدة (إنت أو الإدارة) العدّاد يفضى وتقدر تعملها تاني.',
            ),
        rows: [
            ['back', 'rooms-create', 'rooms-join', 'rooms-manage'],
            ['rooms-history', 'rooms-help'],
        ],
    },

    public_music: {
        scope: 'public',
        embed: (ctx) => baseEmbed(ctx)
            .setTitle('🎵 الموسيقى')
            .setDescription('شغّل، تحكّم، وشوف قائمة التشغيل. **لازم تكون في روم صوتي.**'),
        rows: [
            ['back', 'play', 'skip', 'stop', 'queue'],
            ['loop'],
        ],
    },

    public_quran: {
        scope: 'public',
        embed: (ctx) => baseEmbed(ctx)
            .setTitle('📖 القرآن الكريم')
            .setDescription('القرّاء والسور وبحث سريع. **لازم تكون في روم صوتي.**'),
        rows: [
            ['back', 'reciters', 'surah', 'search'],
        ],
    },

    // 🎖️ لوحة الرتب والمستويات — كل رتب 𝐓𝐨𝐤𝐲𝐨 في مكان واحد (زر «كل الرتب» من /rank)
    public_ranks: {
        scope: 'public',
        embed: (ctx) => {
            const embed = baseEmbed(ctx)
                .setTitle('🎖️ رتب 𝐓𝐨𝐤𝐲𝐨 ومستوياتها')
                .setDescription(
                    'كل رتب السيرفر في مكان واحد. 🎖️\n' +
                    'مستواك بيطلع تلقائياً من الرسائل والصوت، وكل ما توصل لمستوى بتاخد رتبته.',
                );
            embed.addFields(buildRankFields());
            return embed;
        },
        rows: [
            ['back', 'rank', 'leaderboard'],
        ],
    },

    public_tickets: {
        scope: 'public',
        select: 'tickets',
        embed: (ctx) => baseEmbed(ctx)
            .setTitle('🎟️ الدعم الفني')
            .setDescription(
                'اختَر القسم من القائمة تحت وافتح تذكرة خاصة مع فريق الدعم.\n' +
                'هتفتح لك قناة خاصة بيها أنت والفريق فقط.',
            ),
        rows: [
            ['back'],
        ],
    },

    // ── admin ──
    // (ux/hub-redesign Task C) — الصفحة الرئيسية 4 أزرار أقسام فقط،
    // وكل قسم لوحة فرعية فيها زر رجوع. أزرار المالك ownerOnly.

    admin_home: {
        scope: 'admin',
        embed: (ctx) => adminEmbed(ctx)
            .setTitle('👑 لوحة إدارة 𝐓𝐨𝐤𝐲𝐨')
            .setDescription(
                'مركز تحكم كامل — مقسوم **5 أقسام**: الأنظمة، الحماية، أدوات المالك، النسخ الاحتياطي، والنقاط والاقتصاد.\n' +
                'دوس على القسم اللي عايزه من الأزرار تحت 👇\n' +
                '⚠️ اللوحة محمية — للأدمن والمالك فقط.' +
                (ctx.ownerIs ? '\n👑 قسم **أدوات المالك** ظاهرولك لأنك مالك.' : ''),
            ),
        rows: [
            ['admin-systems', 'admin-security', 'admin-owner', 'admin-backups', 'admin-economy'],
        ],
    },

    admin_systems: {
        scope: 'admin',
        embed: (ctx) => adminEmbed(ctx)
            .setTitle('⚙️ الأنظمة')
            .setDescription(
                'إعدادات الأنظمة: التذاكر · التحقق · الترحيب · الاقتراحات · المستويات · السجلات · الرتب · قناة الأوامر.\n' +
                'كل زر بيفتح إعدادات النظام بتاعه — وأدوات المستويات ليها لوحة كاملة 📈.',
            ),
        rows: [
            ['back', 'ticket-config', 'verify-config', 'welcome-config', 'suggest-config'],
            ['level-config', 'admin-levels', 'command-channel', 'unsetcommandchannel', 'set-logs'],
            ['roles', 'staff-help'],
        ],
    },

    // 📈 لوحة المستويات (ux/finish Task L) — أوامر المستويات اللي كانت
    //  مشتبهة عليها في REACHABILITY.md بقت متاحة من هنا.
    admin_levels: {
        scope: 'admin',
        embed: (ctx) => adminEmbed(ctx)
            .setTitle('📈 المستويات')
            .setDescription(
                'أدوات المستويات للإشراف: تشخيص قاعدة البيانات، إضافة/خصم XP، تعيين أو تصفير مستوى، ومحاكاة رسالة.\n' +
                '⚠️ **تصفير المستوى** محتاج ✅ تأكيد قبل التنفيذ.\n' +
                '👑 أعضاء الأونرز بدون حد أقصى للـXP — ومش بيتخصم منهم XP.',
            ),
        rows: [
            ['back', 'level-debug', 'level-add-xp', 'level-remove-xp', 'level-set'],
            ['level-reset', 'level-simulate', 'level-config'],
        ],
    },

    admin_security: {
        scope: 'admin',
        embed: (ctx) => adminEmbed(ctx)
            .setTitle('🛡️ الحماية والإشراف')
            .setDescription(
                'إعدادات الحماية، لوحة الإشراف، وقفل/فتح السيرفر.\n' +
                '⚠️ قفل السيرفر محتاج تأكيد قبل التنفيذ.',
            ),
        rows: [
            ['back', 'security-config', 'punisher', 'punisher-status'],
            ['lockdown-on', 'lockdown-off', 'backups-list', 'backups-create'],
        ],
    },

    admin_owner: {
        scope: 'admin',
        embed: (ctx) => adminEmbed(ctx)
            .setTitle('👑 أدوات المالك')
            .setDescription(
                'أدوات حساسة — **للمالك فقط**.\n' +
                'الإجراءات الخطرة (إعادة تشغيل، صيانة، إذاعة، تحميل، قفل) بتطلب ✅ تأكيد قبل التنفيذ.',
            ),
        rows: [
            ['back', 'restart', 'maintenance', 'broadcast', 'reload'],
            ['owner-status', 'owner-log', 'owner-perms'],
        ],
    },

    admin_backups: {
        scope: 'admin',
        embed: (ctx) => adminEmbed(ctx)
            .setTitle('💾 النسخ الاحتياطي لقواعد البيانات')
            .setDescription(
                'قائمة وإنشاء نسخة احتياطية فورية لكل قواعد البيانات، وتصدير snapshot شامل — **للمالك فقط**.\n' +
                '⚠️ الاستعادة (/import) بتكون بأمر وصورة (مرفق ملف) — مش متاحة كزر.',
            ),
        rows: [
            ['back', 'backup-db', 'backup-db-create', 'backup-export'],
        ],
    },

    admin_economy: {
        scope: 'admin',
        embed: (ctx) => adminEmbed(ctx)
            .setTitle('💰 النقاط والاقتصاد')
            .setDescription(
                'إدارة نظام نقاط 𝐓𝐨𝐤𝐲𝐨:\n' +
                '> ➕ **إضافة منتج** — اسم + سعر + رتبة (اختياري)\n' +
                '> 🗑️ **حذف منتج** — برقم المنتج\n' +
                '> 🎁 **منح نقاط** — لعضو معيّن (السالب خصم)',
            ),
        rows: [
            ['back', 'eco-shop-add', 'eco-shop-remove', 'eco-give'],
        ],
    },
});

export function mainPanelForScope(scope) {
    return scope === 'admin' ? 'admin_home' : 'public_home';
}

// ── Component builders ───────────────────────────────────────

function baseEmbed(ctx = {}) {
    const { guildName = 'السيرفر', memberCount = 0 } = ctx;
    return new EmbedBuilder()
        .setColor(BRAND_COLOR)
        .setFooter({ text: BRAND_NAME })
        .addFields({ name: '👥 الأعضاء', value: `${memberCount}`, inline: true })
        .setTimestamp();
}

function adminEmbed(ctx = {}) {
    const { guildName = 'السيرفر', memberCount = 0 } = ctx;
    return new EmbedBuilder()
        .setColor(ADMIN_COLOR)
        .setFooter({ text: BRAND_NAME })
        .addFields({ name: '👥 الأعضاء', value: `${memberCount}`, inline: true })
        .setTimestamp();
}

function buttonFor(key, scope, opts = {}) {
    const a = HUB_ACTIONS[key];
    if (!a) return null;

    // 👑 أدوات المالك: مش بتترندر غير للمالك (ownerIs) —
    // لو مش مالك تختفي من اللوحة تماماً.
    if (a.ownerOnly && !opts.ownerIs) return null;

    // Back button belongs to the panel scope.
    if (a.kind === 'back') {
        return new ButtonBuilder()
            .setCustomId(`at:${scope}:back`)
            .setLabel(a.label)
            .setEmoji(a.emoji)
            .setStyle(ButtonStyle.Secondary);
    }

    return new ButtonBuilder()
        .setCustomId(`at:${a.scope}:${key}`)
        .setLabel(a.label)
        .setEmoji(a.emoji)
        .setStyle(STYLE[a.style] ?? ButtonStyle.Primary);
}

export function buildRow(keys, scope, opts = {}) {
    const row = new ActionRowBuilder();
    for (const key of keys) {
        if (isMediaGated(key, opts)) continue;   // 🎵 الميديا مخفية لو flag مش مفعّل
        const b = buttonFor(key, scope, opts);
        if (b) row.addComponents(b);
    }
    // صف فاضي (كل أزراره متشالوا) مش بيتحدّث في ديسكورد — بيرجّع null.
    return row.components.length ? row : null;
}

// A standalone "back" row (used to attach to command outputs).
export function backRow(scope) {
    return buildRow(['back'], scope);
}

// Build the message payload for a panel. `ticketsRow` may be
// supplied by the dispatcher (it needs lib/tickets.js).
// opts: { mediaEnabled } — بيعمل فلتر لأزرار الموسيقى/القرآن.
export function buildPanelMessage(panelId, ctx = {}, extraRows = [], opts = {}) {
    const panel = PANELS[panelId] ?? PANELS[mainPanelForScope('public')];
    const embed = panel.embed(ctx);

    const rows = [];
    if (panel.kind === 'help') {
        // The dispatcher replaces this with the registry help embed.
        return { embeds: [embed], components: [buildRow(['back'], panel.scope)].filter(Boolean), panel };
    }

    for (const extra of extraRows) rows.push(extra);
    for (const r of panel.rows ?? []) {
        const row = buildRow(r, panel.scope, opts);
        if (row) rows.push(row);
    }

    return { embeds: [embed], components: rows.slice(0, 5), panel };
}

// ── customId parsing ─────────────────────────────────────────

export function parseHubId(customId) {
    if (!customId || typeof customId !== 'string') return null;
    const parts = customId.split(':');
    if (parts[0] !== 'at' || parts.length < 3) return null;
    const [, scope, id] = parts;
    if (scope !== 'public' && scope !== 'admin') return null;
    return { scope, id };
}

export function isHubId(customId) {
    return typeof customId === 'string' && customId.startsWith('at:');
}

// ── Modal catalog ────────────────────────────────────────────
//
// Each modal maps to a slash command. On submit the dispatcher runs
// that command through the synthetic interaction with the collected
// options. `channel: true` tells the dispatcher to resolve the value
// into a real guild channel before running the command.

export const MODALS = Object.freeze({
    ai: {
        title: '🤖 اسأل البوت (TOKYO BOT)',
        command: 'ai',
        fields: [
            { id: 'question', label: 'سؤالك أو استفسارك', style: 'paragraph', required: true, max: 1000 },
        ],
    },
    suggest: {
        title: '💡 إرسال اقتراح',
        command: 'suggest',
        fields: [
            { id: 'content', label: 'نص الاقتراح', style: 'paragraph', required: true, max: 1024 },
        ],
    },
    play: {
        title: '🎵 تشغيل',
        command: 'play',
        fields: [
            { id: 'query', label: 'اسم الأغنية أو الرابط', style: 'short', required: true, max: 200 },
        ],
    },
    search: {
        title: '🔎 بحث عن سورة',
        command: 'search',
        fields: [
            { id: 'query', label: 'اسم السورة أو رقمها', style: 'short', required: true, max: 100 },
        ],
    },
    reload: {
        title: '♻️ إعادة تحميل cog',
        command: 'reload',
        fields: [
            { id: 'cog', label: 'اسم الـcog (مثال: media.js)', style: 'short', required: true, max: 100 },
        ],
    },
    maintenance: {
        title: '🛠️ وضع الصيانة',
        command: 'maintenance',
        fields: [
            { id: 'mode',   label: 'enable أو disable', style: 'short', required: true, max: 10 },
            { id: 'reason', label: 'السبب (اختياري)',   style: 'short', required: false, max: 200 },
        ],
    },
    broadcast: {
        title: '📢 إذاعة للرسائل',
        command: 'broadcast',
        fields: [
            { id: 'message', label: 'نص الرسالة', style: 'paragraph', required: true, max: 1000 },
            { id: 'target',  label: 'هدف الإرسال (اختياري)', style: 'short', required: false, max: 100 },
        ],
    },
    setlogs: {
        title: '📝 قناة السجلات',
        command: 'set-logs',
        fields: [
            { id: 'channel', label: 'ID القناة', style: 'short', required: true, max: 30, channel: true },
        ],
    },
    commandchannel: {
        title: '📡 قناة الأوامر',
        command: 'setcommandchannel',
        fields: [
            { id: 'channel', label: 'ID القناة', style: 'short', required: true, max: 30, channel: true },
        ],
    },

    // 📈 مودالات المستويات (ux/finish Task L) — كلها بتستدعي نفس أمر
    //  السلاش الأصلي عن طريق الـsynthetic adapter (بدون تكرار للمنطق).
    //  الحقل user:true بيتحل لعضو حقيقي في handleHubModal، والحقل int:true
    //  بيتحقق منه رقمياً هنا في readModal (برسايل عربية واضحة).
    addxp: {
        title: '➕ إضافة XP',
        command: 'add-xp',
        fields: [
            { id: 'user',   label: 'العضو (منشن أو ID)',        style: 'short', required: true, max: 60, user: true },
            { id: 'amount', label: 'كمية XP (من 1 لـ 1000000)', style: 'short', required: true, max: 9, int: true, min: 1, max: 1000000 },
        ],
    },
    removexp: {
        title: '➖ خصم XP',
        command: 'remove-xp',
        fields: [
            { id: 'user',   label: 'العضو (منشن أو ID)',        style: 'short', required: true, max: 60, user: true },
            { id: 'amount', label: 'كمية XP (من 1 لـ 1000000)', style: 'short', required: true, max: 9, int: true, min: 1, max: 1000000 },
        ],
    },
    setlevel: {
        title: '🎯 تعيين مستوى',
        command: 'set-level',
        fields: [
            { id: 'user',  label: 'العضو (منشن أو ID)',   style: 'short', required: true, max: 60, user: true },
            { id: 'level', label: 'المستوى (من 1 لـ 100)', style: 'short', required: true, max: 3, int: true, min: 1, max: 100 },
        ],
    },
    resetlevel: {
        title: '🧹 تصفير مستوى',
        command: 'reset-level',
        fields: [
            { id: 'user', label: 'العضو (منشن أو ID)', style: 'short', required: true, max: 60, user: true },
        ],
    },
    simulate: {
        title: '🧪 محاكاة رسالة',
        command: 'simulate-xp',
        fields: [
            { id: 'user',    label: 'العضو (منشن أو ID)',            style: 'short',    required: true, max: 60, user: true },
            { id: 'content', label: 'نص الرسالة اللي هيتحسب منه XP', style: 'paragraph', required: true, max: 500 },
        ],
    },

    // 💰 مودالات الاقتصاد
    'eco-pay': {
        title: '💸 تحويل نقاط',
        command: 'eco-pay',
        fields: [
            { id: 'user',   label: 'العضو اللي هيستلم (منشن أو ID)', style: 'short', required: true, max: 60, user: true },
            { id: 'amount', label: 'المبلغ (10 أو أكثر)',            style: 'short', required: true, max: 9, int: true, min: 10, max: 1000000 },
        ],
    },
    'eco-buy': {
        title: '🛍️ شراء منتج',
        command: 'eco-buy',
        fields: [
            { id: 'item', label: 'رقم المنتج (شوفه من المتجر)', style: 'short', required: true, max: 9, int: true, min: 1, max: 1000000 },
        ],
    },
    'eco-coinflip': {
        title: '🪙 لعبة العملة',
        command: 'eco-coinflip',
        fields: [
            { id: 'amount', label: 'الرهان (من 10 لـ 5000)',   style: 'short', required: true, max: 4, int: true, min: 10, max: 5000 },
            { id: 'choice', label: 'اختيارك: heads أو tails', style: 'short', required: true, max: 10 },
        ],
    },
    'eco-shop-add': {
        title: '➕ إضافة منتج للمتجر',
        command: 'eco-shop-add',
        fields: [
            { id: 'name',        label: 'اسم المنتج',             style: 'short', required: true,  max: 60 },
            { id: 'price',       label: 'السعر (رقم أكبر من 0)',   style: 'short', required: true,  max: 8, int: true, min: 1, max: 10000000 },
            { id: 'role',        label: 'ID الرتبة (اختياري)',     style: 'short', required: false, max: 30 },
            { id: 'description', label: 'وصف قصير (اختياري)',      style: 'short', required: false, max: 100 },
        ],
    },
    'eco-shop-remove': {
        title: '🗑️ حذف منتج من المتجر',
        command: 'eco-shop-remove',
        fields: [
            { id: 'item', label: 'رقم المنتج', style: 'short', required: true, max: 9, int: true, min: 1, max: 1000000 },
        ],
    },
    'eco-give': {
        title: '🎁 منح / خصم نقاط',
        command: 'eco-give',
        fields: [
            { id: 'user',   label: 'العضو (منشن أو ID)',     style: 'short', required: true, max: 60, user: true },
            { id: 'amount', label: 'الكمية (السالب = خصم)',  style: 'short', required: true, max: 8, int: true, min: -1000000, max: 1000000 },
        ],
    },
});

function modalIdFor(name) {
    return `at:modal:${name}`;
}

export function parseModalId(customId) {
    if (typeof customId !== 'string') return null;
    const m = customId.match(/^at:modal:([a-z0-9_-]+)$/i);
    return m ? m[1] : null;
}

export function buildModal(name) {
    const spec = MODALS[name];
    if (!spec) return null;

    const modal = new ModalBuilder().setCustomId(modalIdFor(name)).setTitle(spec.title);
    for (const f of spec.fields) {
        const input = new TextInputBuilder()
            .setCustomId(f.id)
            .setLabel(f.label)
            .setStyle(f.style === 'paragraph' ? TextInputStyle.Paragraph : TextInputStyle.Short)
            .setRequired(!!f.required);
        if (f.max && !f.int) input.setMaxLength(f.max);   // int: max = مدى رقمي (يتحقق في readModal) — مش طول نصي
        modal.addComponents(new ActionRowBuilder().addComponents(input));
    }
    return modal;
}

// Extract command + options from a submitted modal.
//  - f.channel → القيمة بتتحل لقناة حقيقية في الـdispatcher (resolveChannel)
//  - f.user    → القيمة بتتحل لعضو حقيقي في الـdispatcher (resolveUser)
//  - f.int     → تحقق رقمي فوري (رقم صحيح + مدى min/max) بخطأ عربي واضح
export function readModal(name, fields) {
    const spec = MODALS[name];
    if (!spec) return null;

    const options = {};
    const resolveChannel = [];
    const resolveUser = [];

    for (const f of spec.fields) {
        let value = '';
        try { value = fields.getTextInputValue(f.id) ?? ''; } catch { value = ''; }
        value = String(value).trim();
        if (f.required && !value) throw new Error(`الحقل «${f.label}» مطلوب`);
        if (!value) continue;
        if (f.int) {
            const n = Number(value);
            if (!Number.isInteger(n)) {
                throw new Error(`الحقل «${f.label}» لازم يكون رقم صحيح.`);
            }
            if ((f.min != null && n < f.min) || (f.max != null && n > f.max)) {
                throw new Error(`الحقل «${f.label}» لازم يكون بين ${f.min} و ${f.max}.`);
            }
            options[f.id] = n;
            continue;
        }
        options[f.id] = value;
        if (f.channel) resolveChannel.push(f.id);
        if (f.user) resolveUser.push(f.id);
    }

    return { name: spec.command, options, resolveChannel, resolveUser };
}
