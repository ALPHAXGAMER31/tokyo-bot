// ════════════════════════════════════════════════
//  🔒  Verification System — منطق نقي
//     - generateCaptcha: ينشئ سؤال حسابي بسيط
//     - isCaptchaAnswerCorrect: يفحص إجابة CAPTCHA
//     - meetsAccountAgeRequirement: يفحص عمر الحساب
//     - validateVerificationRequest: مدقق شامل
//     بدون أي اعتماد على discord.js
// ════════════════════════════════════════════════

const ARABIC_NUMBERS = ['٠','١','٢','٣','٤','٥','٦','٧','٨','٩'];

function toArabicDigits(str) {
    const s = String(str ?? '');
    let out = '';
    for (const ch of s) {
        const code = ch.charCodeAt(0) - 0x0660;
        if (code >= 0 && code <= 9) {
            out += String(code);
        } else {
            out += ch;
        }
    }
    return out;
}

function normalizeNumericAnswer(value) {
    if (value === null || value === undefined) return null;
    const raw = String(value).trim();
    if (!raw) return null;
    // Convert Arabic digits, strip leading zeros
    const normalized = toArabicDigits(raw).replace(/^0+/, '') || '0';
    // Must be all digits
    if (!/^\d+$/.test(normalized)) return null;
    return normalized;
}

// ── CAPTCHA Generation ──
function pickInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function generateCaptcha(options = {}) {
    const maxOperand = Math.max(1, Math.min(100, options.maxOperand ?? 20));
    const allowSubtraction = options.allowSubtraction !== false;
    const allowMultiplication = options.allowMultiplication === true;

    const a = pickInt(1, maxOperand);
    const b = pickInt(1, maxOperand);

    const ops = ['+'];
    if (allowSubtraction) ops.push('-');
    if (allowMultiplication) ops.push('×');
    const op = ops[pickInt(0, ops.length - 1)];

    let answer, question;
    if (op === '+') {
        answer = a + b;
        question = `${a} + ${b} = ?`;
    } else if (op === '-') {
        // تأكد إن الناتج مش سالب
        const [big, small] = a >= b ? [a, b] : [b, a];
        answer = big - small;
        question = `${big} - ${small} = ?`;
    } else { // ×
        // اضرب بأرقام صغيرة عشان السؤال يبقى سهل
        const x = pickInt(2, Math.min(9, maxOperand));
        const y = pickInt(2, Math.min(9, maxOperand));
        answer = x * y;
        question = `${x} × ${y} = ?`;
    }

    return { question, answer: String(answer), type: 'math' };
}

// ── CAPTCHA Verification ──
export function isCaptchaAnswerCorrect(userAnswer, captcha) {
    if (!captcha || captcha.answer === undefined || captcha.answer === null) return false;
    const expected = normalizeNumericAnswer(captcha.answer);
    const got = normalizeNumericAnswer(userAnswer);
    if (expected === null || got === null) return false;
    return expected === got;
}

// ── Account Age Check ──
export function meetsAccountAgeRequirement(createdAt, ageLimitDays) {
    if (!ageLimitDays || ageLimitDays <= 0) return { ok: true, ageDays: null };
    if (!createdAt) return { ok: false, reason: 'unknown_created_at', ageDays: null };
    const createdMs = createdAt instanceof Date ? createdAt.getTime() : Number(new Date(createdAt));
    if (!Number.isFinite(createdMs)) return { ok: false, reason: 'invalid_date', ageDays: null };
    const nowMs = Date.now();
    const ageDays = Math.floor((nowMs - createdMs) / (1000 * 60 * 60 * 24));
    return { ok: ageDays >= ageLimitDays, ageDays, requiredDays: ageLimitDays };
}

// ── Resolve which verification mode to use ──
// "button"   → click grants role directly (no question)
// "captcha"  → click opens modal with a math question
// returns "button" if captcha disabled or config is missing fields
export function resolveVerificationMode(config) {
    if (!config) return 'button';
    const captcha = Number(config.captcha_enabled ?? 0);
    if (captcha === 1) return 'captcha';
    return 'button';
}

// ── Validation reasons (Arabic) ──
const REJECTION_REASONS_AR = {
    account_too_young: (ctx) =>
        `❌ حسابك جديد جدًا (عمره ${ctx.ageDays} يوم${ctx.ageDays === 1 ? '' : 's'}، الحد الأدنى ${ctx.requiredDays} يوم). حاول مرة أخرى لاحقًا.`,
    already_verified:    () => '✅ أنت محقق بالفعل.',
    captcha_failed:      () => '❌ إجابة CAPTCHA غير صحيحة. حاول مرة أخرى.',
    captcha_expired:     () => '⏱️ انتهت صلاحية CAPTCHA. اضغط زر التحقق مرة أخرى.',
    no_role_configured:  () => '⚠️ لم يتم ضبط رتبة التحقق بعد. تواصل مع الإدارة.',
    bot_account:         () => '🤖 لا يمكن التحقق لحساب بوت.',
    system_message:      () => '⚠️ هذه الرسالة من النظام.',
};

export function rejectionReason(code, ctx = {}) {
    const fn = REJECTION_REASONS_AR[code];
    return fn ? fn(ctx) : `❌ تم رفض التحقق (${code}).`;
}
