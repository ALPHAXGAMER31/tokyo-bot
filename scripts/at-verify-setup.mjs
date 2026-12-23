// ════════════════════════════════════════════════════════════════
//  🔒 at-verify-setup.mjs — 𝓐𝓣 𝓒𝓞𝓜𝓜𝓤𝓝𝓘𝓣𝓨 verification setup
//  1) يضبط verification.db للرتبة/قناة اللوج الصحيحة
//  2) ينشر بانل التحقق (embed + زر) في قناة ✅│التحقق لو مش موجود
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
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
} from 'discord.js';

import { initVerificationSchema, setVerificationConfig } from '../lib/verification-db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
dotenv.config({ path: join(ROOT, '.env') });
try { process.chdir(ROOT); } catch {}

const TOKEN = process.env.DISCORD_TOKEN || '';
const GUILD_ID = process.env.GUILD_ID || '1558922310252109856';
const VERIFY_CHANNEL_ID = process.env.VERIFY_CHANNEL_ID || '1558935574050639872';       // ✅│التحقق
const VERIFIED_ROLE_ID = process.env.VERIFIED_ROLE_ID || '1558925386786799687';          // ✅ | Verified
const LOG_CHANNEL_ID = process.env.SECURITY_LOG_CHANNEL_ID || process.env.PUNISHER_LOG_CHANNEL_ID || '1558936639731015763';

const COLOR = 0x8b5cf6;
const FOOTER = '𝓐𝓣 𝓒𝓞𝓜𝓜𝓤𝓝𝓘𝓣𝓨 • iam.alpha';

function dataDir() {
    return resolveDataDir();
}

function seedVerificationDb() {
    console.log('\n🗄️  ضبط verification.db ...');
    const dir = dataDir();
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const db = new Database(join(dir, 'verification.db'));
    try {
        initVerificationSchema(db);
        setVerificationConfig(db, GUILD_ID, {
            enabled:         1,
            role_id:         VERIFIED_ROLE_ID,
            captcha_enabled: 0,   // وضع الزر المباشر (بدون كابتشا)
            age_limit_days:  0,
            log_channel_id:  LOG_CHANNEL_ID,
        });
        const row = db.prepare('SELECT * FROM verification_config WHERE guild_id = ?').get(GUILD_ID);
        console.log(`  ✅ enabled=${row.enabled}, role=${row.role_id}, log=${row.log_channel_id}, captcha=${row.captcha_enabled}`);
    } finally {
        db.close();
    }
}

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

function verifyRow() {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('verify_open')
            .setLabel('✅ اضغط للتحقق')
            .setStyle(ButtonStyle.Success),
    );
}

async function postVerifyPanel(client) {
    console.log('\n📮 نشر بانل التحقق ...');
    const channel = await client.channels.fetch(VERIFY_CHANNEL_ID).catch(() => null);
    if (!channel?.isTextBased?.()) {
        console.log(`  ❌ القناة ${VERIFY_CHANNEL_ID} غير موجودة أو مش text`);
        return false;
    }

    const msgs = await channel.messages.fetch({ limit: 10 }).catch(() => []);
    const exists = msgs.some((m) =>
        m.embeds?.some((e) => (e.title || '').includes('تحقق من هويتك'))
    );
    if (exists) {
        console.log('  ⏭️  بانل التحقق موجود بالفعل في القناة');
        return true;
    }

    await channel.send({ embeds: [verifyEmbed()], components: [verifyRow()] });
    console.log(`  ✅ تم نشر بانل التحقق في <#${VERIFY_CHANNEL_ID}>`);
    return true;
}

async function main() {
    if (!TOKEN) { console.error('❌ DISCORD_TOKEN غير موجود'); process.exit(1); }
    seedVerificationDb();

    const client = new Client({ intents: [GatewayIntentBits.Guilds] });
    client.once('clientReady', async () => {
        try {
            await postVerifyPanel(client);
            console.log('\n✅ تم الانتهاء.');
        } finally {
            await client.destroy();
            process.exit(0);
        }
    });
    await client.login(TOKEN);
}

main().catch((e) => { console.error(e); process.exit(1); });