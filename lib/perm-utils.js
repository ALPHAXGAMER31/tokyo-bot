// ════════════════════════════════════════════════
//  🔐 Permission bitfield helpers
//
//  في discord.js v14، قيم الصلاحيات (allow / deny / permissions) بتيجي كـ
//  كائن PermissionsBitField فيه خاصية `.bitfield` (bigint) — مش bigint/string
//  مباشر. لو استخدمنا BigInt(الكائن) بناخد الخطأ:
//      Cannot convert [object Object] to a BigInt
//  والدوال دي بتتعامل مع كل الأشكال بأمان (bigint / number / string / كائن).
// ════════════════════════════════════════════════

export function toBits(v) {
    if (v === null || v === undefined) return 0n;
    if (typeof v === 'bigint') return v;
    if (typeof v === 'number') return BigInt(Math.trunc(v));
    if (typeof v === 'string') return /^\d+$/.test(v) ? BigInt(v) : 0n;
    if (typeof v === 'object' && 'bitfield' in v) {
        try { return BigInt(v.bitfield); } catch { return 0n; }
    }
    return 0n;
}

export function bitsToString(v) {
    return toBits(v).toString();
}
