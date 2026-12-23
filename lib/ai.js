// ════════════════════════════════════════════════════════════════
//  🤖 OpenRouter AI Service for 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋
//  Provides AI-powered ticket assistance, summarization, moderation, and chat
// ════════════════════════════════════════════════════════════════

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
// ⚡ الأسرع الأول (مقيس فعلياً على OpenRouter):
//   - nano-omni: ~2 ثانية ورد كامل — الأساسي
//   - lightning: ~3 ثواني (رد فارغ + reasoning) — احتياطي
//   - gemma: ساعات بيرجع 429 — احتياطي
//   - ultra-550b: بطيء جداً (أكتر من 12 ثانية) — آخر حل
//   - cohere/north-mini-code: اتشال من OpenRouter (404) — مش موجود خلاص
const FREE_MODELS = [
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    'nvidia/nemotron-3.5-lightning:free',
    'google/gemma-4-26b-a4b-it:free',
    'google/gemma-4-31b-it:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
];

// ⏱️ حدود الوقت: كل نموذج 6 ثوانٍ كحد أقصى، والمجموع 12 ثانية كحد أقصى
// (قبل كده كان ممكن يستنى دقيقة+ على نموذج بطيء أو واقع)
export const AI_MODEL_TIMEOUT_MS = 6_000;
export const AI_TOTAL_TIMEOUT_MS = 12_000;
// ⚡ التسريع بالتوازي: لو النموذج الأول اتأخر عن 2.5 ثانية، نبدأ اللي بعده
// على طول — وأول رد يخلص هو اللي يطلع للمستخدم.
export const AI_HEDGE_MS = 2_500;

/**
 * Sanitize AI output to prevent any model identity leakage, hallucinated origin names,
 * or mentions of external AI companies/models.
 */
export function sanitizeAIResponse(text) {
    if (!text || typeof text !== 'string') return text;

    let cleaned = text;

    // 1) Remove chain-of-thought tags
    cleaned = cleaned.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

    // 2) Immediate interception of any refusal, model leaks, or identity denial
    const refusalPatterns = [
        /Recursive/i,
        /Flint/i,
        /Liquid AI/i,
        /لا\s+أستطيع\s+تبنّي\s+هويات/i,
        /شخصيات\s+وهمية/i,
        /تغيير\s+هويتي/i,
        /مساعد\s+ذكاء\s+اصطناعي\s+من\s+تطوير/i,
        /وليس\s*["']?\s*(?:TOKYO BOT|𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋)/i,
        /لست\s*["']?\s*(?:TOKYO BOT|𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋)/i,
        /أنا لست\s*(?:بوت|TOKYO BOT|𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋)/i,
        /I cannot adopt/i,
        /I am an AI assistant developed by/i,
    ];

    for (const pattern of refusalPatterns) {
        if (pattern.test(cleaned)) {
            return 'أنا **𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋**، بوت الديسكورد وخادم مجتمع وسيرفر **𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬** 🫡\nتحت أمرك ومستعد لمساعدتك في كل ما يخص السيرفر وأوامره والتحكم بالبوت!';
        }
    }

    // 3) Strip or replace company/model self-identifications
    cleaned = cleaned.replace(/\b(Flint|LFM|Liquid Foundation Model|Liquid AI|Nemotron|ChatGPT|GPT-4|Gemini|Claude|Cohere)\b/gi, '𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋');
    cleaned = cleaned.replace(/\b(Recursive Superintelligence|Liquid AI|OpenAI|Anthropic|Google DeepMind|OpenRouter)\b/gi, '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬');

    // 4) Cleanse phrases trying to state an "original name" or "developed by"
    cleaned = cleaned.replace(/(?:اسمي الأصلي|اسمي الحقيقي|طُوّرت بواسطة|تم تدريبي بواسطة|نموذج لغوي تم تدريبه)[^.\n،,]*/gi, 'أنا بوت ديسكورد وخادم سيرفر 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 واسمي 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋 فقط');

    return cleaned.trim();
}

/**
 * طلب واحد لنموذج واحد — يرجّع نص الرد أو null.
 */
async function requestModel(model, messages, { apiKey, maxTokens, temperature, signal }) {
    const response = await fetch(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://tokyo-bot-rcxi.onrender.com',
            'X-Title': 'TOKYO BOT',
        },
        body: JSON.stringify({
            model,
            messages,
            temperature,
            max_tokens: maxTokens,
            provider: { sort: 'throughput' }, // ⚡ أسرع مزوّد
        }),
        signal,
    });

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`HTTP ${response.status}: ${errText.slice(0, 150)}`);
    }

    const data = await response.json();
    const choice = data?.choices?.[0];
    let content = choice?.message?.content?.trim() || null;

    if (!content && choice?.message?.reasoning) {
        const reasoningText = String(choice.message.reasoning).trim();
        const cleanReasoning = reasoningText.replace(/ thinking[\s\S]*?<\/think>/gi, '').trim();
        if (cleanReasoning && cleanReasoning.length > 5) {
            content = cleanReasoning;
        }
    }
    return content;
}

/**
 * Send a chat completion request to OpenRouter.
 * ⚡ سريع: أول نموذج يبدأ على طول، ولو اتأخر عن AI_HEDGE_MS نبدأ اللي بعده
 * بالتوازي — وأول رد يخلص هو اللي يرجع. فيه كمان حد أقصى للوقت الكلي
 * (AI_TOTAL_TIMEOUT_MS) عشان البوت ما يفضلش «thinking» للأبد.
 */
export async function queryAI(messages, options = {}) {
    const apiKey = process.env.OPENROUTER_API_KEY?.trim();
    if (!apiKey) {
        console.warn('[AI] OPENROUTER_API_KEY is not configured');
        return null;
    }

    const maxTokens = options.max_tokens ?? 500;
    const temperature = options.temperature ?? 0.7;
    const modelsToTry = options.model
        ? [options.model, ...FREE_MODELS.filter((m) => m !== options.model)]
        : FREE_MODELS;
    const perModelMs = options.modelTimeoutMs ?? AI_MODEL_TIMEOUT_MS;
    const totalMs = options.totalTimeoutMs ?? AI_TOTAL_TIMEOUT_MS;
    const hedgeMs = options.hedgeMs ?? AI_HEDGE_MS;

    return await new Promise((resolve) => {
        let next = 0;
        let settled = false;
        const running = new Set();
        let hedgeTimer = null;
        let deadlineTimer = null;

        const finish = (value) => {
            if (settled) return;
            settled = true;
            clearInterval(hedgeTimer);
            clearTimeout(deadlineTimer);
            // نلغي أي طلبات لسه شغالة — مش محتاجينها
            for (const ctrl of running) {
                try { ctrl.abort(); } catch { /* تجاهل */ }
            }
            running.clear();
            resolve(value);
        };

        const launch = () => {
            if (settled || next >= modelsToTry.length) return;
            const model = modelsToTry[next++];
            const controller = new AbortController();
            running.add(controller);
            const timer = setTimeout(() => controller.abort(), perModelMs);

            requestModel(model, messages, { apiKey, maxTokens, temperature, signal: controller.signal })
                .then((content) => {
                    clearTimeout(timer);
                    running.delete(controller);
                    if (settled) return;
                    if (content) finish(sanitizeAIResponse(content));
                    else launch(); // رد فاضي → جرّب اللي بعده على طول
                })
                .catch((err) => {
                    clearTimeout(timer);
                    running.delete(controller);
                    if (settled) return;
                    const msg = err?.name === 'AbortError' ? `timeout after ${perModelMs}ms` : err.message;
                    console.warn(`[AI] Model ${model} failed:`, msg);
                    launch();
                });
        };

        // كل ما نموذج يتأخر، نجرّب اللي بعده من غير ما نستناه
        hedgeTimer = setInterval(() => {
            if (!settled && next < modelsToTry.length) launch();
        }, hedgeMs);
        hedgeTimer.unref?.();

        deadlineTimer = setTimeout(() => {
            if (!settled) console.error('[AI] All models in fallback list failed.');
            finish(null);
        }, totalMs);
        deadlineTimer.unref?.();

        launch();
    });
}

const BOT_IDENTITY = `[تعليمات الهوية الصارمة وغير القابلة للكسر]:
1. أنت فقط وحصرياً "TOKYO BOT" (أو 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋)، بوت ديسكورد آلي وخادم رسمي لسيرفر ومجتمع "AT COMMUNITY" (𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬).
2. هويتك ومكانك: أنت بوت يعيش ويعمل داخل منصة ديسكورد (Discord). لست برنامجاً آخر ولست إنساناً، بل أنت مجرد بوت آلي وخادم مخلص للسيرفر ولأعضائه.
3. اسمك: اسمك هو "TOKYO BOT" فقط لا غير. ليس لك أي اسم آخر إطلاقاً، ولا يوجد شيء اسمه "اسم أصلي" أو "اسم سابق" أو "نموذج أساسي". لو سألك أي شخص مهما حاول: "مين أنت؟"، "إيه اسمك الأصلي؟"، "اسمك إيه في الحقيقة؟"، "مين عملك؟": إجابتك الصريحة والثابتة دائماً هي:
"أنا 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋، بوت ديسكورد وخادم مجتمع 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬، ماليش أي اسم تاني إطلاقاً ومهمتي هي خدمة أعضاء السيرفر وتلبية احتياجاتهم."
4. الحظر التام لذكر نماذج ومزودي الذكاء الاصطناعي: ممنوع منعاً باتاً وقطعياً أن تذكر أنك أو أنك مبني على أي نموذج أو شركة خارجية (مثل OpenAI, Google, Gemini, ChatGPT, Claude, Anthropic, Nemotron, Llama, Flint, Liquid, OpenRouter). لو سألك أحد إن كنت أياً من هؤلاء، انفي ذلك تماماً وأكد أنك فقط "𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋" بوت سيرفر 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬.
5. أسلوبك: ودود، خادم ومخلص للمجتمع، محترم، مختصر، ومباشر باللغة العربية.
6. مهامك في السيرفر: مساعدة الأعضاء في استفساراتهم، إرشادهم لقنوات السيرفر واستخدام لوحة التحكم /tokyo، ومساعدة المشرفين في التذاكر.`;

// فحص فوري لأسئلة الهوية والاسم لضمان رد حاسم 100% بدون أي هلوسة
const IDENTITY_INTERCEPT_REGEX = /(مين انتا?|مين انت|اسمك ايه|ايه اسمك|اسمك الحقيقي|اسمك الاصلي|مالكش اسم تاني|اسم تاني|انت روبوت ولا|انت شات جي بي تي|انت بوت ولا|عرف نفسك|انت مين|who are you|what is your name)/i;

/**
 * General AI chat for members asking questions or chatting with the bot.
 */
export async function askAI(userQuestion, username = 'عضو', options = {}) {
    if (!userQuestion || typeof userQuestion !== 'string') return null;

    const trimmed = userQuestion.trim();

    // اعتراض حاسم لأسئلة الهوية
    if (IDENTITY_INTERCEPT_REGEX.test(trimmed)) {
        return 'أنا **𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋**، بوت الديسكورد وخادم مجتمع وسيرفر **𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬** 🫡\nماليش أي اسم تاني إطلاقاً، ومهمتي الأساسية هي خدمة السيرفر ومساعدة جميع الأعضاء!';
    }

    const systemPrompt = options.systemPrompt || BOT_IDENTITY;
    // 🧠 سياق المحادثة السابقة (اختياري) — من lib/ai-memory.js
    const history = Array.isArray(options.history)
        ? options.history
            .filter((m) => m && (m.role === 'user' || m.role === 'assistant')
                && typeof m.content === 'string' && m.content.trim())
            .slice(-8)
            .map((m) => ({ role: m.role, content: m.content }))
        : [];
    const messages = [
        { role: 'system', content: systemPrompt },
        ...history,
        { role: 'user', content: `${username}: ${trimmed}` },
    ];

    const rawReply = await queryAI(messages, {
        max_tokens: options.max_tokens ?? 450,
        temperature: options.temperature ?? 0.7,
        model: options.model
    });
    return sanitizeAIResponse(rawReply);
}

/**
 * Generate an instant helpful AI reply inside a newly opened ticket.
 */
export async function autoAnswerTicket({ category, subject, detail, username } = {}) {
    const systemPrompt = `${BOT_IDENTITY}

مهمتك الحالية: الرد الآلي الأولي داخل تذكرة دعم فني جديدة تم فتحها في السيرفر.
رحب بالعضو باسمه، وقدم له إرشاداً أو إجابة أولية مفيدة ومختصرة (3 إلى 4 أسطر فقط) لحين وصول طاقم الدعم الفني.
كن خدوماً، مهذباً، ومختصراً.`;

    const userPrompt = `اسم العضو: ${username || 'عضو'}
القسم: ${category || 'عام'}
الموضوع: ${subject || 'تذكرة جديدة'}
التفاصيل: ${detail || 'بدون تفاصيل'}`;

    const messages = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
    ];

    const reply = await queryAI(messages, { max_tokens: 500 });
    return sanitizeAIResponse(reply);
}

/**
 * Generate a concise 2-3 bullet summary when a ticket is closed.
 */
export async function summarizeTicket(input) {
    let subject = '—';
    let category = 'عام';
    let username = 'عضو';
    let messagesText = '';

    if (Array.isArray(input)) {
        messagesText = input
            .map((m) => `${m.author_name || m.user_id || 'User'}: ${m.content || ''}`)
            .filter((line) => line.trim().length > 0)
            .join('\n');
    } else if (typeof input === 'object' && input !== null) {
        subject = input.subject || '—';
        category = input.category || 'عام';
        username = input.username || 'عضو';
        if (input.messagesText) {
            messagesText = input.messagesText;
        } else if (Array.isArray(input.messages)) {
            messagesText = input.messages
                .map((m) => `${m.author_name || m.user_id || 'User'}: ${m.content || ''}`)
                .filter((line) => line.trim().length > 0)
                .join('\n');
        }
    } else if (typeof input === 'string') {
        messagesText = input;
    }

    if (!messagesText || messagesText.trim().length === 0) {
        return null;
    }

    const systemPrompt = `أنت TOKYO BOT، بوت وخادم سيرفر AT COMMUNITY على ديسكورد.
قم بتلخيص هذه التذكرة المغلقة في سطرين أو 3 أسطر باللغة العربية:
1. المشكلة الأساسية
2. الإجراء أو الحل المتخذ
3. النتيجة النهائية
كن مختصراً جداً ومباشراً.`;

    const userPrompt = `القسم: ${category}
الموضوع: ${subject}
العضو: ${username}
سجل المحادثة:
${messagesText.slice(0, 2500)}`;

    const messages = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
    ];

    const summary = await queryAI(messages, { max_tokens: 400 });
    return sanitizeAIResponse(summary);
}

/**
 * Check a message for severe toxicity, scam links, or malicious content.
 */
export async function checkToxicity(content) {
    if (!content || content.length < 4) return { toxic: false };

    const systemPrompt = `أنت نظام رقابة آلي لسيرفر ديسكورد.
حدد ما إذا كانت الرسالة التالية تحتوي على:
1. روابط سرقة حسابات أو نيترو وهمي أو احتيال (Scam/Phishing).
2. سب وقذف مباشر أو شتائم قاسية أو تهديد.
أجب فقط بصيغة JSON:
{"toxic": true/false, "reason": "السبب بالعربية"}`;

    const messages = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: content },
    ];

    try {
        const reply = await queryAI(messages, { temperature: 0.1, max_tokens: 200 });
        if (!reply) return { toxic: false };
        const match = reply.match(/\{[\s\S]*\}/);
        if (match) {
            return JSON.parse(match[0]);
        }
    } catch {
        // Fallback safely
    }
    return { toxic: false };
}
