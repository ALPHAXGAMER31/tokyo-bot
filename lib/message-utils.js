// ═══════════════════════════════════════════════════════════════
//  ✉️  lib/message-utils.js — أدوات التعامل مع كائنات الرسائل
// ═══════════════════════════════════════════════════════════════

// ── نسخة وهمية من الرسالة بنص جديد مع الحفاظ على الـprototype ──
// الـspread ({ ...message }) بيقطع الـgetters/methods بتوع discord.js
// (guild, member, channel, reply, mentions...) — Object.create
// بيبني كائن جديد الـprototype بتاعه هو نفس الرسالة الأصلية، فكل
// الخاصيات والدوال بتشتغل، وبنستبدل content بقيمة جديدة
export function cloneWithContent(message, content) {
    return Object.create(message, {
        content: { value: content, writable: true, enumerable: true, configurable: true },
    });
}

// ── تلميحة الـHub للأوامر المكتوبة (ux/hub-redesign Task D) ──
//
// الأوامر القديمة (rank/stats/help/…/punisher/…) مش متسجلة في
// ديسكورد أكتر، وبتتنفّذ بس من أزرار `/tokyo`. لما حد يكتب أمر قديم
// كرسالة تبدأ بـ`/` أو mention، بنرد عليه تلميحة قصيرة توصله
// للـHub بدل رسايل «Unknown command» الجافة.
//
// الأنماط الـadmin-type (لوحة الإدارة وأدواتها) بتُذكر معاها `/tokyo-admin`.

const ADMIN_HINT_NAMES = new Set([
    // أوامر إدارة/ميمار كان وُجدت سابقاً أو شائعة ككتابة لسه
    'tokyo-admin',
    'punisher', 'lockdown', 'lockdown-on', 'lockdown-off',
    'security-config', 'ticket-config', 'verify-config', 'welcome-config',
    'suggest-config', 'level-config', 'set-logs', 'setlogs',
    'commandchannel', 'setcommandchannel',
    'maintenance', 'broadcast', 'reload', 'restart', 'backup-db',
    'owner-log', 'bot-status', 'permissions-audit', 'export', 'import',
    'roles',
]);

const ADMIN_PERM_BIT = 8n; // PermissionFlagsBits.Administrator

// يقدر الاسم ده admin-type؟ نحاول نستنتج من الـcommand نفسه لو متاح
// (default_member_permissions = Administrator)، ونقع على القائمة اليدوية.
export function isAdminTypeCommand(commandName, slash = null) {
    if (commandName === 'tokyo-admin') return true;
    const rawPerms = slash?.data?.default_member_permissions;
    if (rawPerms !== undefined && rawPerms !== null && rawPerms !== '0' && rawPerms !== 0) {
        try {
            return (BigInt(rawPerms) & ADMIN_PERM_BIT) === ADMIN_PERM_BIT;
        } catch { /* قيمة غير معروفة — نكمل للفحص بالقائمة */ }
    }
    return ADMIN_HINT_NAMES.has(commandName);
}

export function hubCommandHint(commandName, slash = null) {
    const hint = '🧭 استخدم `/tokyo` — كل الأوامر تحت في أزرار 🧭';
    return isAdminTypeCommand(commandName, slash)
        ? `${hint} · للإدارة: \`/tokyo-admin\``
        : hint;
}
