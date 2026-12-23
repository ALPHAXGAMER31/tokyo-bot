// ════════════════════════════════════════════════
//  🏆  Leveling System — منطق نقي قابل للاختبار
//     بدون أي اعتماد على discord.js
// ════════════════════════════════════════════════

// ── Arabic-Indic numerals ──
export const ARABIC_NUMBERS = ['٠','١','٢','٣','٤','٥','٦','٧','٨','٩'];

export function formatOrdinal(value) {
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

// ── XP constants ──
const MIN_MSG_LENGTH = 5;
const XP_BASE = 15;
const XP_PER_CHAR = 0.05;
const XP_MAX_TEXT = 35;
const XP_ATTACH_BONUS = 10;
const VOICE_XP_PER_MIN = 5;
const VOICE_XP_STREAM_BONUS = 3;

// ── XP from a message ──
export function xpForMessage(content, hasAttachment = false) {
    if (typeof content !== 'string') return 0;
    const trimmed = content.trim();
    if (trimmed.length < MIN_MSG_LENGTH) return 0;
    if (trimmed.startsWith('/')) return 0; // skip commands

    let xp = XP_BASE + Math.min(trimmed.length * XP_PER_CHAR, XP_MAX_TEXT - XP_BASE);
    if (hasAttachment) xp += XP_ATTACH_BONUS;
    return Math.round(xp);
}

// ── XP from a voice minute ──
export function xpForVoiceMinute(isStreaming = false) {
    return VOICE_XP_PER_MIN + (isStreaming ? VOICE_XP_STREAM_BONUS : 0);
}

// ── XP curve ──
// Linear (100 xp/level) up to level 5, then quadratic: lvl^2 * 100
export function xpForLevel(level) {
    if (!Number.isFinite(level) || level <= 0) return 0;
    const L = Math.floor(level);
    if (L <= 5) return L * 100;
    return 5 * 100 + Math.pow(L - 5, 2) * 100;
}

// ── Inverse of xpForLevel: given xp, find the level reached ──
export function levelFromXp(xp) {
    if (!Number.isFinite(xp) || xp <= 0) return 0;
    let level = 0;
    while (xpForLevel(level + 1) <= xp) level++;
    return level;
}

// ── Progress inside current level (0..1) ──
export function progressInLevel(xp) {
    if (!Number.isFinite(xp) || xp <= 0) return 0;
    const lvl = levelFromXp(xp);
    const base = xpForLevel(lvl);
    const next = xpForLevel(lvl + 1);
    if (next <= base) return 1;
    return Math.max(0, Math.min(1, (xp - base) / (next - base)));
}

// ── Apply XP gain safely (clamp to 0) ──
export function applyXpGain(currentXp, gain) {
    const next = (currentXp ?? 0) + (gain ?? 0);
    return Math.max(0, Math.floor(next));
}

// ── Should this message count toward XP? ──
export function shouldCountMessage(message) {
    if (!message) return false;
    if (message.author?.bot) return false;
    if (message.system) return false;
    const content = String(message.content ?? '');
    if (content.startsWith('/')) return false;
    return true;
}
