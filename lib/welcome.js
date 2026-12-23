// ════════════════════════════════════════════════
//  👋  Welcome System — منطق نقي
//     - ARABIC_DIGITS: الأرقام العربية
//     - arabicOrdinal: تحويل رقم لأرقام عربية
//     - interpolateTemplate: إحلال المتغيرات
//     بدون أي اعتماد على discord.js
// ════════════════════════════════════════════════

export const ARABIC_DIGITS = ['٠','١','٢','٣','٤','٥','٦','٧','٨','٩'];

// ── تحويل رقم لأرقام عربية (٠-٩) ──
export function arabicOrdinal(value) {
    if (value === null || value === undefined) return '';
    const str = String(value);
    if (str === '') return '';
    if (!/^\d+$/.test(str)) return '';
    let out = '';
    for (const ch of str) {
        const digit = ch.charCodeAt(0) - 48;
        if (digit >= 0 && digit <= 9) {
            out += ARABIC_DIGITS[digit];
        } else {
            out += ch;
        }
    }
    return out;
}

// ── المتغيرات المدعومة في رسائل الترحيب ──
const SUPPORTED_VARIABLES = new Set([
    'user', 'username', 'tag',
    'server', 'memberCount', 'memberCountOrdinal',
    'useravatar', 'serveravatar',
]);

// ── Legacy tag map: ?user → {user}, etc. ──
//
// يدعم النظام القديم ?user مع النظام الجديد {user}.
const LEGACY_TAG_MAP = {
    'user':         'user',
    'mention':      'user',
    'tag':          'tag',
    'server':       'server',
    'rank':         'memberCount',
    'useravatar':   'useravatar',
    'serveravatar': 'serveravatar',
};

// ── Convert legacy ?tag syntax to {variable} ──
export function preprocessLegacyTags(text) {
    if (text === null || text === undefined) return '';
    if (typeof text !== 'string') return '';
    return text.replace(/\?(\w+)/g, (match, name) => {
        const mapped = LEGACY_TAG_MAP[name];
        return mapped ? `{${mapped}}` : match;
    });
}

// ── إحلال المتغيرات في قالب نصي ──
// ctx: { userMention, username, server, memberCount }
export function interpolateTemplate(template, ctx) {
    if (template === null || template === undefined) return '';
    if (typeof template !== 'string') return '';

    const safeCtx = ctx ?? {};

    return template.replace(/\{(\w+)\}/g, (match, name) => {
        if (!SUPPORTED_VARIABLES.has(name)) return match; // unknown → keep original
        switch (name) {
            case 'user':              return String(safeCtx.userMention ?? match);
            case 'username':          return String(safeCtx.username ?? match);
            case 'tag':               return String(safeCtx.tag ?? match);
            case 'server':            return String(safeCtx.server ?? match);
            case 'memberCount':       return String(safeCtx.memberCount ?? match);
            case 'memberCountOrdinal': return arabicOrdinal(safeCtx.memberCount) || match;
            case 'useravatar':        return String(safeCtx.useravatar ?? match);
            case 'serveravatar':      return String(safeCtx.serveravatar ?? match);
            default:                  return match;
        }
    });
}
