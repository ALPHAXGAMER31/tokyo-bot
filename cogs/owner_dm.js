// ═══════════════════════════════════════════════════════════════
//  👑  Owner DM Control Cog — نظام التحكم بالبوت عبر الخاص (DM)
//  Developed for TOKYO BOT — Owner Command & AI Control Center
// ═══════════════════════════════════════════════════════════════

import {
    EmbedBuilder,
    AttachmentBuilder,
} from 'discord.js';
import { exec } from 'node:child_process';
import util from 'node:util';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../lib/data-dir.js';
import { openDb } from '../lib/db-common.js';
import { askAI } from '../lib/ai.js';
import { pathToFileURL } from 'node:url';
import {
    addBotWhitelist,
    removeBotWhitelist,
    listBotWhitelist,
} from '../lib/security-phase3-db.js';

const execPromise = util.promisify(exec);

function isOwner(authorId) {
    const envOwners = (process.env.OWNER_IDS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    const serverOwner = process.env.SERVER_OWNER_ID?.trim();
    return envOwners.includes(authorId) || (serverOwner && serverOwner === authorId);
}

export function setup(client) {
    const secDb = openDb(join(DATA_DIR, 'security.db'));
    secDb.pragma('journal_mode = WAL');

    client.on('messageCreate', async (message) => {
        // Only handle incoming Direct Messages (not from bots)
        if (message.guild || message.author.bot) return;

        const userId = message.author.id;
        const isBotOwner = isOwner(userId) || (client.ownerIds && client.ownerIds.has(userId));

        // Non-owner DM handler
        if (!isBotOwner) {
            return message.reply({
                embeds: [
                    new EmbedBuilder()
                        .setTitle('🤖 مرحباً بك في TOKYO BOT')
                        .setColor(0x8b5cf6)
                        .setDescription(
                            'أهلاً بك 👋\n' +
                            'أوامر التحكم بالخاص مخصصة **لمالك البوت فقط**.\n\n' +
                            'إذا كنت عضواً في السيرفر وبحاجة لمساعدة:\n' +
                            '> • يمكنك التوجه للسيرفر واستخدام لوحة **/tokyo**\n' +
                            '> • أو فتح تذكرة دعم فني وسيقوم الفريق بمساعدتك.'
                        )
                        .setFooter({ text: 'AT COMMUNITY • الدعم الرسمي' })
                        .setTimestamp()
                ]
            }).catch(() => {});
        }

        // ══════════════════════════════════════════
        // Owner authenticated — process DM commands
        // ══════════════════════════════════════════
        const raw = message.content.trim();
        if (!raw) return;

        // Command: !help or help
        if (raw === '!help' || raw === 'help' || raw === 'أوامر') {
            const helpEmbed = new EmbedBuilder()
                .setTitle('👑 لوحة التحكم بالبوت — خاص المالك (DM Control)')
                .setColor(0x38bdf8)
                .setDescription(
                    `أهلاً بك يا مالك السيرفر <@${userId}> 🫡\n` +
                    'يمكنك التحكم الكامل وتعديل البوت مباشرة عبر الأوامر التالية:\n\n' +
                    '**📊 المراقبة والتشخيص:**\n' +
                    '> `!status` — عرض حالة البوت، الذاكرة، السيرفرات، والأعضاء\n' +
                    '> `!config` — مراجعة المتغيرات والقنوات وقواعد البيانات\n' +
                    '> `!backup` — استخراج وتحميل نسخة احتياطية فورية لقواعد البيانات هنا\n\n' +
                    '**⚙️ التحكم والتنفيذ:**\n' +
                    '> `!restart` — إعادة تشغيل سيرفر البوت فوراً\n' +
                    '> `!reload <اسم_الملف>` — إعادة تحميل موديل (Cog) بدون ريستارت\n' +
                    '> `!maintenance on/off [سبب]` — تفعيل أو إلغاء وضع الصيانة\n' +
                    '> `!verify button/captcha` — التبديل بين التحقق بضغطة زر فورية أو بالعملية الحسابية\n\n' +
                    '**💻 المطور المتقدم (Root):**\n' +
                    '> `!eval <code>` — تشغيل كود JavaScript مباشر وتعديل المتغيرات حياً\n' +
                    '> `!exec <command>` — تنفيذ أمر Terminal داخل السيرفر (Shell)\n\n' +
                    '**📢 الإرسال والنشر:**\n' +
                    '> `!say <channel_id> <رسالة>` — إرسال رسالة في أي قناة\n' +
                    '> `!announce <channel_id> <عنوان> | <رسالة>` — إرسال إعلان رسمي ملوّن\n\n' +
                    '**🤖 إدارة أمان وبوتات السيرفر (Bot Whitelist):**\n' +
                    '> `!whitelist <ID_البوت> [ملاحظة]` — السماح لأي بوت بالدخول دون طرد تلقائي\n' +
                    '> `!unwhitelist <ID_البوت>` — إزالة بوت من القائمة البيضاء\n' +
                    '> `!botlist` — عرض قائمة البوتات المصرح لها حالياً\n\n' +
                    '**🤖 المساعد الذكي:**\n' +
                    '> اكتب أي كلام أو استفسار عادي وسيرد عليك الذكاء الاصطناعي مباشرة لمساعدتك!'
                )
                .setFooter({ text: 'TOKYO BOT Owner Console • تم التحقق من المالك' })
                .setTimestamp();

            return message.reply({ embeds: [helpEmbed] }).catch(() => {});
        }

        // Command: !status or status
        if (raw === '!status' || raw === 'status' || raw === 'حالة') {
            const mem = process.memoryUsage();
            const uptimeMinutes = Math.floor(process.uptime() / 60);
            const uptimeHours = (uptimeMinutes / 60).toFixed(1);

            const statusEmbed = new EmbedBuilder()
                .setTitle('🤖 تقرير حالة البوت المباشر')
                .setColor(0x22c55e)
                .addFields(
                    { name: '🟢 حالة الاتصال', value: 'متصل 24/7 (Live)', inline: true },
                    { name: '⏱️ البينج (Ping)', value: `${Math.round(client.ws?.ping ?? 0)} ms`, inline: true },
                    { name: '⏳ مدة التشغيل', value: `${uptimeHours} ساعة (${uptimeMinutes} دقيقة)`, inline: true },
                    { name: '🏰 السيرفرات', value: `${client.guilds.cache.size}`, inline: true },
                    { name: '👥 الأعضاء بالكاش', value: `${client.users.cache.size}`, inline: true },
                    { name: '📦 الموديولات (Cogs)', value: `${client.slashCommands?.size ?? 0} أمر مسجل`, inline: true },
                    { name: '🧠 استهلاك الذاكرة (RSS)', value: `${(mem.rss / 1024 / 1024).toFixed(1)} MB`, inline: true },
                    { name: '💾 Heap Used', value: `${(mem.heapUsed / 1024 / 1024).toFixed(1)} MB`, inline: true },
                    { name: '🤖 الذكاء الاصطناعي', value: process.env.OPENROUTER_API_KEY ? '✅ متصل ومفعّل' : '❌ غير متصل', inline: true },
                )
                .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • TOKYO BOT' })
                .setTimestamp();

            return message.reply({ embeds: [statusEmbed] }).catch(() => {});
        }

        // Command: !eval <code>
        if (raw.startsWith('!eval ')) {
            const code = raw.slice(6).trim();
            if (!code) return message.reply('❌ يرجى كتابة الكود المطلوب تنفيذه.');

            await message.channel.sendTyping().catch(() => {});
            try {
                // Safe context for evaluation
                const evalFn = new Function(
                    'client', 'message', 'process', 'openDb', 'DATA_DIR',
                    `return (async () => { ${code} })();`
                );
                let result = await evalFn(client, message, process, openDb, DATA_DIR);

                if (typeof result !== 'string') {
                    result = util.inspect(result, { depth: 2 });
                }

                if (result.length > 1900) {
                    return message.reply({
                        content: '📄 الناتج طويل، تم إرفاقه كملف:',
                        files: [{ name: 'eval-output.txt', attachment: Buffer.from(result, 'utf8') }]
                    });
                }

                return message.reply(`\`\`\`js\n${result || 'undefined'}\n\`\`\``);
            } catch (err) {
                return message.reply(`❌ **خطأ أثناء التنفيذ:**\n\`\`\`js\n${err?.stack ?? err.message}\n\`\`\``);
            }
        }

        // Command: !exec <command> / !sh <command>
        if (raw.startsWith('!exec ') || raw.startsWith('!sh ')) {
            const cmd = raw.replace(/^!(exec|sh)\s+/, '').trim();
            if (!cmd) return message.reply('❌ يرجى كتابة الأمر المطلوب تشغيله.');

            await message.channel.sendTyping().catch(() => {});
            try {
                const { stdout, stderr } = await execPromise(cmd, { timeout: 30000 });
                const output = (stdout || '') + (stderr ? `\n[STDERR]:\n${stderr}` : '');

                if (!output.trim()) {
                    return message.reply('✅ تم تنفيذ الأمر بنجاح (بدون مخرجات).');
                }

                if (output.length > 1900) {
                    return message.reply({
                        content: '📄 ناتج الأمر كبير، تم إرفاقه كملف:',
                        files: [{ name: 'exec-output.txt', attachment: Buffer.from(output, 'utf8') }]
                    });
                }

                return message.reply(`\`\`\`sh\n${output}\n\`\`\``);
            } catch (err) {
                return message.reply(`❌ **فشل تنفيذ الأمر:**\n\`\`\`sh\n${err?.message ?? err}\n\`\`\``);
            }
        }

        // Command: !restart
        if (raw === '!restart' || raw === 'ريستارت') {
            await message.reply('🔄 **جاري إعادة تشغيل سيرفر البوت فوراً...** سيعود للعمل خلال ثوانٍ.');
            setTimeout(() => {
                process.exit(0);
            }, 1000);
            return;
        }

        // Command: !reload <cog>
        if (raw.startsWith('!reload ')) {
            const cogName = raw.slice(8).trim().replace('.js', '') + '.js';
            const cogPath = join(process.cwd(), 'cogs', cogName);

            if (!existsSync(cogPath)) {
                return message.reply(`❌ الموديول \`${cogName}\` غير موجود داخل مجلد \`cogs/\`.`);
            }

            try {
                const url = pathToFileURL(cogPath).href + `?t=${Date.now()}`;
                const module = await import(url);
                if (typeof module.setup === 'function') {
                    await module.setup(client);
                    return message.reply(`✅ تم إعادة تحميل الموديول \`${cogName}\` بنجاح ودون انقطاع!`);
                } else {
                    return message.reply(`⚠️ تم استيراد \`${cogName}\` لكنه لا يحتوي على دالة \`setup(client)\`.`);
                }
            } catch (err) {
                return message.reply(`❌ فشل إعادة تحميل \`${cogName}\`:\n\`\`\`${err.message}\`\`\``);
            }
        }

        // Command: !maintenance <on/off> [reason]
        if (raw.startsWith('!maintenance ')) {
            const parts = raw.slice(13).trim().split(/\s+/);
            const state = parts[0]?.toLowerCase();
            const reason = parts.slice(1).join(' ') || 'صيانة مجدولة';

            if (state === 'on' || state === 'enable') {
                if (client.maintenanceGuard) {
                    client.isMaintenance = true;
                    client.maintenanceReason = reason;
                }
                return message.reply(`🛠️ **تم تفعيل وضع الصيانة بنجاح.**\n> السبب: ${reason}`);
            } else if (state === 'off' || state === 'disable') {
                if (client.maintenanceGuard) {
                    client.isMaintenance = false;
                    client.maintenanceReason = null;
                }
                return message.reply('✅ **تم إلغاء وضع الصيانة والسيرفر يعمل بشكل طبيعي.**');
            } else {
                return message.reply('❌ الاستخدام: `!maintenance on [السبب]` أو `!maintenance off`');
            }
        }

        // Command: !say <channel_id> <message>
        if (raw.startsWith('!say ')) {
            const match = raw.slice(5).trim().match(/^(\d{15,22})\s+([\s\S]+)$/);
            if (!match) {
                return message.reply('❌ الاستخدام: `!say <channel_id> <الرسالة>`');
            }
            const [, chId, text] = match;
            try {
                const channel = await client.channels.fetch(chId);
                if (!channel?.isTextBased?.()) {
                    return message.reply('❌ القناة المحددة غير موجودة أو ليست نصية.');
                }
                await channel.send(text);
                return message.reply(`✅ تم إرسال الرسالة بنجاح إلى <#${chId}>.`);
            } catch (err) {
                return message.reply(`❌ فشل الإرسال: ${err.message}`);
            }
        }

        // Command: !announce <channel_id> <title> | <message>
        if (raw.startsWith('!announce ')) {
            const match = raw.slice(10).trim().match(/^(\d{15,22})\s+([^|]+)\s*\|\s*([\s\S]+)$/);
            if (!match) {
                return message.reply('❌ الاستخدام: `!announce <channel_id> <العنوان> | <نص الإعلان>`');
            }
            const [, chId, title, content] = match;
            try {
                const channel = await client.channels.fetch(chId);
                if (!channel?.isTextBased?.()) {
                    return message.reply('❌ القناة المحددة غير موجودة أو ليست نصية.');
                }
                const announceEmbed = new EmbedBuilder()
                    .setTitle(`📢 ${title.trim()}`)
                    .setColor(0x8b5cf6)
                    .setDescription(content.trim())
                    .setFooter({ text: 'إدارة 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 الرسمية' })
                    .setTimestamp();

                await channel.send({ embeds: [announceEmbed] });
                return message.reply(`✅ تم نشر الإعلان بنجاح في <#${chId}>.`);
            } catch (err) {
                return message.reply(`❌ فشل نشر الإعلان: ${err.message}`);
            }
        }

        // Command: !backup
        if (raw === '!backup' || raw === 'نسخة' || raw === 'باك اب') {
            await message.channel.sendTyping().catch(() => {});
            try {
                const filesToSend = [];
                if (existsSync(DATA_DIR)) {
                    for (const f of readdirSync(DATA_DIR)) {
                        if (f.endsWith('.db') || f.endsWith('.sqlite') || f.endsWith('.json')) {
                            filesToSend.push(join(DATA_DIR, f));
                        }
                    }
                }
                if (filesToSend.length === 0) {
                    return message.reply('⚠️ لم يتم العثور على قواعد بيانات حالياً.');
                }

                await message.reply({
                    content: `📦 **نسخة احتياطية لقواعد البيانات (${filesToSend.length} ملفات):**`,
                    files: filesToSend.slice(0, 10), // Discord allows up to 10 files per message
                });
                return;
            } catch (err) {
                return message.reply(`❌ فشل إرسال النسخة الاحتياطية: ${err.message}`);
            }
        }

        // Command: !config
        if (raw === '!config' || raw === 'اعدادات') {
            const configEmbed = new EmbedBuilder()
                .setTitle('⚙️ إعدادات المتغيرات الحالية')
                .setColor(0x38bdf8)
                .addFields(
                    { name: '🏰 السيرفر (GUILD_ID)', value: process.env.GUILD_ID || '—', inline: true },
                    { name: '👑 الأونرز (OWNER_IDS)', value: process.env.OWNER_IDS || '—', inline: true },
                    { name: '📋 قناة اللوجات', value: process.env.SECURITY_LOG_CHANNEL_ID ? `<#${process.env.SECURITY_LOG_CHANNEL_ID}>` : '—', inline: true },
                    { name: '🎫 فئة التذاكر', value: process.env.TICKET_CATEGORY_ID ? `<#${process.env.TICKET_CATEGORY_ID}>` : '—', inline: true },
                    { name: '🎫 بانل التذاكر', value: process.env.TICKET_PANEL_CHANNEL_ID ? `<#${process.env.TICKET_PANEL_CHANNEL_ID}>` : '—', inline: true },
                    { name: '💡 قناة الاقتراحات', value: '1558936205146587216 (<#1558936205146587216>)', inline: true },
                    { name: '✅ قناة التحقق', value: process.env.VERIFY_CHANNEL_ID ? `<#${process.env.VERIFY_CHANNEL_ID}>` : '—', inline: true },
                    { name: '👋 قناة الترحيب', value: process.env.WELCOME_CHANNEL_ID ? `<#${process.env.WELCOME_CHANNEL_ID}>` : '—', inline: true },
                    { name: '🎵 نظام الوسائط (Media)', value: process.env.MEDIA_ENABLED === 'true' ? '✅ مفعّل' : '⛔ معطّل', inline: true },
                )
                .setFooter({ text: 'TOKYO BOT Configuration Inspector' })
                .setTimestamp();

            return message.reply({ embeds: [configEmbed] }).catch(() => {});
        }

        // ══════════════════════════════════════════
        // Verification Mode Switch
        // ══════════════════════════════════════════
        if (raw.startsWith('!verify ') || raw === '!verify') {
            const parts = raw.split(/\s+/);
            const modeChoice = parts[1]?.toLowerCase();
            const targetGuildId = process.env.GUILD_ID || '1558922310252109856';
            const vDb = openDb(join(DATA_DIR, 'verification.db'));

            if (!modeChoice) {
                const cur = vDb.prepare('SELECT captcha_enabled FROM verification_config WHERE guild_id = ?').get(targetGuildId);
                const isBtn = Number(cur?.captcha_enabled ?? 0) === 0;
                return message.reply(`ℹ️ وضع التحقق الحالي: **${isBtn ? 'زر فوري مباشر (Button 1-Click)' : 'عملية حسابية (Captcha Math)'}**.\nلتغيير الوضع: \`!verify button\` أو \`!verify captcha\``);
            }

            if (modeChoice === 'button' || modeChoice === 'زر') {
                vDb.prepare('UPDATE verification_config SET captcha_enabled = 0 WHERE guild_id = ?').run(targetGuildId);
                return message.reply('✅ تم ضبط التحقق على: **زر مباشر فوري بضغطة واحدة (بدون أسئلة حسابية)** 🎉');
            } else if (modeChoice === 'captcha' || modeChoice === 'حساب' || modeChoice === 'مسألة') {
                vDb.prepare('UPDATE verification_config SET captcha_enabled = 1 WHERE guild_id = ?').run(targetGuildId);
                return message.reply('🔒 تم ضبط التحقق على: **عملية حسابية (CAPTCHA Math)**.');
            } else {
                return message.reply('❌ الخيارات المتاحة: `!verify button` أو `!verify captcha`');
            }
        }

        // ══════════════════════════════════════════
        // Bot Whitelist Management
        // ══════════════════════════════════════════

        // Command: !whitelist <id> [note] or !allowbot <id> [note]
        if (raw.startsWith('!whitelist ') || raw.startsWith('!allowbot ')) {
            const parts = raw.replace(/^!(whitelist|allowbot)\s+/, '').trim().split(/\s+/);
            const botId = parts[0]?.replace(/[<@!>]/g, '');
            const note = parts.slice(1).join(' ') || 'Authorized via DM';
            const targetGuildId = process.env.GUILD_ID || '1558922310252109856';

            if (!botId || !/^\d{17,20}$/.test(botId)) {
                return message.reply('❌ يرجى كتابة ID البوت بشكل صحيح (17-20 رقماً).\nمثال: `!whitelist 810540985032900648`');
            }

            try {
                addBotWhitelist(secDb, targetGuildId, botId, `${message.author.tag}: ${note}`);
                const botUser = await client.users.fetch(botId).catch(() => null);
                const botName = botUser ? `**${botUser.tag}** (<@${botId}>)` : `<@${botId}> (\`${botId}\`)`;

                const embed = new EmbedBuilder()
                    .setTitle('✅ تم إضافة البوت إلى القائمة البيضاء (Whitelist)')
                    .setColor(0x22c55e)
                    .setDescription(`تم السماح للبوت ${botName} بالدخول للسيرفر دون طرد تلقائي.`)
                    .addFields(
                        { name: 'ID البوت', value: `\`${botId}\``, inline: true },
                        { name: 'الملاحظة', value: note, inline: true },
                        { name: 'السيرفر', value: `\`${targetGuildId}\``, inline: true }
                    )
                    .setFooter({ text: 'TOKYO BOT Security • Whitelist Manager' })
                    .setTimestamp();

                return message.reply({ embeds: [embed] });
            } catch (err) {
                return message.reply(`❌ فشل إضافة البوت: ${err.message}`);
            }
        }

        // Command: !unwhitelist <id> or !unallowbot <id>
        if (raw.startsWith('!unwhitelist ') || raw.startsWith('!unallowbot ')) {
            const botId = raw.replace(/^!(unwhitelist|unallowbot)\s+/, '').trim().replace(/[<@!>]/g, '');
            const targetGuildId = process.env.GUILD_ID || '1558922310252109856';

            if (!botId || !/^\d{17,20}$/.test(botId)) {
                return message.reply('❌ يرجى كتابة ID البوت بشكل صحيح.');
            }

            try {
                removeBotWhitelist(secDb, targetGuildId, botId);
                return message.reply(`🗑️ تم إزالة البوت \`${botId}\` من القائمة البيضاء. سيتم طرده إذا دخل السيرفر.`);
            } catch (err) {
                return message.reply(`❌ فشل إزالة البوت: ${err.message}`);
            }
        }

        // Command: !botlist or !whitelisted
        if (raw === '!botlist' || raw === '!whitelisted' || raw === 'البوتات') {
            const targetGuildId = process.env.GUILD_ID || '1558922310252109856';
            const list = listBotWhitelist(secDb, targetGuildId);
            const envBots = (process.env.BOT_WHITELIST_IDS || '')
                .split(',')
                .map(s => s.trim())
                .filter(Boolean);

            const lines = [];
            if (envBots.length > 0) {
                lines.push('**⚙️ من متغيرات البيئة (ENV):**');
                for (const bid of envBots) {
                    lines.push(`• <@${bid}> (\`${bid}\`)`);
                }
                lines.push('');
            }

            if (list.length > 0) {
                lines.push('**🗄️ من قاعدة البيانات المباشرة:**');
                for (const item of list) {
                    lines.push(`• <@${item.bot_id}> (\`${item.bot_id}\`) — أضيف في: \`${item.created_at}\``);
                }
            }

            if (lines.length === 0) {
                return message.reply('ℹ️ لا توجد بوتات مسجلة في القائمة البيضاء حالياً.');
            }

            const embed = new EmbedBuilder()
                .setTitle('🤖 قائمة البوتات المصرح بها (Whitelisted Bots)')
                .setColor(0x38bdf8)
                .setDescription(lines.join('\n'))
                .setFooter({ text: 'هذه البوتات يسمح لها بالبقاء في السيرفر دون طرد' })
                .setTimestamp();

            return message.reply({ embeds: [embed] });
        }

        // ══════════════════════════════════════════
        // Natural language: AI Executive Assistant
        // ══════════════════════════════════════════
        try {
            await message.channel.sendTyping().catch(() => {});
            const ownerSystemPrompt = `أنت 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋، بوت ديسكورد وخادم مجتمع وسيرفر 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬. اسمك 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋 فقط لا غير، ومالك السيرفر يتحدث معك عبر الخاص (DM).
أنت في كامل طاعتك واحترامك للمالك، وترد عليه بإيجاز واحترافية كخادم مخلص للسيرفر.
إذا طلب التحكم بالبوت أو معرفة أوامره أو إدارته، أرشده لأوامر الخاص المتاحة:
- !status : حالة البوت والسيرفر والذاكرة
- !config : مراجعة الإعدادات والقنوات
- !backup : تحميل نسخة احتياطية من قواعد البيانات
- !restart : إعادة تشغيل البوت
- !reload <موديل> : تحديث نظام بدون ريستارت
- !maintenance on/off : تفعيل أو إلغاء وضع الصيانة
- !say / !announce : إرسال رسائل أو إعلانات رسمية
- !eval / !exec : أدوات المطور المتقدم
أجب مباشرة عن سؤاله باللغة العربية.`;

            const reply = await askAI(raw, message.author.username, {
                systemPrompt: ownerSystemPrompt,
                max_tokens: 650,
            });
            if (reply) {
                const aiEmbed = new EmbedBuilder()
                    .setTitle('🤖 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋 — خادم السيرفر والمالك')
                    .setColor(0x8b5cf6)
                    .setDescription(reply)
                    .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋' })
                    .setTimestamp();

                return message.reply({ embeds: [aiEmbed] }).catch(() => {});
            }
        } catch (aiErr) {
            console.error('[Owner-DM] AI Error:', aiErr?.message ?? aiErr);
        }

        return message.reply('❓ لم أفهم الأمر. اكتب `!help` لعرض قائمة أوامر التحكم الكاملة بالبوت.').catch(() => {});
    });

    console.log('  └─ 👑 Loaded Owner DM Control cog (!status, !eval, !exec, !restart, !backup, etc.)');
}
