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
dotenv.config({ path: join(ROOT, '.env') });
try { process.chdir(ROOT); } catch {}

const TOKEN  = process.env.DISCORD_TOKEN || '';
const GUILD  = process.env.GUILD_ID || '1558922310252109856';

// IDs من الإنشاء اللي حصل
const IDS = {
    rules:         '1558929033985659105',
    verify:        '1558929035533353051',
    suggestions:   '1558929037068603534',
    welcome:       '1558929038460981420',
    logs:          '1558929039744303134',
    commands:      '1558929041833201665',
    verifiedRole:  process.env.VERIFIED_ROLE_ID   || '1539284354801471598',
    unverifiedRole:process.env.UNVERIFIED_ROLE_ID || '1539284350053654558',
};

const TICKET = {
    categoryName: '🎫│التذاكر',
    panelChannel: IDS.commands,
    logChannel:   IDS.logs,
    staffRole:    (process.env.TICKET_STAFF_ROLE_IDS || '').split(',')[0].trim() || '1558925206863610068',
};
const STAFF_ROLE_IDS = [
    '1539276010309161052',
    '1539275993859104818',
    '1539275989534769303',
    '1539276006492209284',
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

function seedDatabases() {
    console.log('\n🗄️  تهيئة قواعد البيانات...');
    {
        const db = openDb('verification.db');
        initVerificationSchema(db);
        setVerificationConfig(db, GUILD, {
            enabled:         true,
            role_id:         IDS.verifiedRole,
            captcha_enabled: false,
            age_limit_days:  0,
            log_channel_id:  IDS.logs,
        });
        db.close();
        console.log(`  ✅ verification.db → enabled, role=${IDS.verifiedRole}, log=${IDS.logs}`);
    }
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
💬 وشارك الكلام في <#1558929032601534576>

نتمنى لك وقتًا ممتعًا معنا!`;
        db.prepare(`
            INSERT INTO welcome (guild_id, channel, desc, thumbnail)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(guild_id) DO UPDATE SET
                channel = excluded.channel, desc = excluded.desc, thumbnail = excluded.thumbnail
        `).run(GUILD, IDS.welcome, desc, 'https://i.pinimg.com/736x/cc/10/2d/cc102d78ec833b13a053f601c6fff3d7.jpg');
        db.close();
        console.log(`  ✅ welcome.db → channel=${IDS.welcome}`);
    }
}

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
    return new EmbedBuilder().setTitle('🔓 تحقق من هويتك').setColor(COLOR).setDescription('اضغط زر **التحقق** بالأسفل لتأخذ رتبة **Verified** وتفتح باقي السيرفر ✅').setFooter({ text: FOOTER });
}
function verifyRow() {
    return new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('verify_open').setLabel('✅ اضغط للتحقق').setStyle(ButtonStyle.Success));
}
function suggestionsEmbed() {
    return new EmbedBuilder().setTitle('💡 نظام الاقتراحات').setColor(COLOR).setDescription('عندك فكرة تطوّر السيرفر؟ شاركنا! 🚀\n\nافتح الأمر `/tokyo` ← اضغط زر **💡 اقتراح**').setFooter({ text: FOOTER });
}
function ticketPanelPayload() {
    return {
        embeds: [buildPanelEmbed({ guildName: '𝓐𝓣 𝓒𝓞𝓜𝓜𝓤𝓝𝓘𝓣𝓨' })],
        components: [new ActionRowBuilder().addComponents(buildPanelSelectMenu())],
    };
}

async function postPanels(client) {
    console.log('\n📮 نشر البانيلات...');
    const jobs = [
        { id: IDS.rules, label: '📜│القوانين', payload: { embeds: [rulesEmbed()] }, marker: 'قوانين سيرفر' },
        { id: IDS.verify, label: '✅│التحقق', payload: { embeds: [verifyEmbed()], components: [verifyRow()] }, marker: 'تحقق من هويتك' },
        { id: IDS.suggestions, label: '💡│الاقتراحات', payload: { embeds: [suggestionsEmbed()] }, marker: 'نظام الاقتراحات' },
        { id: IDS.commands, label: '🎫 بانل التذاكر', payload: ticketPanelPayload(), marker: 'نظام التذاكر' },
    ];
    for (const job of jobs) {
        try {
            const channel = await client.channels.fetch(job.id);
            if (!channel?.isTextBased?.()) continue;
            const msgs = await channel.messages.fetch({ limit: 10 });
            const exists = msgs.some(m => m.embeds.some(e => (e.title || '').includes(job.marker)));
            if (exists) { console.log(`  ⏭️  ${job.label}: موجود`); continue; }
            await channel.send(job.payload);
            console.log(`  ✅ ${job.label}: تم النشر`);
        } catch (err) { console.log(`  ❌ ${job.label}: ${err.message}`); }
    }
}

async function main() {
    if (!TOKEN) { console.error('❌ TOKEN'); process.exit(1); }
    seedDatabases();
    const client = new Client({ intents: [GatewayIntentBits.Guilds] });
    client.once('clientReady', async () => {
        try {
            const guild = client.guilds.cache.get(GUILD) || await client.guilds.fetch(GUILD);
            seedTickets('1558924466954969098');
            await postPanels(client);
        } finally {
            await client.destroy();
            process.exit(0);
        }
    });
    await client.login(TOKEN);
}
main().catch(e => { console.error(e); process.exit(1); });
