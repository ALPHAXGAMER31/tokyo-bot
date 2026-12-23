// ═══════════════════════════════════════════════════════════════
//  🛠️  at-phase5-tools.mjs — أدوات المرحلة 5 (البنية التحتية)
//
//  أوامر:
//    node scripts/at-phase5-tools.mjs fix-owner-view → إزالة رفض رؤية المالك
//    node scripts/at-phase5-tools.mjs db-report      → تقرير سلامة قواعد البيانات
// ═══════════════════════════════════════════════════════════════

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDataDir } from '../lib/data-dir.js';
import { REST } from '@discordjs/rest';
import { Routes } from 'discord.js';
import Database from 'better-sqlite3';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const env = readFileSync(join(ROOT, '.env'), 'utf8');
const token = env.match(/^DISCORD_TOKEN=(.+)$/m)?.[1]?.trim();
const guildId = env.match(/^GUILD_ID=(.+)$/m)?.[1]?.trim();
if (!token || !guildId) {
    console.error('❌ .env ناقص (DISCORD_TOKEN / GUILD_ID)');
    process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(token);
const cmd = process.argv[2];

// Server Owner — عضو (type 1 overwrite): من الـCLI (وسيط تاني بعد الأمر)
// أو OWNER_MEMBER_ID من البيئة، أو أول id في OWNER_IDS — مفيش id ثابت في الكود.
const OWNER_MEMBER_ID = process.argv[3]
    || process.env.OWNER_MEMBER_ID
    || env.match(/^OWNER_IDS=(.+)$/m)?.[1]?.split(',')[0]?.trim()
    || '';
if (!OWNER_MEMBER_ID) {
    console.error('⚠️ مفيش id للمالك — مرّره كوسيط تاني بعد الأمر، أو اضبط OWNER_MEMBER_ID / OWNER_IDS.');
}

function dataDir() {
    return resolveDataDir();
}

// ── إزالة أي overwrite نوع "عضو" بيمنع المالك من الرؤية ──
async function fixOwnerView() {
    const channels = await rest.get(Routes.guildChannels(guildId));
    let removed = 0;
    for (const ch of channels) {
        const ov = (ch.permission_overwrites || []).find(
            (o) => o.id === OWNER_MEMBER_ID && o.type === 1
        );
        if (!ov) continue;
        await rest.delete(Routes.channelPermission(ch.id, OWNER_MEMBER_ID));
        console.log(`🗑️ اتشال قيد المالك من: ${ch.name} (${ch.id})`);
        removed++;
    }
    console.log(removed > 0 ? `✅ اتشال ${removed} قيد` : '✅ مفيش قيود عالـ المالك أصلًا');
}

// ── تقرير سلامة قواعد البيانات ──
function dbReport() {
    const dir = dataDir();
    if (!existsSync(dir)) {
        console.log(`ℹ️ مجلد البيانات مش موجود: ${dir}`);
        return;
    }
    const files = readdirSync(dir)
        .filter((f) => f.endsWith('.db') && !f.endsWith('-wal') && !f.endsWith('-shm'))
        .sort();

    if (files.length === 0) {
        console.log('ℹ️ مفيش ملفات .db');
        return;
    }

    let problems = 0;
    console.log('═══ تقرير قواعد البيانات ═══');
    for (const f of files) {
        const full = join(dir, f);
        const sizeKB = Math.round(statSync(full).size / 1024);
        let status = '✅ سليمة';
        let journal = '-';
        try {
            const db = new Database(full, { readonly: true });
            const check = db.pragma('integrity_check', { simple: true });
            journal = db.pragma('journal_mode', { simple: true });
            if (check !== 'ok') {
                status = `❌ ${check}`;
                problems++;
            }
            db.close();
        } catch (err) {
            status = `❌ ${err.message}`;
            problems++;
        }
        console.log(`${f}: ${sizeKB}KB | وضع=${journal} | ${status}`);
    }
    console.log(`\nالإجمالي: ${files.length} ملف — ${problems === 0 ? 'كلها سليمة ✅' : `${problems} فيه مشاكل ❌`}`);
}

(async () => {
    switch (cmd) {
        case 'fix-owner-view':
            await fixOwnerView();
            break;
        case 'db-report':
            dbReport();
            break;
        default:
            console.log('استخدام:\n  fix-owner-view\n  db-report');
    }
})().catch((e) => {
    console.error('❌ خطأ:', e.message);
    process.exit(1);
});