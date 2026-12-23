#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
//  🧪 scripts/smoke-load.js — فحص تحميل الـcogs (ux/polish Task R)
//
//   بيعمل بالظبط زي index.js#loadCogs لكن من غير ديسكورد ولا شبكة:
//     • DATA_DIR → فولدر مؤقت جديد في os.tmpdir() — بيتظبط **قبل**
//       أي استيراد (الـcogs بتفتح قواعد بياناتها عند الاستيراد).
//     • استيراد كل cogs/*.js (تخطي _* وindex/bootstrap/config الغريبة،
//       وتخطي media.js لو MEDIA_ENABLED != 'true' — نفس منطق index.js
//       L113-118؛ القرار بيتاخد قبل أي استيراد عشان الفحص يبقى حتمي
//       ومش متأثر بـ.env — السكربت نفسه مش بيقرأ .env أصلاً).
//     • تنفيذ setup(client) على fake client مصغّر (نفس الأسطح اللي
//       الـsetups بتلمسها — مفيش login ولا WS ولا timers حقيقية).
//
//   بينجح (exit 0) بس لو:
//     • كل cog اتحمّل من غير throw
//     • مفيش slash command name متسجل مرتين من كوجات مختلفة
//     • مفيش customId في الـmenuRegistry متسجل مرتين من كوجات مختلفة
//
//   الاستخدام:  npm run smoke
// ═══════════════════════════════════════════════════════════════

import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// ── 1) DATA_DIR الأول — قبل أي استيراد ──
const dataDir = mkdtempSync(join(tmpdir(), 'atbot-smoke-'));
process.env.DATA_DIR = dataDir;

// قرار تخطي media.js — زي config.js/index.js بس قبل أي استيراد (حتمي)
const MEDIA_ENABLED = process.env.MEDIA_ENABLED === 'true';

// ── 2) Fake client — نفس الأسطح اللي index.js بيعملها (L81-84) + الـsetups ──
// isReady() = false عمداً: الـcogs بتاخد فرع «لسه مش جاهز» وتسجل
// once(ClientReady) — والـonce هنا no-op → مفيش timers ولا network.
const guildCache = [];
guildCache.size = 0;          // زي Collection.size
guildCache.get = () => undefined;

const client = {
    user: { id: 'smoke-client-id', setPresence: () => {} },
    guilds: { cache: guildCache },
    commands: new Map(),
    slashCommands: new Map(),
    commandChannels: new Map(),
    ownerIds: new Set(),
    menuRegistry: null, // الـcogs بتعملها createMenuRegistry() بنفسها
    channels: { fetch: async () => null },
    isReady: () => false,
    on: () => {},
    once: () => {},
    setMaxListeners: () => {},
    application: { commands: { set: async (arr) => arr, cache: { size: 0 } } },
};

// ── 3) نفس منطق index.js#loadCogs ──
const ignoreFiles = ['index.js', 'bootstrap.js', 'config.js'];
const cogsPath = join(ROOT, 'cogs');
const files = readdirSync(cogsPath)
    .filter(f => f.endsWith('.js') && !f.startsWith('_') && !ignoreFiles.includes(f))
    .sort();

const failures = [];
const loaded = [];
const skipped = [];
const slashOwners = new Map();    // slash name → cog file
const customIdOwners = new Map(); // registry item customId → cog file

function fail(msg) {
    failures.push(msg);
    console.error(`  ❌ ${msg}`);
}

console.log('─'.repeat(60));
console.log('🧪 smoke: تحميل كل الـcogs على DATA_DIR مؤقت (بدون شبكة/دخول)');
console.log(`    DATA_DIR → ${dataDir}`);
console.log('─'.repeat(60));

for (const file of files) {
    // نفس تخطي media.js في index.js (L113-118)
    if (file === 'media.js' && !MEDIA_ENABLED) {
        skipped.push(file);
        console.log(`  ⏭️  ${file.padEnd(25)} → skipped (MEDIA_ENABLED != 'true')`);
        continue;
    }

    try {
        const mod = await import(pathToFileURL(join(cogsPath, file)).href);

        // زي index.js (L123-126): ملف من غير setup يتجاهل بصمت
        if (typeof mod.setup !== 'function') {
            skipped.push(file);
            console.log(`  ⏭️  ${file.padEnd(25)} → skipped (مفيش setup)`);
            continue;
        }

        // snapshots قبل الـsetup — عشان نفرّق الجديد المسجل عن القديم
        const namesBefore = new Set(client.slashCommands.keys());
        const regBefore = client.menuRegistry;
        const cidsBefore = new Set(
            (typeof regBefore?.getItems === 'function' ? regBefore.getItems() : [])
                .map(i => i?.button?.customId).filter(Boolean),
        );

        await mod.setup(client);
        loaded.push(file);
        console.log(`  ✅ ${file.padEnd(25)} → تم التحميل`);

        // فحص تعارض أسماء أوامر السلاش — بس على **الجديد** اللي الكوج ده
        // سجّله (diff قبل/بعد) — مش على الخريطة كلها.
        for (const name of client.slashCommands.keys()) {
            if (namesBefore.has(name)) continue;
            const owner = slashOwners.get(name);
            if (owner && owner !== file) {
                fail(`تعارض slash command: «${name}» مسجل من ${owner} ومن ${file}`);
            } else {
                slashOwners.set(name, file);
            }
        }

        // فحص تعارض customIds المسجلة في الـmenuRegistry — على الجديد بس
        const reg = client.menuRegistry;
        const items = typeof reg?.getItems === 'function' ? reg.getItems() : [];
        for (const item of items) {
            const cid = item?.button?.customId;
            if (!cid || cidsBefore.has(cid)) continue;
            const owner = customIdOwners.get(cid);
            if (owner && owner !== file) {
                fail(`تعارض customId: «${cid}» مسجل من ${owner} ومن ${file}`);
            } else {
                customIdOwners.set(cid, file);
            }
        }
    } catch (err) {
        fail(`فشل تحميل ${file} → ${err?.stack ?? err?.message ?? err}`);
    }
}

// ── 4) الملخص ──
console.log('─'.repeat(60));
console.log(`📦 النتيجة: ✅ ${loaded.length} اتحمّل | ⏭️  ${skipped.length} اتخطى | ❌ ${failures.length} فشل`);
console.log(`📡 slash commands: ${slashOwners.size} | customIds في الـregistry: ${customIdOwners.size}`);

// تنظيف المجلد المؤقت (best-effort — قبل الـexit عشان الـDB handles)
try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }

if (failures.length) {
    console.error('\n💥 SMOKE FAILED — الإخفاقات فوق ⬆️');
    process.exit(1);
}
console.log('\n✅ SMOKE OK — كل الـcogs اتحمّلت من غير تعارضات');
process.exit(0);
