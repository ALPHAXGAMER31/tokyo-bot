// ═══════════════════════════════════════════════════════════════
//  💰  lib/economy.js — 𝐓𝐨𝐤𝐲𝐨 Coins (pure logic, no DB, no Discord)
//
//   كل حسابات الاقتصاد هنا: كسب النقاط من الرسائل، اليومية
//   والسلسلة، التحقق من الرهان/التحويل، ونتيجة لعبة العملة.
//   التخزين في lib/economy-db.js والواجهة في cogs/economy.js.
// ═══════════════════════════════════════════════════════════════

export const CURRENCY = '🪙';

// ── العطاء من الرسائل ──
export const MESSAGE_COIN_MIN_LEN = 4;        // أقل طول رسالة تكسب نقاط
export const MESSAGE_COIN_COOLDOWN_MS = 30_000; // مهلة بين كل رسالة ونقاطها

// ── اليومية ──
export const DAILY_BASE = 100;
export const DAILY_STREAK_STEP = 25;
export const DAILY_MAX_STREAK_BONUS = 150;    // أقصى بونص إضافي (بعد 6 أيام متواصلة)
export const DAILY_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const DAILY_STREAK_WINDOW_MS = 2 * DAILY_COOLDOWN_MS; // أقصى فترة قبل ما السلسلة تنقطع

// ── التحويلات والألعاب ──
export const TRANSFER_MIN = 10;
export const BET_MIN = 10;
export const BET_MAX = 5000;

export function formatCoins(n) {
    const v = Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : 0;
    return `${v.toLocaleString('en-US')} ${CURRENCY}`;
}

// كمية النقاط من رسالة عادية (1..3) — رسالة قصيرة أوي = 0
export function coinGainForMessage(content) {
    const len = String(content ?? '').trim().length;
    if (len < MESSAGE_COIN_MIN_LEN) return 0;
    if (len < 20) return 1;
    if (len < 60) return 2;
    return 3;
}

// حالة اليومية: هل يقدر يستلم؟ وكم؟ وإيه السلسلة الجديدة؟
//   - لسه في المهلة (أقل من 24 ساعة) → canClaim=false و nextAt
//   - استلم خلال آخر 48 ساعة → السلسلة تزيد 1
//   - غير كده → السلسلة تبدأ من 1
export function dailyStatus({ nowMs = Date.now(), lastDailyMs = null, streak = 0 } = {}) {
    const last = Number(lastDailyMs) || 0;
    const elapsed = nowMs - last;

    if (last && elapsed >= 0 && elapsed < DAILY_COOLDOWN_MS) {
        return {
            canClaim: false,
            streak: Math.max(1, Number(streak) || 1),
            amount: 0,
            nextAt: last + DAILY_COOLDOWN_MS,
        };
    }

    const continuing = last && elapsed < DAILY_STREAK_WINDOW_MS;
    const newStreak = continuing ? (Number(streak) || 0) + 1 : 1;
    const bonus = Math.min(DAILY_MAX_STREAK_BONUS, (newStreak - 1) * DAILY_STREAK_STEP);
    return {
        canClaim: true,
        streak: newStreak,
        amount: DAILY_BASE + bonus,
        nextAt: nowMs + DAILY_COOLDOWN_MS,
    };
}

// تحقق من الرهان (لعبة العملة)
export function validateBet(balance, bet, { min = BET_MIN, max = BET_MAX } = {}) {
    const b = Number(bet);
    const bal = Number(balance) || 0;
    if (!Number.isInteger(b) || b <= 0) return { ok: false, error: 'الرهان لازم يكون رقم صحيح موجب.' };
    if (b < min) return { ok: false, error: `أقل رهان هو ${min} ${CURRENCY}.` };
    if (b > max) return { ok: false, error: `أكبر رهان هو ${max.toLocaleString('en-US')} ${CURRENCY}.` };
    if (b > bal) return { ok: false, error: `رصيدك مش كفاية — معاك ${formatCoins(bal)}.` };
    return { ok: true };
}

// تحقق من التحويل
export function validateTransfer(fromBalance, amount, { min = TRANSFER_MIN } = {}) {
    const a = Number(amount);
    const bal = Number(fromBalance) || 0;
    if (!Number.isInteger(a) || a <= 0) return { ok: false, error: 'المبلغ لازم يكون رقم صحيح موجب.' };
    if (a < min) return { ok: false, error: `أقل مبلغ للتحويل هو ${min} ${CURRENCY}.` };
    if (a > bal) return { ok: false, error: `رصيدك مش كفاية — معاك ${formatCoins(bal)}.` };
    return { ok: true };
}

// تطبيع اختيار العملة: heads/tails (يقبل عربي: شعار/كتابة/صورة/رقم)
export function normalizeCoinSide(value) {
    const s = String(value ?? '').trim().toLowerCase();
    if (['heads', 'head', 'h', 'شعار', 'صورة', 'وجه'].includes(s)) return 'heads';
    if (['tails', 'tail', 't', 'كتابة', 'رقم', 'ظهر'].includes(s)) return 'tails';
    return null;
}

// نتيجة لعبة العملة: { ok, won } — payout = bet * 2 لو won
export function resolveCoinflip(choice, flipResult) {
    const mine = normalizeCoinSide(choice);
    const flip = normalizeCoinSide(flipResult);
    if (!mine) return { ok: false, error: 'الاختيار لازم يكون heads أو tails.' };
    if (!flip) return { ok: false, error: 'نتيجة العملة غير معروفة.' };
    return { ok: true, won: mine === flip, choice: mine, flip };
}

// اسم العملة بالعربي للنتيجة
export function coinSideLabel(side) {
    return side === 'heads' ? 'شعار (Heads)' : 'كتابة (Tails)';
}
