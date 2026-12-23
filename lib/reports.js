// ═══════════════════════════════════════════════════════════════
//  📊  lib/reports.js — مولدات التقارير النقية (المرحلة 6، بنود 91–95)
//
//   - normalizeSqlDate        : "YYYY-MM-DD HH:MM:SS" → unix ms
//   - buildWeeklySummary      : نص الملخص الأسبوعي للتذاكر
//   - diffPermissionOverwrites: فرق تغييرات الصلاحيات (لوج مخصص)
//   - classifyDelayedTickets  : تذاكر تأخر الرد عليها (SLA)
//      نقي بالكامل — من غير أي اعتماد على discord.js
// ═══════════════════════════════════════════════════════════════

import { toBits } from './perm-utils.js';

// ── تواريخ SQLite "YYYY-MM-DD HH:MM:SS" (UTC) → unix ms ──
export function normalizeSqlDate(sqlDate) {
    if (sqlDate === null || sqlDate === undefined) return null;
    const s = String(sqlDate).trim().replace(' ', 'T');
    if (!s) return null;
    const withTz = /[zZ]|[+-]\d{2}:\d{2}$/.test(s) ? s : `${s}Z`;
    const ms = Date.parse(withTz);
    return Number.isFinite(ms) ? ms : null;
}

// ── الملخص الأسبوعي للتذاكر (بند 91) ──
export function buildWeeklySummary({
    total = 0,
    open = 0,
    closed = 0,
    byCategory = [],
    avgMsgsPerTicket = 0,
} = {}) {
    const medals = ['🥇', '🥈', '🥉'];
    const lines = [];
    lines.push(`📥 **إجمالي التذاكر (آخر 7 أيام):** ${total}`);
    lines.push(`🟢 **مفتوحة:** ${open} • 🔒 **مقفولة:** ${closed}`);
    if (byCategory.length) {
        lines.push('');
        lines.push('**الأقسام الأكثر استخداماً:**');
        byCategory.slice(0, 5).forEach((c, i) => {
            lines.push(`${medals[i] ?? '▫️'} \`${c.category || 'بدون قسم'}\` — ${c.count} تذكرة`);
        });
    }
    lines.push('');
    lines.push(`💬 متوسط الرسائل في التذكرة: **${Number(avgMsgsPerTicket || 0).toFixed(1)}**`);
    return lines.join('\n');
}

// ── لوج تعديل الصلاحيات المخصص (بند 92) ──
const PERM_BIT_NAMES = {
    0: 'إنشاء دعوة',
    1: 'طرد الأعضاء',
    2: 'حظر الأعضاء',
    3: 'Administrator',
    4: 'إدارة القنوات',
    5: 'إدارة السيرفر',
    6: 'إضافة تفاعلات',
    8: 'رؤية القناة',
    10: 'إرسال الرسائل',
    11: 'TTS',
    12: 'إدارة الرسائل',
    13: 'دمج الروابط',
    14: 'إرفاق ملفات',
    15: 'قراءة التاريخ',
    16: 'منشن @everyone',
    17: 'إيموجي خارجي',
    22: 'دخول الصوت',
    23: 'التكلم',
    24: 'كتم',
    25: 'إسكات',
    26: 'نقل الأعضاء',
    27: 'VAD',
    31: 'إدارة الرتب',
    40: 'إدارة الويب هوك',
};

function bitList(bits, isAllow) {
    const src = toBits(bits);
    const out = [];
    const seen = new Set();
    for (const [bitStr, name] of Object.entries(PERM_BIT_NAMES)) {
        const bit = Number(bitStr);
        if (seen.has(bit)) continue;
        seen.add(bit);
        const flag = 1n << BigInt(bit);
        if ((src & flag) === flag) {
            out.push({ bit: name, value: isAllow ? 'سماح' : 'منع' });
        }
    }
    return out;
}

function defaultLabel(id, type) {
    const memberLike = type === 1 || type === 'member';
    return memberLike ? `<@${id}>` : `<@&${id}>`;
}

// current/previous: Map<overwriteId, { type, allow: bigint, deny: bigint }>
// بيرجع: [{ id, type, label, added: [{bit,value}], removed: [{bit,value}] }]
export function diffPermissionOverwrites(
    current,
    previous,
    { ignoreRoleId = null, labelFor = defaultLabel } = {},
) {
    const changes = [];
    const ids = new Set([...(current?.keys?.() ?? []), ...(previous?.keys?.() ?? [])]);
    for (const id of ids) {
        if (ignoreRoleId && String(id) === String(ignoreRoleId)) continue;
        const cur = current.get(id);
        const prev = previous.get(id);

        if (!prev && cur) {
            changes.push({
                id: String(id),
                type: cur.type,
                label: labelFor(String(id), cur.type),
                added: [...bitList(toBits(cur.allow), true), ...bitList(toBits(cur.deny), false)],
                removed: [],
            });
            continue;
        }
        if (!cur && prev) {
            changes.push({
                id: String(id),
                type: prev.type,
                label: labelFor(String(id), prev.type),
                added: [],
                removed: [...bitList(toBits(prev.allow), true), ...bitList(toBits(prev.deny), false)],
            });
            continue;
        }

        const added = [
            ...bitList(toBits(cur.allow) & ~toBits(prev.allow), true),
            ...bitList(toBits(cur.deny) & ~toBits(prev.deny), false),
        ];
        const removed = [
            ...bitList(toBits(prev.allow) & ~toBits(cur.allow), true),
            ...bitList(toBits(prev.deny) & ~toBits(cur.deny), false),
        ];
        if (added.length || removed.length) {
            changes.push({
                id: String(id),
                type: cur.type,
                label: labelFor(String(id), cur.type),
                added,
                removed,
            });
        }
    }
    return changes;
}

// ── تذاكر تأخر الرد عليها (بند 94) ──
// tickets: Array<{ channel_id, ... }> — lastActivityFor: Map<channelId, unixMs>
// بيرجع التذاكر اللي فاتت المهلة: [{ ...ticket, lastActivityMs, waitingMs }]
export function classifyDelayedTickets(tickets, lastActivityFor, nowMs, slaHours) {
    const minMs = Math.max(1, slaHours) * 3600 * 1000;
    const out = [];
    for (const t of tickets) {
        const tMs = lastActivityFor.get(String(t.channel_id));
        if (!Number.isFinite(tMs)) continue;
        const waitingMs = Math.max(0, nowMs - tMs);
        if (waitingMs >= minMs) {
            out.push({ ...t, lastActivityMs: tMs, waitingMs });
        }
    }
    return out;
}