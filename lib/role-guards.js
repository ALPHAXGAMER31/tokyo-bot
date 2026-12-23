// ════════════════════════════════════════════════
//  🛡️  Role Guards — حماية ربط الرتب في أنظمة
//     البوت التلقائية (leveling, verification, etc.)
//
//     يمنع ربط رتبة:
//     1. تمتلك صلاحية Administrator أو ManageGuild
//        أو ManageRoles أو BanMembers أو KickMembers.
//     2. أعلى من البوت في الـhierarchy (لا يمكن للبوت
//        إدارتها، فربطها تلقائيًا يكاد يكون مؤكدًا
//        بالفشل أو يتسبب في خطأ API).
//
//     رسائل الخطأ بالعربية فقط.
// ════════════════════════════════════════════════

const DANGEROUS_PERMISSIONS = [
    'Administrator',
    'ManageGuild',
    'ManageRoles',
    'BanMembers',
    'KickMembers',
    'ManageWebhooks',
    'ManageChannels',
];

function permissionLabel(perm) {
    const labels = {
        Administrator: 'Administrator (إدارة كاملة)',
        ManageGuild:   'Manage Server (إدارة السيرفر)',
        ManageRoles:   'Manage Roles (إدارة الرتب)',
        BanMembers:    'Ban Members (حظر الأعضاء)',
        KickMembers:   'Kick Members (طرد الأعضاء)',
        ManageWebhooks: 'Manage Webhooks (إدارة الـWebhooks)',
        ManageChannels: 'Manage Channels (إدارة القنوات)',
    };
    return labels[perm] ?? perm;
}

function hasPermission(role, perm) {
    const perms = role?.permissions;
    if (!perms) return false;
    if (typeof perms.has === 'function') {
        try { return perms.has(perm); } catch { return false; }
    }
    if (typeof perms === 'object' && perms !== null) {
        if (perm in perms) return !!perms[perm];
    }
    return false;
}

// ── هل الرتبة "خطيرة"؟ ──
export function isDangerousRole(role) {
    if (!role) return false;
    return DANGEROUS_PERMISSIONS.some(p => hasPermission(role, p));
}

function rolePosition(role) {
    const pos = role?.position;
    return Number.isFinite(pos) ? pos : 0;
}

// ── فحص شامل قبل ربط الرتبة تلقائيًا ──
// returns { ok: boolean, reason: string }
export function validateRoleForAutoAssignment(role, context) {
    const ctx = context ?? {};
    const botPosition = Number.isFinite(ctx.highestBotRolePosition)
        ? ctx.highestBotRolePosition
        : ctx.botHighestPosition ?? null;

    // 1. فحص الصلاحيات الخطيرة
    const dangerousPerms = DANGEROUS_PERMISSIONS.filter(p => hasPermission(role, p));
    if (dangerousPerms.length > 0) {
        const list = dangerousPerms.map(permissionLabel).join('، ');
        return {
            ok: false,
            reason: `❌ لا يمكن ربط هذه الرتبة بنظام المستويات لأنها تمتلك صلاحيات إدارية حساسة: ${list}.`,
        };
    }

    // 2. فحص الـhierarchy
    if (botPosition !== null && rolePosition(role) > botPosition) {
        return {
            ok: false,
            reason: `❌ لا يمكن ربط هذه الرتبة لأنها أعلى من أعلى رتبة للبوت في ترتيب السيرفر (رتبة البوت: ${botPosition}، الرتبة: ${rolePosition(role)}).`,
        };
    }

    return { ok: true, reason: '' };
}

// ════════════════════════════════════════════════
//  👑  Owner/Unlimited Level handling
//     بعض الرتب (مثل Owner) يجب أن تُعرض كـ MAX
//     بدلًا من المستوى الفعلي، ولا تخضع لخصم XP.
// ════════════════════════════════════════════════

const ARABIC_NUMBERS = ['٠','١','٢','٣','٤','٥','٦','٧','٨','٩'];

function formatOrdinal(value) {
    const str = String(value ?? '');
    let result = '';
    for (const ch of str) {
        const digit = ch.charCodeAt(0) - 48;
        if (digit >= 0 && digit <= 9) {
            result += ARABIC_NUMBERS[digit];
        } else {
            result += ch;
        }
    }
    return result;
}

function memberHasRole(member, roleId) {
    if (!member) return false;
    // Discord.js GuildMember: roles.cache is a Collection
    if (member.roles && typeof member.roles.cache?.has === 'function') {
        return member.roles.cache.has(roleId);
    }
    // Plain array of role objects
    if (Array.isArray(member.roles)) {
        return member.roles.some(r => (typeof r === 'string' ? r : r?.id) === roleId);
    }
    // Plain array of role ids
    if (Array.isArray(member.roleIds)) {
        return member.roleIds.includes(roleId);
    }
    return false;
}

export function isUnlimitedLevelUser(member, unlimitedRoleIds = [], unlimitedUserIds = []) {
    if (!member) return false;
    // Role-based check
    if (Array.isArray(unlimitedRoleIds) && unlimitedRoleIds.length > 0
        && unlimitedRoleIds.some(id => memberHasRole(member, id))) {
        return true;
    }
    // User-based check (owners by user ID)
    if (Array.isArray(unlimitedUserIds) && unlimitedUserIds.length > 0) {
        const memberUserId = String(
            member?.user?.id ?? member?.id ?? member?.userId ?? ''
        );
        if (memberUserId && unlimitedUserIds.includes(memberUserId)) {
            return true;
        }
    }
    return false;
}

// ── بناء عرض بيانات /rank ──
// returns { level, xp, total_xp, rank, unlimited, realLevel?, realXp? }
//   • unlimited (أونر/رتبة غير محدودة): العرض '∞' للمستوى والـXP
//     (fix/owner-infinite Task B — المالك عايز يشوف ∞)، والقيم
//     الحقيقية بترجع في realLevel/realXp للاستخدام الداخلي
//     (الـXP الحقيقي بيفضل متخزن في الـDB زي ما هو).
//   • غير كده: أرقام حقيقية عادية.
export function buildRankDisplay(member, userRecord, unlimitedRoleIds, rankPosition = null, unlimitedUserIds = []) {
    const unlimited = isUnlimitedLevelUser(member, unlimitedRoleIds, unlimitedUserIds);
    const totalXp = Number(userRecord?.total_xp ?? userRecord?.xp ?? 0);
    const ordinal = rankPosition === null || rankPosition === undefined ? null : Number(rankPosition);

    if (unlimited) {
        return {
            level: '∞',
            xp: '∞',
            total_xp: '∞',
            rank: ordinal === null ? '—' : `#${formatOrdinal(ordinal)}`,
            unlimited: true,
            realLevel: Number(userRecord?.level ?? 0),
            realXp: totalXp,
        };
    }

    return {
        level: Number(userRecord?.level ?? 0),
        xp: totalXp,
        total_xp: totalXp,
        rank: ordinal === null ? '—' : `#${formatOrdinal(ordinal)}`,
        unlimited: false,
    };
}
