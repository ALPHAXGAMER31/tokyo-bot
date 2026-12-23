// ═══════════════════════════════════════════════════════════════
//  🧰  AT Setup — تهيئة السيرفر لبوت AT
//
//  - يضبط إعدادات التحقق (verification.db) للسيرفر
//  - يضبط قناة الاقتراحات (suggestions.db)
//  - يضبط قناة الترحيب (welcome.db)
//  - يسجّل دخول بالبوت وينشر البانيلات:
//        📜│القوانين      → بانيل القوانين
//        ✅│التحقق        → بانيل التحقق + زر verify_open
//        💡│الاقتراحات    → بانيل شرح الاقتراحات
//
//  التشغيل (من فولدر المشروع):
//        node scripts/at-setup.mjs
// ═══════════════════════════════════════════════════════════════

import dotenv from 'dotenv';
import Database from 'better-sqlite3';
import { existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDataDir } from '../lib/data-dir.js';
import {
    Client,
    GatewayIntentBits,
    ChannelType,
    PermissionFlagsBits,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
} from 'discord.js';

import { initVerificationSchema, setVerificationConfig } from '../lib/verification-db.js';
import { initSuggestionsSchema, setSuggestionsConfig } from '../lib/suggestions-db.js';
import { initWelcomeSchema, setWelcomeConfig } from '../lib/welcome-db.js';
import { initTicketsSchema, setTicketsConfig } from '../lib/tickets-db.js';
import { buildPanelEmbed, buildPanelSelectMenu } from '../lib/tickets.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// نتأكد إننا شغالين من فولدر المشروع وبنقرأ .env بتاعه
dotenv.config({ path: join(ROOT, '.env') });
try { process.chdir(ROOT); } catch {}

const TOKEN  = process.env.DISCORD_TOKEN || '';
const GUILD  = process.env.GUILD_ID || '1558922310252109856';

// ── IDs السيرفر ──
const IDS = {
    rules:         process.env.RULES_CHANNEL_ID       || '1558935240599277588', // 📜│rules
    verify:        process.env.VERIFY_CHANNEL_ID      || '1558935574050639872', // ✅│verify
    suggestions:   process.env.SUGGESTIONS_CHANNEL_ID || '1558936205146587216', // 💡│suggestions
    welcome:       process.env.WELCOME_CHANNEL_ID     || '1558935653478039592', // 👋│welcome
    logs:          process.env.SECURITY_LOG_CHANNEL_ID || '1558936639731015763', // 📋│logs
    commands:      process.env.COMMAND_CHANNEL_ID     || '1558936639731015763', // (ميزة صامتة)
    general:       process.env.GENERAL_CHANNEL_ID     || '1558935780557066240', // 💬│general
    verifiedRole:  process.env.VERIFIED_ROLE_ID   || '1558925386786799687',
    unverifiedRole:process.env.UNVERIFIED_ROLE_ID || '1558925400384733264',
};

// ── إعداد نظام التذاكر ──
const TICKET = {
    categoryName: '🎫│التذاكر',            // الكاتيجوري اللي بتُفتح جواه رومات التذاكر (مخفي عن الأعضاء)
    panelChannel: IDS.commands,            // 🤖│أوامر-البوت — مكان بانل التذاكر
    logChannel:   IDS.logs,                // 📋│اللوجات — نسخ/سجلات التذاكر
    staffRole:    (process.env.TICKET_STAFF_ROLE_IDS || '').split(',')[0].trim() || '1558925206863610068', // 🛡️ Executive
};
const STAFF_ROLE_IDS = [
    '1539276010309161052', // 🛡️ | Executive
        '1539275993859104818', // ⚔️ | Senior Moderator
    '1539275989534769303', // 🤝 | Helper
    '1539276006492209284', // 💎 | Manager
];

const COLOR = 0x8b5cf6;
const FOOTER = '𝓐𝓣 𝓒𝓞𝓜𝓜𝓤𝓝𝓘𝓣𝓨 • iam.alpha';

function dataDir() {
    return resolveDataDir();
}
function openDb(file) {
    const dir = dataDir();
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    return new Database(join(dir, file));
}

// ════════════════════════════════════════════════
//  1) تهيئة قواعد البيانات
// ════════════════════════════════════════════════
function seedDatabases() {
    console.log('\n🗄️  تهيئة قواعد البيانات...');

    // ── التحقق ──
    {
        const db = openDb('verification.db');
        initVerificationSchema(db);
        setVerificationConfig(db, GUILD, {
            enabled:         true,
            role_id:         IDS.verifiedRole,
            captcha_enabled: false,          // زر فقط (بدون CAPTCHA)
            age_limit_days:  0,
            log_channel_id:  IDS.logs,
        });
        db.close();
        console.log(`  ✅ verification.db → enabled, role=${IDS.verifiedRole}, log=${IDS.logs}`);
    }

    // ── الاقتراحات ──
    {
        const db = openDb('suggestions.sqlite');
        initSuggestionsSchema(db);
        setSuggestionsConfig(db, GUILD, {
            channel_id:      IDS.suggestions,
            allow_self_vote: 0,
        });
        db.close();
        console.log(`  ✅ suggestions.sqlite → channel=${IDS.suggestions}`);
    }

    // ── الترحيب ──
    {
        const db = openDb('welcome.db');
        db.exec(`
            CREATE TABLE IF NOT EXISTS welcome (
                guild_id TEXT PRIMARY KEY,
                channel TEXT, imgchannel TEXT, desc TEXT, image TEXT, thumbnail TEXT
            )
        `);
        const desc =
`╭━━━━━━━━━━━━━━━━━━━━╮
        🎉 WELCOME ?mention!
╰━━━━━━━━━━━━━━━━━━━━╯

مرحبًا بك في سيرفر **?server** 🤍

أنت العضو رقم **?rank** عندنا 🎊

📜 اقرأ القوانين في <#${IDS.rules}>
💬 وشارك الكلام في <#${IDS.general}>

نتمنى لك وقتًا ممتعًا معنا!`;
        db.prepare(`
            INSERT INTO welcome (guild_id, channel, desc, thumbnail)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(guild_id) DO UPDATE SET
                channel = excluded.channel, desc = excluded.desc, thumbnail = excluded.thumbnail
        `).run(GUILD, IDS.welcome, desc, 'https://i.pinimg.com/736x/cc/10/2d/cc102d78ec833b13a053f601c6fff3d7.jpg');

        // ✅ الإعدادات الفعلية اللي بيقراها welcome.js (جدول welcome_config)
        initWelcomeSchema(db);
        setWelcomeConfig(db, GUILD, {
            enabled: true,
            welcome_channel_id: IDS.welcome,
            welcome_message: desc,
            image_enabled: true,
            image_url: 'https://i.pinimg.com/736x/cc/10/2d/cc102d78ec833b13a053f601c6fff3d7.jpg',
        });

        db.close();
        console.log(`  ✅ welcome.db → channel=${IDS.welcome} (config enabled)`);
    }
}

// ════════════════════════════════════════════════
//  1.b) تهيئة نظام التذاكر (يتطلب كاتيجوري)
// ════════════════════════════════════════════════
function seedTickets(categoryId) {
    const db = openDb('tickets.sqlite');
    try {
        initTicketsSchema(db);
        setTicketsConfig(db, GUILD, {
            panel_channel_id:    TICKET.panelChannel,
            log_channel_id:      TICKET.logChannel,
            category_id:         categoryId,
            staff_role_id:       TICKET.staffRole,
            max_active_per_user: 1,
        });
    } finally {
        db.close();
    }
    console.log(`  ✅ tickets.sqlite → category=${categoryId}, panel=${TICKET.panelChannel}`);
}

// يتأكد إن كاتيجوري التذاكر موجود، ولو مش موجود ينشئه (مخفي عن @everyone)
async function ensureTicketCategory(client, guild) {
    const existing = guild.channels.cache.find(
        (c) => c.type === ChannelType.GuildCategory && c.name === TICKET.categoryName,
    );
    if (existing) { console.log(`  ⏭️  كاتيجوري ${TICKET.categoryName}: موجود بالفعل`); return existing.id; }

    const overwrites = [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels] },
        ...STAFF_ROLE_IDS.filter((id) => guild.roles.cache.has(id))
            .map((id) => ({ id, allow: [PermissionFlagsBits.ViewChannel] })),
    ];
    const created = await guild.channels.create({
        name: TICKET.categoryName,
        type: ChannelType.GuildCategory,
        permissionOverwrites: overwrites,
        reason: 'AT setup: ticket category',
    });
    console.log(`  ✅ كاتيجوري ${TICKET.categoryName}: تم إنشاؤه (${created.id})`);
    return created.id;
}

// ════════════════════════════════════════════════
//  2) البانيلات
// ════════════════════════════════════════════════
function rulesEmbed() {
    return new EmbedBuilder()
        .setTitle('📜 قوانين سيرفر 𝓐𝓣 𝓒𝓞𝓜𝓜𝓤𝓝𝓘𝓣𝓨')
        .setColor(COLOR)
        .setDescription(
            '**مرحبًا بك 👋 — من فضلك اقرأ القوانين واتّبعها عشان الكل يبقى مرتاح:**\n\n' +
            '**1)** احترم كل الأعضاء 🤝 — ممنوع السب أو الإساءة أو التنمّر.\n\n' +
            '**2)** ممنوع أي محتوى مخالف 🚫 (إباحي / عنف / كراهية / مخالف لقوانين ديسكورد).\n\n' +
            '**3)** ممنوع السبام والإعلانات 🚯 — ما ترسلش روابط أو دعوات بدون إذن الإدارة.\n\n' +
            '**4)** ممنوع منشن @everyone أو @here 📣 إلا بالإذن.\n\n' +
            '**5)** اكتب في الروم المناسب 💬 — لكل روم موضوعه.\n\n' +
            '**6)** احترم قرارات الإدارة 👮 — الإدارة لها الحق في اتخاذ الإجراء المناسب.\n\n' +
            '> بالانضمام للسيرفر إنت موافق على القوانين ✅'
        )
        .setFooter({ text: FOOTER })
        .setTimestamp();
}

function verifyEmbed() {
    return new EmbedBuilder()
        .setTitle('🔓 تحقق من هويتك')
        .setColor(COLOR)
        .setDescription('اضغط زر **التحقق** بالأسفل لتأخذ رتبة **Verified** وتفتح باقي السيرفر ✅')
        .setFooter({ text: FOOTER });
}
function verifyRow() {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('verify_open').setLabel('✅ اضغط للتحقق').setStyle(ButtonStyle.Success),
    );
}

function suggestionsEmbed() {
    return new EmbedBuilder()
        .setTitle('💡 نظام الاقتراحات')
        .setColor(COLOR)
        .setDescription(
            'عندك فكرة تطوّر السيرفر؟ شاركنا! 🚀\n\n' +
            '**إزاي تقترح؟**\n' +
            'افتح الأمر `/tokyo` ← اضغط زر **💡 اقتراح** ← اكتب اقتراحك.\n\n' +
            '**إزاي تصوّت؟**\n' +
            'كل اقتراح بيطلع برسالة مستقلة فيها أزرار:\n' +
            '👍 موافق · 👎 غير موافق · 🤷 محايد\n\n' +
            '> الاقتراحات بتتراجع من الإدارة وبيتم الرد عليها ✅'
        )
        .setFooter({ text: FOOTER });
}

function ticketPanelPayload() {
    return {
        embeds: [buildPanelEmbed({ guildName: '𝓐𝓣 𝓒𝓞𝓜𝓜𝓤𝓝𝓘𝓣𝓨' })],
        components: [new ActionRowBuilder().addComponents(buildPanelSelectMenu())],
    };
}

// ════════════════════════════════════════════════
//  3) تسجيل الدخول + نشر البانيلات
// ════════════════════════════════════════════════
async function postPanels(client) {
    console.log('\n📮 نشر البانيلات...');
    const jobs = [
        { id: IDS.rules,       label: '📜│القوانين',   payload: { embeds: [rulesEmbed()] },                 marker: 'قوانين سيرفر' },
        { id: IDS.suggestions, label: '💡│الاقتراحات', payload: { embeds: [suggestionsEmbed()] },           marker: 'نظام الاقتراحات' },
    ];
    // ملاحظة: بانل التحقق وبانل التذاكر بيضبطهم/بينشروهم من at-setup-final.mjs — اتشالوا من هنا لتجنب التكرار.

    for (const job of jobs) {
        try {
            const channel = await client.channels.fetch(job.id);
            if (!channel?.isTextBased?.()) { console.log(`  ⚠️  ${job.label}: مش قناة نصية`); continue; }

            // امنع التكرار: لو البانيل موجود بالأساس، ما تعيدش النشر
            const recent = await channel.messages.fetch({ limit: 30 }).catch(() => null);
            const exists = recent?.some(m =>
                m.author.id === client.user.id &&
                m.embeds.some(e => (e.title || '').includes(job.marker)),
            );
            if (exists) { console.log(`  ⏭️  ${job.label}: البانيل موجود بالفعل — تم التخطي`); continue; }

            await channel.send(job.payload);
            console.log(`  ✅ ${job.label}: تم نشر البانيل`);
        } catch (err) {
            console.log(`  ❌ ${job.label}: ${err.message}`);
        }
    }
}

async function main() {
    if (!TOKEN) { console.error('❌ DISCORD_TOKEN غير موجود في .env'); process.exit(1); }

    seedDatabases();

    const client = new Client({ intents: [GatewayIntentBits.Guilds] });
    client.once('clientReady', async () => {
        try {
            console.log(`\n🤖 اتصل كـ ${client.user.tag}`);
            const guild = client.guilds.cache.get(GUILD) || await client.guilds.fetch(GUILD).catch(() => null);
            if (guild) {
                console.log('\n🎫 التذاكر: الـ config والكاتيجوري مضبوطين من at-setup-final.mjs — تخطي');
            } else {
                console.log(`⚠️ مش لاقي السيرفر ${GUILD}؛ تم تخطي إعداد التذاكر.`);
            }
            await postPanels(client);
        } finally {
            console.log('\n🏁 خلص الإعداد.');
            await client.destroy();
            process.exit(0);
        }
    });
    client.on('error', (e) => console.error('Discord error:', e?.message || e));

    await client.login(TOKEN);
}

await main().catch((err) => { console.error('❌ فشل الإعداد:', err); process.exit(1); });
