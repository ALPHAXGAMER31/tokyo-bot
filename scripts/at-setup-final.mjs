// ════════════════════════════════════════════════════════════════
//  ✅ at-setup-final.mjs — 𝓐𝓣 𝓒𝓞𝓜𝓜𝓤𝓝𝓘𝓣𝓨 one-shot reconcile + verify
//   - Reconciles verification / security / tickets / logger configs
//     so every log lands in 📋│اللوجات (1558936639731015763).
//   - Refreshes the verification panel (✅│التحقق) with the button.
//   - Refreshes the ticket panel (🎫│افتح-تذكرة) with a real button.
//   - NEVER creates a channel.
//  Idempotent — safe to run repeatedly.
// ════════════════════════════════════════════════════════════════
import dotenv from 'dotenv';
import { existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDataDir } from '../lib/data-dir.js';
import {
    Client,
    GatewayIntentBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
} from 'discord.js';

import { openDb } from '../lib/db-common.js';
import { initVerificationSchema, setVerificationConfig, getVerificationConfig } from '../lib/verification-db.js';
import { initTicketsSchema, setTicketsConfig, getTicketsConfig } from '../lib/tickets-db.js';
import { buildPanelEmbed, buildPanelSelectMenu, buildPanelOpenButton } from '../lib/tickets.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
dotenv.config({ path: join(ROOT, '.env') });
try { process.chdir(ROOT); } catch {}

const TOKEN = process.env.DISCORD_TOKEN || '';
const GUILD_ID = process.env.GUILD_ID || '1558922310252109856';

const VERIFY_CHANNEL_ID     = process.env.VERIFY_CHANNEL_ID || '1558935574050639872';       // ✅│التحقق
const VERIFIED_ROLE_ID      = process.env.VERIFIED_ROLE_ID || '1558925386786799687';        // ✅ | Verified
const UNVERIFIED_ROLE_ID    = process.env.UNVERIFIED_ROLE_ID || '1558925400384733264';      // ❌ | Unverified
const LOG_CHANNEL_ID        = process.env.SECURITY_LOG_CHANNEL_ID || '1558936639731015763'; // 📋│اللوجات
const TICKET_PANEL_CHANNEL  = process.env.TICKET_PANEL_CHANNEL_ID || '1559297252634402846'; // 🎫│افتح-تذكرة
const TICKET_CATEGORY_ID    = process.env.TICKET_CATEGORY_ID || '1558924466954969098';      // 🎫│التذاكر
const TICKET_STAFF_ROLE_ID  = (process.env.TICKET_STAFF_ROLE_IDS || '').split(',')[0].trim() || '1558925206863610068';    // 🛡️ | Executive

const COLOR = 0x8b5cf6;
const FOOTER = '𝓐𝓣 𝓒𝓞𝓜𝓜𝓤𝓝𝓘𝓣𝓨 • iam.alpha';

const dataDir = resolveDataDir();

const results = [];
function ok(msg)   { results.push('✅ ' + msg); console.log('  ✅ ' + msg); }
function warn(msg) { results.push('⚠️ ' + msg); console.log('  ⚠️ ' + msg); }

// ── 1) Databases ───────────────────────────────────────────────
function seedDatabases() {
    console.log('\n🗄️  ضبط قواعد البيانات ...');
    if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });

    // verification
    {
        const db = openDb(join(dataDir, 'verification.db'));
        initVerificationSchema(db);
        setVerificationConfig(db, GUILD_ID, {
            enabled: 1,
            role_id: VERIFIED_ROLE_ID,
            captcha_enabled: 0,     // وضع الزر المباشر
            age_limit_days: 0,
            log_channel_id: LOG_CHANNEL_ID,
        });
        const row = getVerificationConfig(db, GUILD_ID);
        ok(`verification: enabled=${row.enabled} role=${row.role_id} captcha=${row.captcha_enabled} log=${row.log_channel_id}`);
        db.close();
    }

    // security settings (protection ON + verification button)
    {
        const db = openDb(join(dataDir, 'security.db'));
        try {
            db.prepare(`
                INSERT INTO settings (guild_id, anti_nuke, anti_raid, anti_mass_mention,
                    verification, verification_type, verify_channel, verified_role, unverified_role,
                    log_channel, nuke_punishments, raid_punishment, raid_lock_channels)
                VALUES (?, 1, 1, 1, 1, 'button', ?, ?, ?, ?, '{}', 'kick', 1)
                ON CONFLICT(guild_id) DO UPDATE SET
                    anti_nuke=1, anti_raid=1, anti_mass_mention=1,
                    verification=1, verification_type='button',
                    verify_channel=excluded.verify_channel,
                    verified_role=excluded.verified_role,
                    unverified_role=excluded.unverified_role,
                    log_channel=excluded.log_channel,
                    raid_lock_channels=1
            `).run(GUILD_ID, VERIFY_CHANNEL_ID, VERIFIED_ROLE_ID, UNVERIFIED_ROLE_ID, LOG_CHANNEL_ID);
            const s = db.prepare('SELECT * FROM settings WHERE guild_id=?').get(GUILD_ID);
            ok(`security: anti_nuke=${s.anti_nuke} anti_raid=${s.anti_raid} anti_mass_mention=${s.anti_mass_mention} verification=${s.verification}/${s.verification_type} log=${s.log_channel}`);
        } finally { db.close(); }
    }

    // tickets
    {
        const db = openDb(join(dataDir, 'tickets.sqlite'));
        initTicketsSchema(db);
        setTicketsConfig(db, GUILD_ID, {
            panel_channel_id: TICKET_PANEL_CHANNEL,
            log_channel_id: LOG_CHANNEL_ID,
            category_id: TICKET_CATEGORY_ID,
            staff_role_id: TICKET_STAFF_ROLE_ID,
            max_active_per_user: 1,
        });
        const row = getTicketsConfig(db, GUILD_ID);
        ok(`tickets: panel=${row.panel_channel_id} log=${row.log_channel_id} category=${row.category_id} staff=${row.staff_role_id} max=${row.max_active_per_user}`);
        db.close();
    }

    // logger
    {
        const db = openDb(join(dataDir, 'logger.db'));
        try {
            db.prepare(`CREATE TABLE IF NOT EXISTS log_settings (guild_id TEXT PRIMARY KEY, channel_id TEXT)`).run();
            db.prepare(`INSERT INTO log_settings (guild_id, channel_id) VALUES (?, ?)
                        ON CONFLICT(guild_id) DO UPDATE SET channel_id=excluded.channel_id`)
              .run(GUILD_ID, LOG_CHANNEL_ID);
            ok(`logger: channel=${LOG_CHANNEL_ID}`);
        } finally { db.close(); }
    }

    // private categories log
    {
        const db = openDb(join(dataDir, 'private_categories.db'));
        try {
            db.prepare(`INSERT INTO private_config (guild_id, log_channel_id) VALUES (?, ?)
                        ON CONFLICT(guild_id) DO UPDATE SET log_channel_id=excluded.log_channel_id`)
              .run(GUILD_ID, LOG_CHANNEL_ID);
            ok(`private_categories log=${LOG_CHANNEL_ID}`);
        } finally { db.close(); }
    }
}

// ── 2) Discord panels ──────────────────────────────────────────
function verifyEmbed() {
    return new EmbedBuilder()
        .setTitle('🔓 تحقق من هويتك')
        .setColor(COLOR)
        .setDescription(
            'مرحبًا بك في **𝓐𝓣 𝓒𝓞𝓜𝓜𝓤𝓝𝓘𝓣𝓨** 👋\n\n' +
            'اضغط زر **التحقق** بالأسفل لتأخذ رتبة **Verified** وتفتح باقي السيرفر ✅\n\n' +
            '> لو ظهرت لك أي مشكلة تواصل مع الإدارة 📩'
        )
        .setFooter({ text: FOOTER })
        .setTimestamp();
}

function verifyRows() {
    return [
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('verify_open')
                .setLabel('✅ اضغط للتحقق')
                .setStyle(ButtonStyle.Success),
        ),
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('verify_terms')
                .setLabel('📜 الشروط')
                .setStyle(ButtonStyle.Secondary),
        ),
    ];
}

async function refreshVerifyPanel(guild) {
    console.log('\n📮 تحديث بانل التحقق ...');
    const ch = await guild.channels.fetch(VERIFY_CHANNEL_ID).catch(() => null);
    if (!ch?.isTextBased?.()) { warn(`قناة التحقق ${VERIFY_CHANNEL_ID} غير موجودة`); return; }

    const msgs = await ch.messages.fetch({ limit: 25 }).catch(() => []);
    let existing = msgs.find((m) => m.embeds?.some((e) => (e.title || '').includes('تحقق من هويتك')));
    if (existing && existing.author?.id !== guild.client.user.id) {
        await existing.delete().catch(() => null);
        ok(`بانل قديم (author بوت تاني) اتمسح من القناة — msg ${existing.id}`);
        existing = null;
    }
    if (existing) {
        await existing.edit({ embeds: [verifyEmbed()], components: verifyRows() });
        ok(`بانل التحقق محدّث في <#${VERIFY_CHANNEL_ID}> (message ${existing.id})`);
    } else {
        const sent = await ch.send({ embeds: [verifyEmbed()], components: verifyRows() });
        ok(`تم نشر بانل التحقق في <#${VERIFY_CHANNEL_ID}> (message ${sent.id})`);
    }
}

async function refreshTicketPanel(guild) {
    console.log('\n📮 تحديث بانل التذاكر ...');
    const ch = await guild.channels.fetch(TICKET_PANEL_CHANNEL).catch(() => null);
    if (!ch?.isTextBased?.()) { warn(`قناة التذاكر ${TICKET_PANEL_CHANNEL} غير موجودة`); return; }

    const embed = buildPanelEmbed({ guildName: guild.name });
    const rows = [
        new ActionRowBuilder().addComponents(buildPanelSelectMenu()),
        new ActionRowBuilder().addComponents(buildPanelOpenButton()),
    ];

    const msgs = await ch.messages.fetch({ limit: 25 }).catch(() => []);
    let existing = msgs.find((m) => m.embeds?.some((e) => (e.title || '').includes('نظام التذاكر')));
    if (existing && existing.author?.id !== guild.client.user.id) {
        await existing.delete().catch(() => null);
        ok(`بانل قديم (author بوت تاني) اتمسح من القناة — msg ${existing.id}`);
        existing = null;
    }
    if (existing) {
        await existing.edit({ embeds: [embed], components: rows });
        ok(`بانل التذاكر محدّث (زر + قائمة) في <#${TICKET_PANEL_CHANNEL}> (message ${existing.id})`);
    } else {
        const sent = await ch.send({ embeds: [embed], components: rows });
        ok(`تم نشر بانل التذاكر في <#${TICKET_PANEL_CHANNEL}> (message ${sent.id})`);
    }
}

async function verifyLayout(guild) {
    console.log('\n🔎 التحقق النهائي من البنية ...');
    const need = [
        ['قناة التحقق', VERIFY_CHANNEL_ID],
        ['قناة اللوجات', LOG_CHANNEL_ID],
        ['قناة بانل التذاكر', TICKET_PANEL_CHANNEL],
        ['كاتيجوري التذاكر', TICKET_CATEGORY_ID],
    ];
    for (const [label, id] of need) {
        const c = guild.channels.cache.get(id);
        c ? ok(`${label}: ${c.name} (${id})`) : warn(`${label} مفقود (${id})`);
    }
    for (const [label, id] of [['رتبة Verified', VERIFIED_ROLE_ID], ['رتبة Unverified', UNVERIFIED_ROLE_ID]]) {
        const r = guild.roles.cache.get(id);
        r ? ok(`${label}: ${r.name} (${id})`) : warn(`${label} مفقودة (${id})`);
    }

    const gc = guild.channels.cache.size;
    console.log(`\n💡 عدد القنوات الحالي: ${gc} (لم يتم إنشاء أي قناة)`);
}

async function main() {
    if (!TOKEN) { console.error('❌ DISCORD_TOKEN غير موجود'); process.exit(1); }
    seedDatabases();

    const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });
    client.once('clientReady', async () => {
        try {
            const guild = await client.guilds.fetch(GUILD_ID);
            await guild.channels.fetch();
            await guild.roles.fetch();
            await refreshVerifyPanel(guild);
            await refreshTicketPanel(guild);
            await verifyLayout(guild);
            console.log('\n════════ ملخص ════════');
            for (const r of results) console.log('  ' + r);
        } catch (e) {
            console.error('ERR', e);
        } finally {
            await client.destroy();
            process.exit(0);
        }
    });
    await client.login(TOKEN);
}

main().catch((e) => { console.error(e); process.exit(1); });
