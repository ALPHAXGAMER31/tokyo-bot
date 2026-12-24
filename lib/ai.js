// ════════════════════════════════════════════════════════════════
//  🤖 OpenRouter AI Service for 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋
//  Includes 429 rate-limit circuit breaker to prevent Render log floods
// ════════════════════════════════════════════════════════════════

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const FREE_MODELS = [
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    'nvidia/nemotron-3.5-lightning:free',
    'google/gemma-4-26b-a4b-it:free',
    'google/gemma-4-31b-it:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
];

export const AI_MODEL_TIMEOUT_MS = 6_000;
export const AI_TOTAL_TIMEOUT_MS = 12_000;
export const AI_HEDGE_MS = 2_500;

let rateLimitedUntil = 0;
const RATE_LIMIT_COOLDOWN_MS = 15 * 60 * 1000;

export function sanitizeAIResponse(text) {
    if (!text || typeof text !== 'string') return text;
    let cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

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

    cleaned = cleaned.replace(/\b(Flint|LFM|Liquid Foundation Model|Liquid AI|Nemotron|ChatGPT|GPT-4|Gemini|Claude|Cohere)\b/gi, '𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋');
    cleaned = cleaned.replace(/\b(Recursive Superintelligence|Liquid AI|OpenAI|Anthropic|Google DeepMind|OpenRouter)\b/gi, '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬');
    cleaned = cleaned.replace(/(?:اسمي الأصلي|اسمي الحقيقي|طُوّرت بواسطة|تم تدريبي بواسطة|نموذج لغوي تم تدريبه)[^.\n،,]*/gi, 'أنا بوت ديسكورد وخادم سيرفر 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 واسمي 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋 فقط');

    return cleaned.trim();
}

async function requestModel(model, messages, { apiKey, maxTokens, temperature, signal }) {
    const response = await fetch(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://tokyo-bot-1bfo.onrender.com',
            'X-Title': 'TOKYO BOT',
        },
        body: JSON.stringify({
            model,
            messages,
            temperature,
            max_tokens: maxTokens,
            provider: { sort: 'throughput' },
        }),
        signal,
    });

    if (!response.ok) {
        const errText = await response.text();
        const err = new Error(`HTTP ${response.status}: ${errText.slice(0, 150)}`);
        err.status = response.status;
        throw err;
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

export async function queryAI(messages, options = {}) {
    const apiKey = process.env.OPENROUTER_API_KEY?.trim();
    if (!apiKey) {
        console.warn('[AI] OPENROUTER_API_KEY is not configured');
        return null;
    }

    if (Date.now() < rateLimitedUntil) {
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
        let saw429 = false;
        const running = new Set();
        let hedgeTimer = null;
        let deadlineTimer = null;

        const finish = (value) => {
            if (settled) return;
            settled = true;
            clearInterval(hedgeTimer);
            clearTimeout(deadlineTimer);
            for (const ctrl of running) {
                try { ctrl.abort(); } catch { /* ignore */ }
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
                    else launch();
                })
                .catch((err) => {
                    clearTimeout(timer);
                    running.delete(controller);
                    if (settled) return;
                    if (err?.status === 429 || String(err?.message || '').includes('HTTP 429')) {
                        saw429 = true;
                    } else {
                        const msg = err?.name === 'AbortError' ? `timeout after ${perModelMs}ms` : err.message;
                        console.warn(`[AI] Model ${model} failed:`, msg);
                    }
                    if (next >= modelsToTry.length && running.size === 0) {
                        if (saw429) {
                            rateLimitedUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
                            console.warn('[AI] OpenRouter free quota exhausted (429); backing off for 15 minutes.');
                        }
                        finish(null);
                    } else {
                        launch();
                    }
                });
        };

        hedgeTimer = setInterval(() => {
            if (!settled && next < modelsToTry.length) launch();
        }, hedgeMs);
        hedgeTimer.unref?.();

        deadlineTimer = setTimeout(() => {
            if (!settled) {
                if (saw429) {
                    rateLimitedUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
                    console.warn('[AI] OpenRouter free quota exhausted (429); backing off for 15 minutes.');
                } else {
                    console.error('[AI] All models in fallback list failed.');
                }
            }
            finish(null);
        }, totalMs);
        deadlineTimer.unref?.();

        launch();
    });
}

const BOT_IDENTITY = `[تعليمات الهوية الصارمة وغير القابلة للكسر]:
1. أنت فقط وحصرياً "TOKYO BOT" (أو 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋)، بوت ديسكورد آلي وخادم رسمي لسيرفر ومجتمع "𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬".
2. هويتك ومكانك: أنت بوت يعيش ويعمل داخل منصة ديسكورد (Discord). لست برنامجاً آخر ولست إنساناً، بل أنت مجرد بوت آلي وخادم مخلص للسيرفر ولأعضائه.
3. اسمك: اسمك هو "TOKYO BOT" فقط لا غير.
4. الحظر التام لذكر نماذج ومزودي الذكاء الاصطناعي: ممنوع منعاً باتاً وقطعياً أن تذكر أنك مبني على أي نموذج أو شركة خارجية.
5. أسلوبك: ودود، خادم ومخلص للمجتمع، محترم، مختصر، ومباشر باللغة العربية.
6. مهامك في السيرفر: مساعدة الأعضاء في استفساراتهم، إرشادهم لقنوات السيرفر واستخدام لوحة التحكم /tokyo و /store، ومساعدة المشرفين في التذاكر.`;

const IDENTITY_INTERCEPT_REGEX = /(مين انتا?|مين انت|اسمك ايه|ايه اسمك|اسمك الحقيقي|اسمك الاصلي|مالكش اسم تاني|اسم تاني|انت روبوت ولا|انت شات جي بي تي|انت بوت ولا|عرف نفسك|انت مين|who are you|what is your name)/i;

export async function askAI(userQuestion, username = 'عضو', options = {}) {
    if (!userQuestion || typeof userQuestion !== 'string') return null;
    const trimmed = userQuestion.trim();
    if (IDENTITY_INTERCEPT_REGEX.test(trimmed)) {
        return 'أنا **𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋**، بوت الديسكورد وخادم مجتمع وسيرفر **𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬** 🫡\nماليش أي اسم تاني إطلاقاً، ومهمتي الأساسية هي خدمة السيرفر ومساعدة جميع الأعضاء!';
    }
    const systemPrompt = options.systemPrompt || BOT_IDENTITY;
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
        model: options.model,
    });
    return sanitizeAIResponse(rawReply);
}

export async function autoAnswerTicket({ category, subject, detail, username } = {}) {
    const systemPrompt = `${BOT_IDENTITY}

مهمتك الحالية: الرد الآلي الأولي داخل تذكرة دعم فني جديدة تم فتحها في السيرفر.
رحب بالعضو باسمه، وقدم له إرشاداً أو إجابة أولية مفيدة ومختصرة (3 إلى 4 أسطر فقط) لحين وصول طاقم الدعم الفني.
كن خدوماً، مهذباً، ومختصراً.`;
    const userPrompt = `اسم العضو: ${username || 'عضو'}
القسم: ${category || 'عام'}
الموضوع: ${subject || 'تذكرة جديدة'}
التفاصيل: ${detail || 'بدون تفاصيل'}`;
    const reply = await queryAI([
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
    ], { max_tokens: 500 });
    return sanitizeAIResponse(reply);
}

export async function summarizeTicket(input) {
    let subject = '—';
    let category = 'عام';
    let username = 'عضو';
    let messagesText = '';

    if (Array.isArray(input)) {
        messagesText = input.map((m) => `${m.author_name || m.user_id || 'User'}: ${m.content || ''}`).filter((l) => l.trim()).join('\n');
    } else if (typeof input === 'object' && input !== null) {
        subject = input.subject || '—';
        category = input.category || 'عام';
        username = input.username || 'عضو';
        if (input.messagesText) messagesText = input.messagesText;
        else if (Array.isArray(input.messages)) {
            messagesText = input.messages.map((m) => `${m.author_name || m.user_id || 'User'}: ${m.content || ''}`).filter((l) => l.trim()).join('\n');
        }
    } else if (typeof input === 'string') {
        messagesText = input;
    }
    if (!messagesText || !messagesText.trim()) return null;

    const systemPrompt = `أنت TOKYO BOT، بوت وخادم سيرفر 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 على ديسكورد.
قم بتلخيص هذه التذكرة المغلقة في سطرين أو 3 أسطر باللغة العربية:
1. المشكلة الأساسية
2. الإجراء أو الحل المتخذ
3. النتيجة النهائية
كن مختصراً جداً ومباشراً.`;
    const userPrompt = `القسم: ${category}\nالموضوع: ${subject}\nالعضو: ${username}\nسجل المحادثة:\n${messagesText.slice(0, 2500)}`;
    const summary = await queryAI([
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
    ], { max_tokens: 400 });
    return sanitizeAIResponse(summary);
}

export async function checkToxicity(content) {
    if (!content || content.length < 4) return { toxic: false };
    const systemPrompt = `أنت نظام رقابة آلي لسيرفر ديسكورد.
حدد ما إذا كانت الرسالة التالية تحتوي على:
1. روابط سرقة حسابات أو نيترو وهمي أو احتيال (Scam/Phishing).
2. سب وقذف مباشر أو شتائم قاسية أو تهديد.
أجب فقط بصيغة JSON:
{"toxic": true/false, "reason": "السبب بالعربية"}`;
    try {
        const reply = await queryAI([
            { role: 'system', content: systemPrompt },
            { role: 'user', content },
        ], { temperature: 0.1, max_tokens: 200 });
        if (!reply) return { toxic: false };
        const match = reply.match(/\{[\s\S]*\}/);
        if (match) return JSON.parse(match[0]);
    } catch { /* fallback safely */ }
    return { toxic: false };
}
