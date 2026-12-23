// ═══════════════════════════════════════════════════════════════
//  at-setup-honeypot.mjs
//  Idempotent setup for the Honeypot / Quarantine system.
//    - role  🚫 | Quarantined
//    - cat   🚫│QUARANTINE (hidden from @everyone)
//    - text  🔒│quarantine   (quarantined users + staff can talk)
//    - text  🚫│do-not-send  (the trap, inside 📌│START)
//    - writes data/honeypot.db config + appends missing .env keys
//  Run:  node scripts/at-setup-honeypot.mjs
// ═══════════════════════════════════════════════════════════════
import dotenv from 'dotenv';
import { Client, GatewayIntentBits, ChannelType, PermissionFlagsBits } from 'discord.js';
import Database from 'better-sqlite3';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDataDir } from '../lib/data-dir.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
dotenv.config({ path: join(ROOT, '.env') });

const GUILD_ID = process.env.GUILD_ID || '1558922310252109856';
const DATA_DIR = resolveDataDir();
if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

const LOG_CHANNEL_ID = process.env.HONEYPOT_LOG_CHANNEL_ID || process.env.SECURITY_LOG_CHANNEL_ID || '1558936639731015763';
const STAFF_ROLE_ID = process.env.HONEYPOT_BYPASS_ROLE_IDS?.split(',')[0]?.trim() || '1558925206863610068';
const CONTACT = process.env.HONEYPOT_CONTACT || 'iam.alpha';
const TICKET_PANEL_ID = process.env.TICKET_PANEL_CHANNEL_ID || '';
const START_CATEGORY_ID = '1558924303268053042';

const ROLE_NAME = '🚫 | Quarantined';
const CAT_NAME = '🚫│QUARANTINE';
const QCH_NAME = '🔒│quarantine';
const TRAP_NAME = '🚫│do-not-send';
const BRAND = 0x8b5cf6;

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

function openDb() {
    const db = new Database(join(DATA_DIR, 'honeypot.db'));
    try { db.pragma('journal_mode = WAL'); } catch {}
    db.exec(`
        CREATE TABLE IF NOT EXISTS honeypot_config (key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE IF NOT EXISTS quarantine (
            guild_id TEXT NOT NULL, user_id TEXT NOT NULL, roles TEXT,
            created_at INTEGER, PRIMARY KEY (guild_id, user_id)
        );
    `);
    return db;
}
function setCfg(db, k, v) {
    db.prepare('INSERT OR REPLACE INTO honeypot_config (key, value) VALUES (?, ?)').run(k, String(v));
}

function appendEnv(pairs) {
    const p = join(ROOT, '.env');
    let txt = existsSync(p) ? readFileSync(p, 'utf8') : '';
    const missing = [];
    for (const [k, v] of Object.entries(pairs)) {
        if (!new RegExp(`^${k}=`, 'm').test(txt)) missing.push(`${k}=${v}`);
    }
    if (!missing.length) return false;
    txt += `\n# ── Honeypot / Quarantine ──\n${missing.join('\n')}\n`;
    writeFileSync(p, txt, 'utf8');
    return true;
}

client.once('ready', async () => {
    try {
        const guild = await client.guilds.fetch(GUILD_ID);
        await guild.channels.fetch();
        await guild.roles.fetch();
        console.log(`GUILD: ${guild.name}`);

        // 1) Role
        let role = guild.roles.cache.find((r) => r.name === ROLE_NAME);
        if (!role) {
            const me = guild.members.me ?? await guild.members.fetchMe();
            role = await guild.roles.create({
                name: ROLE_NAME,
                color: 0xef4444,
                hoist: false,
                mentionable: false,
                permissions: [],
                position: Math.max(1, me.roles.highest.position - 1),
                reason: '𝓐𝓣 Honeypot — quarantine role',
            });
            console.log(`  ➕ role created: ${role.name} (${role.id})`);
        } else {
            console.log(`  ✓ role exists: ${role.name} (${role.id})`);
        }

        // 2) Hidden category
        let cat = guild.channels.cache.find(
            (c) => c.type === ChannelType.GuildCategory && c.name === CAT_NAME
        );
        if (!cat) {
            cat = await guild.channels.create({
                name: CAT_NAME,
                type: ChannelType.GuildCategory,
                permissionOverwrites: [
                    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
                ],
                reason: '𝓐𝓣 Honeypot',
            });
            console.log(`  ➕ category created: ${cat.name} (${cat.id})`);
        } else {
            console.log(`  ✓ category exists: ${cat.name} (${cat.id})`);
        }

        // 3) Shared quarantine channel
        let qch = guild.channels.cache.get(process.env.QUARANTINE_CHANNEL_ID || '')
            ?? guild.channels.cache.find(
                (c) => c.type === ChannelType.GuildText && c.name === QCH_NAME
            );
        const qOverwrites = [
            { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
            { id: role.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
            { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageMessages, PermissionFlagsBits.ReadMessageHistory] },
        ];
        if (STAFF_ROLE_ID && guild.roles.cache.has(STAFF_ROLE_ID)) {
            qOverwrites.push({ id: STAFF_ROLE_ID, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] });
        }
        if (!qch) {
            qch = await guild.channels.create({
                name: QCH_NAME,
                type: ChannelType.GuildText,
                parent: cat.id,
                topic: 'شات الحسابات المحجورة (Honeypot) — صاحب الحساب يكلّم الستاف هنا',
                permissionOverwrites: qOverwrites,
                reason: '𝓐𝓣 Honeypot',
            });
            console.log(`  ➕ channel created: ${qch.name} (${qch.id})`);
        } else {
            await qch.permissionOverwrites.set(qOverwrites).catch(() => {});
            if (qch.parentId !== cat.id) await qch.setParent(cat.id, { lockPermissions: false }).catch(() => {});
            console.log(`  ✓ channel exists: ${qch.name} (${qch.id})`);
        }

        // 4) Trap channel (public) inside START
        let trap = guild.channels.cache.get(process.env.HONEYPOT_TRAP_CHANNEL_ID || '')
            ?? guild.channels.cache.find(
                (c) => c.type === ChannelType.GuildText && c.name === TRAP_NAME
            );
        const startCat = guild.channels.cache.get(START_CATEGORY_ID)
            ?? guild.channels.cache.find(
                (c) => c.type === ChannelType.GuildCategory
                    && (c.name.includes('START') || c.name.includes('البداية'))
            );
        if (!trap) {
            trap = await guild.channels.create({
                name: TRAP_NAME,
                type: ChannelType.GuildText,
                parent: startCat?.id,
                topic: '🚫 لا ترسل أي شيء هنا — القناة دي فخ للحسابات المخترقة.',
                permissionOverwrites: [
                    { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
                    { id: role.id, deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.AddReactions, PermissionFlagsBits.CreatePublicThreads] },
                    { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageMessages] },
                ],
                reason: '𝓐𝓣 Honeypot — trap channel',
            });
            console.log(`  ➕ trap created: ${trap.name} (${trap.id})`);
        } else {
            if (startCat && trap.parentId !== startCat.id) {
                await trap.setParent(startCat.id, { lockPermissions: false }).catch(() => {});
            }
            console.log(`  ✓ trap exists: ${trap.name} (${trap.id})`);
        }

        // trap notice (pin once)
        const pins = await trap.messages.fetchPinned().catch(() => null);
        const alreadyNoticed = pins?.some?.((m) => m.author?.id === client.user.id);
        if (!alreadyNoticed) {
            const notice = await trap.send({
                embeds: [{
                    color: BRAND,
                    title: '🚫 لا ترسل أي شيء هنا',
                    description:
                        'القناة دي **فخ**. أي حد (غير الروبوتات) يبعت فيها أي رسالة بيتعامل معاه\n' +
                        'على إن **حسابه اتاخد/مخترق** — البوت بيحجره فورًا وبيبلّغه في الخاص.\n\n' +
                        `لو إنت بعت هنا بالغلط وانت صاحب الحساب: تواصل مع **${CONTACT}** أو افتح تذكرة.`,
                    footer: { text: '𝓐𝓣 𝓒𝓞𝓜𝓜𝓤𝓝𝓘𝓣𝓨 • Honeypot' },
                }],
            }).catch(() => null);
            if (notice) await notice.pin().catch(() => {});
            console.log('  📌 notice pinned');
        }

        // 5) DB config
        const db = openDb();
        setCfg(db, 'enabled', '1');
        setCfg(db, 'trap_channel_id', trap.id);
        setCfg(db, 'quarantine_role_id', role.id);
        setCfg(db, 'quarantine_channel_id', qch.id);
        setCfg(db, 'category_id', cat.id);
        setCfg(db, 'log_channel_id', LOG_CHANNEL_ID);
        db.close();

        // 6) .env
        const added = appendEnv({
            HONEYPOT_ENABLED: 'true',
            HONEYPOT_TRAP_CHANNEL_ID: trap.id,
            QUARANTINE_ROLE_ID: role.id,
            QUARANTINE_CHANNEL_ID: qch.id,
            HONEYPOT_LOG_CHANNEL_ID: LOG_CHANNEL_ID,
            HONEYPOT_CONTACT: CONTACT,
            HONEYPOT_BYPASS_ROLE_IDS: STAFF_ROLE_ID,
        });

        console.log('\n✅ Honeypot setup done');
        console.log(`   trap=${trap.id}  role=${role.id}  shared=${qch.id}  cat=${cat.id}`);
        console.log(`   .env ${added ? 'updated' : 'already up-to-date'}`);
    } catch (err) {
        console.error('ERR', err.stack || err.message);
    } finally {
        await client.destroy();
        process.exit(0);
    }
});

await client.login(process.env.DISCORD_TOKEN);
