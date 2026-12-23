import {
    Client,
    GatewayIntentBits,
    Partials,
    Collection,
    Events,
    ActivityType,
    EmbedBuilder,
    REST,
    Routes,
} from 'discord.js';
import { readdirSync, existsSync, mkdirSync, writeFileSync, readFileSync } from 'fs';
import { createHash }                                         from 'node:crypto';
import { join, dirname }                       from 'path';
import { fileURLToPath }                       from 'url';
import { TOKEN, OWNER_IDS, GUILD_ID, MEDIA_ENABLED }          from './config.js';
import { shouldKeepCommand }                                    from './lib/menu.js';
import { hubCommandHint }                                       from './lib/message-utils.js';
import express from 'express';
import { closeAll }                                              from './lib/db.js';
import { projectDataDir, dbFileCount }                           from './lib/db-common.js';
import { warnLegacyDataFiles, ensureWelcomeSettingsInDataDir } from './lib/data-dir.js';
import { cloneWithContent }                                      from './lib/message-utils.js';
import { profiler }                                             from './lib/profiler.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ════════════════════════════════════════════════
//  💜 Developed by iam.alpha
// ════════════════════════════════════════════════

const SIGNATURE = {
    author : 'iam.alpha',
    group  : 'UltraCodeSpace Group',
    credit : '💜Developed by iam.alpha, Founder of UltraCodeSpace Group',
};

// ════════════════════════════════════════════════
//  🔍 فحص الإعدادات
// ════════════════════════════════════════════════
console.log('═'.repeat(60));
console.log(`💜 ${SIGNATURE.credit}`);
console.log('═'.repeat(60));
console.log('🔍 فحص الإعدادات...');

if (TOKEN) {
    console.log('✅ TOKEN        → موجود');
} else {
    console.log('❌ DISCORD_TOKEN غير موجود في .env');
    process.exit(1);
}

if (OWNER_IDS.length) {
    console.log(`✅ OWNER_IDS    → ${OWNER_IDS.join(', ')}`);
} else {
    console.log('⚠️  OWNER_IDS غير موجود - لن يكون هناك أونرز');
}

if (GUILD_ID) {
    console.log(`✅ GUILD_ID     → ${GUILD_ID}`);
} else {
    console.log('⚠️  GUILD_ID غير موجود - المزامنة ستكون عالمية (بطيئة)');
}

console.log('═'.repeat(60));

// ════════════════════════════════════════════════
//  🤖 إنشاء الـ Client
// ════════════════════════════════════════════════
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers, // 👈 ضروري جداً لتتبع تغيير الرتب (GuildMemberUpdate)
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.DirectMessages,
    ],
    partials: [Partials.Channel, Partials.Message],
});

// عدة كوجات بتسجل listeners على نفس الحدث (componentInteraction...) — نشيل حد التحذير
client.setMaxListeners(0);

client.commands      = new Collection();
client.slashCommands = new Collection();
client.ownerIds      = new Set(OWNER_IDS);
client.commandChannels = new Map(); // guildId → channelId (يقرأها الـMessageCreate)

// ⏱️ Profiler (PROFILE=1 فقط): بيلف client.on للأحداث المتتبَّعة — no-op لما معطّل
profiler.patchClient(client);

// ════════════════════════════════════════════════
//  📦 تحميل الـ Cogs
// ════════════════════════════════════════════════
async function loadCogs() {
    console.log('─'.repeat(60));
    console.log('⚙️  جاري تحميل الموديولات...');
    console.log('─'.repeat(60));

    // دعم المجلد الحالي أو مجلد cogs
    const cogsPath = existsSync(join(__dirname, 'cogs')) ? join(__dirname, 'cogs') : __dirname;

    if (!existsSync(cogsPath)) {
        console.log('⚠️  مجلد cogs غير موجود، جاري إنشاؤه...');
        mkdirSync(cogsPath, { recursive: true });
    }

    // 🛑 تجاهل الملفات الأساسية وملف bootstrap القديم
    const ignoreFiles = ['index.js', 'bootstrap.js', 'config.js'];
    const mediaDisabled = !MEDIA_ENABLED;

    const files = readdirSync(cogsPath)
        .filter(f => f.endsWith('.js') && !f.startsWith('_') && !ignoreFiles.includes(f))
        .sort();

    let loaded = 0;
    let failed = 0;

    for (const file of files) {
        try {
            if (mediaDisabled && file === 'media.js') {
                console.log(`  ⏭️  ${file.padEnd(25)} → skipped (MEDIA_ENABLED=false)`);
                continue;
            }

            const cogPath = join(cogsPath, file);
            const cog     = await import(`file://${cogPath}`);

            // الفحص الذكي لتجاهل الملفات التي لا تحتوي على دالة setup
            if (typeof cog.setup !== 'function') {
                continue; 
            }

            await profiler.timeCog(file, () => cog.setup(client));

            console.log(`  ✅ ${file.padEnd(25)} → تم التحميل`);
            loaded++;

        } catch (err) {
            console.log(`  ❌ ${file.padEnd(25)} → فشل: ${err.message}`);
            if (file === 'media.js') {
                console.log('  💡 [media] باكدجات الوسايت (distube/yt-dlp/soundcloud/ffmpeg-static) اختيارية مش مثبتة — البوت كمّل عادي.');
                console.log('     لتشغيل الميديا: `npm install` (مع optional) أو شيلها نهائياً من optionalDependencies لو مش محتاجها.');
            }
            failed++;
        }
    }

    console.log('─'.repeat(60));
    console.log(`📦 النتيجة: ✅ ${loaded} نجح | ❌ ${failed} فشل`);
}

// ════════════════════════════════════════════════
//  🔄 مزامنة الأوامر (مع حل مشكلة التكرار)
// ════════════════════════════════════════════════
async function syncCommands(retries = 3) {
    console.log('─'.repeat(60));
    console.log('🔄 جاري مزامنة الأوامر...');

    const seen     = new Set();
    const commands = [];

    // إزالة التكرار البرمجي الداخلي
    for (const [name, cmd] of client.slashCommands) {
        if (!shouldKeepCommand(name)) continue;   // only /tokyo + /tokyo-admin
        if (seen.has(name)) continue;
        seen.add(name);
        const json = cmd.data?.toJSON?.() ?? cmd.data;
        if (json) commands.push(json);
    }

    if (commands.length === 0) {
        console.log('⚠️  مفيش أوامر للمزامنة');
        console.log('─'.repeat(60));
        return;
    }

    console.log(`📋 الأوامر: ${commands.map(c => c.name).join(', ')}`);

    // ── تخطي REST لو الأوامر متغيّرتش (كاش في مجلد الداتا) ──
    // الهاش بيشمل JSON الأوامر + الmode (guild/global) + GUILD_ID + معرف التطبيق
    // (لو التطبيق اتبدل بreset للتوكن الهاش هيختلف → مزامنة كاملة)
    const syncMode = GUILD_ID ? 'guild' : 'global';
    const commandsHash = createHash('sha256')
        .update(JSON.stringify({ mode: syncMode, guildId: GUILD_ID ?? null, clientId: client.user?.id ?? null, commands }))
        .digest('hex');
    const syncDataDir = projectDataDir(__dirname);
    const hashFile    = join(syncDataDir, 'commands-hash.txt');
    let storedHash  = null;
    try { storedHash = readFileSync(hashFile, 'utf8').trim(); } catch { /* مفيش ملف = أول تشغيل */ }
    if (storedHash === commandsHash) {
        console.log('⚡ الأوامر متغيّرتش — تخطّي مزامنة REST (إقلاع أسرع)');
        console.log('─'.repeat(60));
        return;
    }

    const rest = new REST({ version: '10' }).setToken(TOKEN);

    try {
        if (GUILD_ID) {
            // 🛑 تنظيف الأوامر العالمية لمنع التكرار (Global Cleanup)
            await rest.put(Routes.applicationCommands(client.user.id), { body: [] });
            
            // ⚡ رفع الأوامر للسيرفر المحدد فقط
            await rest.put(
                Routes.applicationGuildCommands(client.user.id, GUILD_ID),
                { body: commands }
            );
            console.log(`⚡ تم تنظيف الأوامر المكررة ومزامنة ${commands.length} أمر للسيرفر: ${GUILD_ID}`);
        } else {
            await rest.put(
                Routes.applicationCommands(client.user.id),
                { body: commands }
            );
            console.log(`⚡ تم مزامنة ${commands.length} أمر عالمياً`);
        }

        // الكاش بيتكتب بس بعد مزامنة REST ناجحة
        try {
            if (!existsSync(syncDataDir)) mkdirSync(syncDataDir, { recursive: true });
            writeFileSync(hashFile, commandsHash);
        } catch { /* فشل التخزين مش مؤثر — هتتزامن عادي المرة الجاية */ }

    } catch (err) {
        if (err.status === 429) {
            const wait = (err.retryAfter ?? 30) * 1000;
            console.log(`⚠️  Rate Limit! انتظر ${wait / 1000} ثانية...`);
            await new Promise(r => setTimeout(r, wait));
            if (retries > 0) await syncCommands(retries - 1);
        } else {
            console.log(`❌ فشلت المزامنة: ${err.message}`);
        }
    }

    console.log('─'.repeat(60));
}

// ════════════════════════════════════════════════
//  🎯 Events
// ════════════════════════════════════════════════
client.once(Events.ClientReady, async (c) => {
    console.log('═'.repeat(60));
    console.log(`💜 ${SIGNATURE.credit}`);
    console.log('═'.repeat(60));
    console.log('🚀 Bot System Online');
    console.log(`👤 البوت      : ${c.user.username} (${c.user.id})`);
    console.log(`📊 السيرفرات  : ${c.guilds.cache.size}`);
    console.log(`👥 المستخدمين : ${c.guilds.cache.reduce((a, g) => a + g.memberCount, 0)}`);
    console.log(`⏱️  Ping        : ${Math.round(c.ws.ping)}ms`);
    console.log('═'.repeat(60));

    await loadCogs();
    await syncCommands();
    startKeepAlive();

    // ── توافق قديم: نسخ welcome_settings.json من جذر المشروع لمجلد البيانات ──
    //  (مرة واحدة بس — لو المسار الجديد مش موجود والقديمة موجودة؛ من غير حذف للقديمة)
    ensureWelcomeSettingsInDataDir();

    // ── تحذير النسخ القديمة في جذر المشروع (report-only — مفيش نقل/دمج/حذف تلقائي) ──
    //  لو فيه punisher.db/honeypot.db/logger.db/private_categories.db قديمة في
    //  جذر المشروع ومختلفة عن نسخة مجلد البيانات — وكذلك welcome_settings.json —
    //  المالك بيشوف تحذير عند التشغيل ويقرر بنفسه يدمجها بـ scripts/migrate-legacy-db.js.
    warnLegacyDataFiles();

    c.user.setPresence({
        activities: [{
            name: 'Online ', 
            type: ActivityType.Watching,
        }],
        status: 'online',
    });

    // ⏱️ تقرير الإقلاع + بدء التقارير الدورية (no-op لما PROFILE != 1)
    profiler.logStartup();
    profiler.startReporting(client);
});

// ── Slash Commands ──
client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isChatInputCommand()) {
        const command = client.slashCommands.get(interaction.commandName);
        if (!command) return;

        // Maintenance guard (owner-commands cog): block non-owners before execute.
        if (client.maintenanceGuard?.(interaction)) return;

        try {
            await command.execute(interaction, client);
        } catch (err) {
            console.error(`⚠️  خطأ في '${interaction.commandName}': ${err}`);
            const payload = { content: '❌ حصل خطأ!', ephemeral: true };
            if (interaction.replied || interaction.deferred) {
                await interaction.followUp(payload).catch(() => {});
            } else {
                await interaction.reply(payload).catch(() => {});
            }
        }
        return;
    }

    if (
        interaction.isButton()        ||
        interaction.isModalSubmit()   ||
        interaction.isAnySelectMenu()
    ) {
        // كل الكوجات بتسجّل listeners على 'componentInteraction'. بنشغّلهم
        // مع بعض (مش واحد ورا التاني) عشان سرعة الاستجابة: كل listener بيبص
        // على الـcustomId بتاعه بس، ومحدش فيهم بيستنى التاني.
        // بنمسك أي خطأ — عشان أي throw ميسبش التفاعل معلّق
        // ("التفاعل فشل") أو يعمل unhandled rejection يوقّع البوت.
        const listeners = client.listeners('componentInteraction');
        const results = await Promise.allSettled(
            listeners.map((listener) => Promise.resolve().then(() => listener(interaction))),
        );
        let hadError = false;
        for (const r of results) {
            if (r.status === 'rejected') {
                hadError = true;
                console.error(
                    `⚠️  خطأ في تفاعل '${interaction.customId ?? '?'}' ` +
                    `(${interaction.componentType ?? '?'}): ${r.reason?.stack ?? r.reason}`,
                );
            }
        }
        if (hadError && !interaction.replied && !interaction.deferred) {
            await interaction.reply({
                content: '❌ حصل خطأ غير متوقع، حاول تاني بعد لحظة.',
                flags: 64,
            }).catch(() => {});
        }
    }
});

// ── Prefix Commands ──
client.on(Events.MessageCreate, async (message) => {
    // ── استثنِ رسائل البوت نفسه فقط (مش أي بوت) عشان نسمح للـbots تانية تستخدم الـcommand channel ──
    if (message.author.id === client.user.id) return;
    if (!message.guild)                     return; // DMs

    // ── Slash via message: لو الرسالة في الـguild وتبدأ بـ`/`، نفّذها كـslash command ──
    if (message.content.startsWith('/')) {
        return handleChannelSlash(client, message);
    }

    // ── Mentions: لما حد يـmention للبوت بتاعنا ثم يكتب أمر، نفّذه ──
    // مثال: "<@1549086558986965044> help" أو "<@!1549086558986965044> /help"
    if (message.mentions.has(client.user)) {
        return handleMentionedSlash(client, message);
    }

    if (!message.content.startsWith('!')) return;

    const args        = message.content.slice(1).trim().split(/\s+/);
    const commandName = args.shift().toLowerCase();
    const command     = client.commands.get(commandName);
    if (!command) return;

    try {
        await command.execute(message, args, client);
    } catch (err) {
        console.error(`⚠️  خطأ في '${commandName}': ${err}`);
        await message.reply('❌ حصل خطأ!').catch(() => {});
    }
});

// ── Adapter: message → slash-like interaction ──
async function handleChannelSlash(client, message) {
    const text = message.content.trim();
    // Parse: /<command> [args...]
    const m = text.match(/^\/(\w+)(?:\s+(.*))?$/s);
    if (!m) return;

    const commandName = m[1].toLowerCase();
    const argsRaw = (m[2] ?? '').trim();
    const slash = client.slashCommands.get(commandName);
    if (!slash) {
        return message.reply({ content: hubCommandHint(commandName, null) }).catch(() => {});
    }
    if (!shouldKeepCommand(commandName)) {
        return message.reply({ content: hubCommandHint(commandName, slash) }).catch(() => {});
    }

    // Build a synthetic interaction-like object
    const synthetic = {
        guild:           message.guild,
        user:            message.author,
        member:          message.member,
        channel:         message.channel,
        client,
        deferReply:      async (opts) => {
            const sent = await message.channel.send({ content: '⏳ ...' });
            return { editReply: (c) => sent.edit(c), followUp: (c) => message.channel.send(c) };
        },
        editReply:       (c) => message.reply(c),
        reply:           (c) => message.reply(c),
        followUp:        (c) => message.channel.send(c),
        options: {
            // very small arg parser: يدعم `--key value` أو قيم positional
            _raw: argsRaw,
            getString: (name, required = false) => {
                // ابحث عن --name <value> أو --name=value
                const re = new RegExp(`(?:^|\\s)--${name}\\s*=([^\\s]+)|(?:^|\\s)--${name}\\s+([^\\s]+)`, 'i');
                const match = argsRaw.match(re);
                if (match) return (match[1] || match[2]).replace(/^["']|["']$/g, '');
                // positional: خد الكلمة الأولى المتبقية
                if (required) {
                    const words = argsRaw.split(/\s+/).filter(Boolean);
                    return words[0] ?? null;
                }
                return null;
            },
            getChannel: (name, required = false) => {
                const mention = message.mentions.channels.first();
                if (mention) return mention;
                return null;
            },
            getAttachment: (name) => message.attachments.first() ?? null,
        },
    };

    // Permission check: لو الـcommand بـDefaultMemberPermissions Administrator، نتأكد
    const requiredPerms = slash.data.default_member_permissions;
    if (requiredPerms && BigInt(requiredPerms) !== 0n) {
        const memberPerms = message.member?.permissions;
        if (!memberPerms || !memberPerms.has(BigInt(requiredPerms))) {
            return message.reply({ content: '❌ مش مسموح.' }).catch(() => {});
        }
    }

    try {
            await slash.execute(synthetic, client);
        } catch (err) {
            console.error(`⚠️ channel-cmd /${commandName}:`, err);
            await message.reply({ content: `❌ فشل: ${err.message}` }).catch(() => {});
        }
    }

    // ── Adapter: mentioned message → slash-like interaction ──
    // لما حد يـmention للبوت ثم يكتب أمر، نـparse:
    //   "<@1549086558986965044> /help"      → /help
    //   "<@!1549086558986965044> help"      → help (substring of slash name)
    //   "<@!1549086558986965044> welcomehelp" → /welcomehelp
    //
    // نشيل من النص أي mentions للبوت نفسه ثم نمرّر للـslash adapter أو الـprefix.
    async function handleMentionedSlash(client, message) {
        const mentionPattern = new RegExp(`<@!?${client.user.id}>`, 'g');
        const stripped = message.content.replace(mentionPattern, '').trim();

        if (!stripped) {
            return message.reply({ content: hubCommandHint('', null) }).catch(() => {});
        }

        // Slash: إذا يبدأ بـ`/` نأخذ النص كما هو
        if (stripped.startsWith('/')) {
            const fakeMessage = cloneWithContent(message, stripped);
            return handleChannelSlash(client, fakeMessage);
        }

        // وإلا: أول كلمة = command name؛ ابحث أولاً في slash ثم prefix
        const m = stripped.match(/^(\w+)(?:\s+(.*))?$/s);
        if (!m) return;
        const commandName = m[1].toLowerCase();
        const argsRaw     = (m[2] ?? '').trim();
        const slash       = client.slashCommands.get(commandName);
        if (slash) {
            // نعيد بناء الـmessage بـslash form
            const fakeMessage = cloneWithContent(message, '/' + commandName + ' ' + argsRaw);
            return handleChannelSlash(client, fakeMessage);
        }
        // fallback: prefix command
        const args  = argsRaw.split(/\s+/).filter(Boolean);
        const prefix = client.commands.get(commandName);
        if (prefix) {
            try {
                return await prefix.execute(message, args, client);
            } catch (err) {
                console.error(`⚠️ mentioned-cmd !${commandName}:`, err);
                return message.reply({ content: `❌ فشل: ${err.message}` }).catch(() => {});
            }
        }

        // fallback: AI chat response if not a recognized command
        if (process.env.OPENROUTER_API_KEY && stripped.length > 1) {
            try {
                await message.channel.sendTyping().catch(() => {});
                const { askAI } = await import('./lib/ai.js');
                const { getAiMemoryDb, converseWithMemory } = await import('./lib/ai-memory.js');
                // 🧠 نفس ذاكرة المحادثة بتاعة زر «اسأل البوت» في /tokyo
                const answer = await converseWithMemory(getAiMemoryDb(), {
                    guildId: message.guild.id,
                    userId: message.author.id,
                    question: stripped,
                    username: message.author.username,
                    ask: (q, u, opts) => askAI(q, u, opts),
                });
                if (answer) {
                    const embed = new EmbedBuilder()
                        .setTitle('🤖 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋')
                        .setColor(0x38bdf8)
                        .setDescription(answer)
                        .setFooter({ text: `𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • TOKYO BOT` })
                        .setTimestamp();
                    return message.reply({ embeds: [embed] }).catch(() => {});
                }
            } catch (aiErr) {
                console.error('[AI] Mention fallback error:', aiErr?.message ?? aiErr);
            }
        }

        return message.reply({ content: hubCommandHint(commandName, null) }).catch(() => {});
    }

// ════════════════════════════════════════════════
//  🔍 أمر !check
// ════════════════════════════════════════════════
client.commands.set('check', {
    execute: async (message, args, client) => {
        const embed = new EmbedBuilder()
            .setTitle('✅ System Status')
            .setDescription('النظام يعمل بشكل مثالي!')
            .setColor(0x00FF00)
            .addFields(
                { name: '🤖 البوت',      value: `<@${client.user.id}>`,             inline: true },
                { name: '🌐 السيرفرات', value: String(client.guilds.cache.size),   inline: true },
                { name: '⏱️ Ping',       value: `${Math.round(client.ws.ping)}ms`, inline: true },
                {
                    name  : '💜 Credits',
                    value : `**${SIGNATURE.credit}**`,
                    inline: false,
                },
            );

        await message.reply({ embeds: [embed] });
    }
});

// ════════════════════════════════════════════════
//  🚀 تشغيل البوت
// ════════════════════════════════════════════════

// ── 🌐 HTTP Keep-Alive (يمنع سكون Render المجاني بعد 15 دقيقة) ──
// لا نستمع إلا بعد تحميل الكوجز (لوحة التحكم تُحمَّل بشكل غير متزامن)،
// وإذا كان المنفذ مشغولاً نتجاهلها بهدوء — لا يوجد خادم ثاني للمنفذ اليوم
// (لوحة التحكم نفسها تقدّم /dashboard/callback).
const app = express();
app.set('trust proxy', true);  // Render يستخدم reverse proxy
client.webApp = app;
const PORT = Number(process.env.PORT) || 3000;

// ── بند 48: Rate Limiting على الـ HTTP (منع Brute-Force / DDoS) ──
const httpHits = new Map(); // ip -> { count, resetAt }
const HTTP_LIMIT = 120;           // أقصى طلبات في الدقيقة
const HTTP_WINDOW_MS = 60_000;
app.use((req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    let rec = httpHits.get(ip);
    if (!rec || now >= rec.resetAt) {
        rec = { count: 0, resetAt: now + HTTP_WINDOW_MS };
        httpHits.set(ip, rec);
        if (httpHits.size > 10_000) {
            for (const [k, v] of httpHits) if (now >= v.resetAt) httpHits.delete(k);
        }
    }
    rec.count += 1;
    if (rec.count > HTTP_LIMIT) return res.status(429).json({ error: 'Too Many Requests' });
    return next();
});

// ── بند 40: طبقة حماية إضافية للوحة التحكم (كلمة مرور فوق OAuth) ──
// لو DASHBOARD_PASSWORD متظبط: أي زائر محتاج الكلمة دي OR جلسة Discord سارية.
// (مش بنكسّر فلو الـ OAuth لأن جلسة داشبورد سارية بتعدي على طول.)
let dashboardServerMod = null;
if (process.env.DASHBOARD_PASSWORD) {
    app.use('/dashboard', (req, res, next) => {
        // The OAuth hand-off routes must stay reachable, or "login via
        // Discord" (the path the 401 below advertises) can never succeed:
        // /login only sets an HMAC-signed CSRF cookie and redirects, while
        // /callback is Discord's fixed redirect target so it can never carry
        // ?key= - gating them locked every dashboard owner out.
        // Neither route exposes data: /callback still rejects any request
        // whose signed dash_state cookie does not match, and the session it
        // mints is limited to guilds where that user is an admin.
        if (req.path === '/login' || req.path === '/callback') return next();

        const hasSession = dashboardServerMod?.hasValidSessionCookie?.(req.headers.cookie) ?? false;
        if (hasSession) return next();
        const supplied =
            req.query.key ||
            req.headers['x-dashboard-key'] ||
            (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
        if (supplied === process.env.DASHBOARD_PASSWORD) return next();
        return res.status(401).json({ error: 'Unauthorized: dashboard locked — login via Discord or provide ?key=' });
    });
}

// نقطة فحص صحّة: Render + UptimeRobot يضربون هنا كل 5 دقائق لمنع النوم
app.get('/',          (req, res) => res.send('OK'));
app.get('/health',    (req, res) => res.json({
    status:  'ok',
    uptime:  Math.floor(process.uptime()),
    bot:     client.user ? client.user.tag : 'connecting',
    guilds:  client.guilds?.cache.size ?? 0,
    ping:    client.ws?.ping ?? 0,
    memory:  Math.round(process.memoryUsage().rss / 1048576),
    dbs:     dbFileCount(projectDataDir(__dirname)),
}));

// Mount the dashboard at /dashboard. It only loads once `client`
// is passed in, so we defer it until the bot is ready.
import('./lib/dashboard-server.js').then((mod) => {
    const { mountDashboard } = mod;
    dashboardServerMod = mod;
    try {
        mountDashboard(app, { client });
        console.log('🌐  Dashboard mounted at /dashboard');
    } catch (err) {
        console.log('⚠️  Dashboard mount failed:', err.message);
    }
}).catch((err) => {
    console.log('⚠️  Dashboard import failed:', err.message);
});

// self-ping كحماية ثانية لو الـexternal monitor تأخّر
function startSelfPing() {
    const url = process.env.RENDER_EXTERNAL_URL;
    const interval = 14 * 60 * 1000; // 14 دقيقة (أقل من 15)
    setInterval(() => {
        if (!url) return;
        fetch(url)
            .then(r => console.log(`  🩺 self-ping ${r.status}`))
            .catch(e => console.log(`  ⚠️  self-ping failed: ${e.message}`));
    }, interval).unref(); // unref عشان ما يمنعش الـshutdown
}

let httpServer = null;
function startKeepAlive() {
    try {
        const server = app.listen(PORT, () => {
            console.log(`🌐 HTTP Keep-Alive يعمل على المنفذ ${PORT}`);
            console.log(`🩺  Health: /health    Self-Ping: ${process.env.RENDER_EXTERNAL_URL ? 'ON' : 'OFF'}`);
            startSelfPing();
        });
        // حماية من الاتصالات المعلّقة (Slowloris) + فصل سريع للاتصالات الميتة
        server.setTimeout(30_000);
        server.headersTimeout = 31_000;
        server.requestTimeout = 35_000;
        server.keepAliveTimeout = 5_000;
        server.on('error', (err) => {
            if (err.code === 'EADDRINUSE') {
                console.log('ℹ️  المنفذ مشغول (نسخة ثانية من البوت شغالة) — Keep-Alive مغطى بالفعل');
            } else {
                console.log(`⚠️  HTTP Server: ${err.message}`);
            }
        });
        server.on('clientError', (err, socket) => {
            if (err.code === 'ECONNRESET' || !socket.writable) return;
            socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
        });
        httpServer = server;
    } catch (err) {
        console.log(`⚠️  تعذر تشغيل HTTP Server: ${err.message}`);
    }
}

try {
    await client.login(TOKEN);
} catch (err) {
    if (err.code === 'TokenInvalid') {
        console.log('═'.repeat(60));
        console.log('❌ فشل تسجيل الدخول! TOKEN خاطئ أو منتهي');
        console.log('💡 اذهب إلى: discord.com/developers/applications');
        console.log('   ثم اضغط Reset Token وحدّث .env');
        console.log('═'.repeat(60));
    } else if (err.message?.includes('disallowed intents')) {
        console.log('═'.repeat(60));
        console.log('❌ يجب تفعيل Privileged Intents!');
        console.log('💡 اذهب إلى: discord.com/developers/applications');
        console.log('   Bot → Privileged Gateway Intents → فعّل الثلاثة');
        console.log('═'.repeat(60));
    } else {
        console.log(`❌ خطأ غير متوقع: ${err.message}`);
    }
    process.exit(1);
}

// ── إيقاف نظيف: HTTP server → client → قواعد البيانات ──
let shuttingDown = false;
function gracefulShutdown(signal, exitCode = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n👋 إيقاف نظيف (${signal})`);
    console.log(`💜 ${SIGNATURE.credit}`);
    try { profiler.reportNow('إيقاف'); } catch {} // ⏱️ التقرير الأخير (no-op لما معطّل)
    if (httpServer) { try { httpServer.close(); } catch {} }
    try { client.destroy(); } catch {}
    try { closeAll(); } catch {}
    setTimeout(() => process.exit(exitCode), 1200).unref();
}

process.on('SIGINT',  () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

// ── شبكة أمان: أي promise مرفوض من event handler مايتسببش في قفل البوت ──
process.on('unhandledRejection', (reason) => {
    const msg = reason?.stack ?? reason?.message ?? String(reason);
    console.error(`⚠️  Unhandled rejection: ${msg}`);
});
process.on('uncaughtException', (err) => {
    console.error(`🔥 Uncaught exception: ${err?.stack ?? err}`);
    // خطأ قاتل: مش نفضل شغالين في حالة ممكن تكون فاسدة —
    // إيقاف نظيف (يغلق الـHTTP والكلينت والداتابيزات) ثم خروج برمز فشل
    try { gracefulShutdown('uncaughtException', 1); } catch {}
    // شبكة أمان: لو الإيقاف النظيف (أو نسخة شغالة قبله) مااتمّتش → خروج قسري برمز 1
    // من غير unref عمداً — نضمن الخروج برمز 1 حتى لو الحلقة فضت بعد الـdestroy
    setTimeout(() => process.exit(1), 2000);
});