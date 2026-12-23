// ════════════════════════════════════════════════════════════════
//  🎫 at-tickets-setup.mjs — 𝓐𝓣 𝓒𝓞𝓜𝓜𝓤𝓝𝓘𝓣𝓨 tickets panel setup
//  1) ينشئ روم "🎫│افتح-تذكرة" داخل كاتيجوري 🎫│التذاكر (لو مش موجود)
//  2) يضبط tickets.sqlite: قناة البانل = الروم الجديد
//  3) ينشر بانل التذاكر (embed + قائمة منسدلة) في الروم
//  Idempotent: آمن للتشغيل أكثر من مرة.
// ════════════════════════════════════════════════════════════════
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
    ActionRowBuilder,
} from 'discord.js';

import { initTicketsSchema, setTicketsConfig, getTicketsConfig } from '../lib/tickets-db.js';
import { buildPanelEmbed, buildPanelSelectMenu } from '../lib/tickets.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
dotenv.config({ path: join(ROOT, '.env') });
try { process.chdir(ROOT); } catch {}

const TOKEN = process.env.DISCORD_TOKEN || '';
const GUILD_ID = process.env.GUILD_ID || '1558922310252109856';
const TICKET_CATEGORY_ID = process.env.TICKET_CATEGORY_ID || '1558924466954969098';   // 🎫│التذاكر
const LOG_CHANNEL_ID = process.env.TICKET_LOG_CHANNEL_ID || '1558936639731015763';     // 📋│اللوجات
const STAFF_ROLE_ID = (process.env.TICKET_STAFF_ROLE_IDS || '').split(',')[0].trim() || '1558925206863610068';       // 🛡️ | Executive
const PANEL_CHANNEL_NAME = '🎫│افتح-تذكرة';

function dataDir() {
    return resolveDataDir();
}

function seedTicketsDb(panelChannelId) {
    console.log('\n🗄️  ضبط tickets.sqlite ...');
    const dir = dataDir();
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const db = new Database(join(dir, 'tickets.sqlite'));
    try {
        initTicketsSchema(db);
        const cfg = getTicketsConfig(db, GUILD_ID);
        setTicketsConfig(db, GUILD_ID, {
            panel_channel_id:    panelChannelId,
            log_channel_id:      cfg?.log_channel_id ?? LOG_CHANNEL_ID,
            category_id:         cfg?.category_id ?? TICKET_CATEGORY_ID,
            staff_role_id:       cfg?.staff_role_id ?? STAFF_ROLE_ID,
            max_active_per_user: cfg?.max_active_per_user ?? 1,
        });
        const row = getTicketsConfig(db, GUILD_ID);
        console.log(`  ✅ panel=${row.panel_channel_id}, log=${row.log_channel_id}, category=${row.category_id}, staff=${row.staff_role_id}, max=${row.max_active_per_user}`);
        return row;
    } finally {
        db.close();
    }
}

async function ensurePanelChannel(guild) {
    const existing = guild.channels.cache.find(
        (ch) => ch.type === ChannelType.GuildText && ch.name === PANEL_CHANNEL_NAME
    );
    if (existing) {
        console.log(`  ⏭️  الروم موجود بالفعل: ${existing.name} (${existing.id})`);
        return existing;
    }
    const created = await guild.channels.create({
        name: PANEL_CHANNEL_NAME,
        type: ChannelType.GuildText,
        parent: TICKET_CATEGORY_ID,
        topic: 'اختر نوع التذكرة من القائمة بالأسفل لفتح تذكرة — الطاقم هيوصل معاك في روم خاص.',
        reason: 'AT tickets panel channel',
    });
    console.log(`  ✅ تم إنشاء الروم: ${created.name} (${created.id})`);
    return created;
}

async function postPanel(channel) {
    const msgs = await channel.messages.fetch({ limit: 10 }).catch(() => []);
    const exists = msgs.some((m) =>
        m.embeds?.some((e) => (e.title || '').includes('نظام التذاكر'))
    );
    if (exists) {
        console.log(`  ⏭️  بانل التذاكر موجود بالفعل في <#${channel.id}>`);
        return;
    }
    const embed = buildPanelEmbed({ guildName: '𝓐𝓣 𝓒𝓞𝓜𝓜𝓤𝓝𝓘𝓣𝓨' });
    const row = new ActionRowBuilder().addComponents(buildPanelSelectMenu());
    await channel.send({ embeds: [embed], components: [row] });
    console.log(`  ✅ تم نشر بانل التذاكر في <#${channel.id}>`);
}

async function main() {
    if (!TOKEN) { console.error('❌ DISCORD_TOKEN غير موجود'); process.exit(1); }

    const client = new Client({ intents: [GatewayIntentBits.Guilds] });
    client.once('clientReady', async () => {
        try {
            const guild = await client.guilds.fetch(GUILD_ID);
            console.log('\n📁 تجهيز روم التذاكر ...');
            const panelChannel = await ensurePanelChannel(guild);

            const cfg = seedTicketsDb(panelChannel.id);
            await postPanel(panelChannel);

            console.log('\n🆔 PANEL_CHANNEL_ID=' + panelChannel.id);
            console.log('✅ تم الانتهاء — الروم جاهز لفتح التذاكر.');
            process.stdout.write('__PANEL_ID__' + panelChannel.id + '\n');
        } finally {
            await client.destroy();
            process.exit(0);
        }
    });
    await client.login(TOKEN);
}

main().catch((e) => { console.error(e); process.exit(1); });