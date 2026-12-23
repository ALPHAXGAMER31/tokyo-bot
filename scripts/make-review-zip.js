#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
//  📦 scripts/make-review-zip.js — نسخة مراجعة نظيفة للشارينج
//
//  npm run review-zip                    → ../TOKYO-BOT-REVIEW-<تاريخ>.zip من HEAD
//  npm run review-zip -- --with-uncommitted → + تغييرات الشجرة الشغّالة (بتحترم .gitignore)
//  npm run review-zip -- --list          → اطبع أسماء الملفات اللي داخل الـzip
//  npm run review-zip -- --out=<path>    → مسار إخراج مختلف
//
//  - مبني على git بالكامل (GIT_INDEX_FILE مؤقت): بيقرأ شجرة HEAD
//    (+المتعديل لو --with-uncommitted) وبيشيل من الفهرس أي مسار ممنوع
//    قبل الـarchive — فالإخراج مستحيل يحتويها مهما كانت متتبَّعة بالغلط.
//  - ممنوع دايمًا: .env (وأي .env.* غير example) · data/ · *.db/*.sqlite
//    (+-wal/-shm) · node_modules · *.log · welcome_settings.json ·
//    me.png أكبر من 300KB
//  - الاستثناء الوحيد: `.env.example` بتدخل الـzip **فقط لو عدّت فحص
//    الأسرار** (شكل توكن ديسكورد + سطور KEY=VALUE بقيم غير placeholder)
//    — لو فشلت بتستبعد ويُطبع السبب (مُقنَّع، من غير طباعة القيمة).
//  - بعد البناء: بيفكّ الـzip وبيمسح المحتوى (شكل توكن ديسكورد +
//    سطور KEY=VALUE السرية في ملفات غير example) — أي شك → إظهار
//    تحذير عالي + حذف الـzip + خروج فشل.
//  - .env عمروا يتقرأ — البناء كله عبر git والفلترة على أسماء المسارات.
// ═══════════════════════════════════════════════════════════════

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';

// ── الأنماط الممنوعة من الـzip (على مسارات طبيعية /) ──
const ME_PNG_MAX_BYTES = 300 * 1024;

function isForbiddenPath(p, blobSize = null) {
    const pl   = p.toLowerCase().replaceAll('\\', '/');
    const base = pl.split('/').pop();
    if (pl === '.env' || pl.startsWith('.env.'))                    return true; // .env / .env.local / ... (.env.example ليها معالجة خاصة فوق)
    if (pl === 'data' || pl.startsWith('data/') || pl.includes('/data/')) return true;
    if (base.endsWith('.db') || base.endsWith('.sqlite') || base.endsWith('.sqlite3')) return true;
    if (base.endsWith('-wal') || base.endsWith('-shm'))             return true;
    if (pl === 'node_modules' || pl.includes('node_modules/'))      return true;
    if (base.endsWith('.log'))                                      return true;
    if (base === 'welcome_settings.json')                           return true;
    if (base === 'me.png' && blobSize != null && blobSize > ME_PNG_MAX_BYTES) return true;
    return false;
}

// ── أنماط فحص المحتوى بعد البناء ──
const TOKEN_SHAPE_RE = /[A-Za-z0-9_-]{24}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}/g;
// سطر إسناد بأسلوب env-file فقط: المفتاح في أول السطر (مع export اختياري) وقيمته آخر السطر.
// ده متعمد أضيق من /TOKEN=.../ العام — عشان سطور الكود والدوكيومنتات متعملش false positives.
// ملحوظة: الـwhitespace كله [ \t] (مش \s) — عشان ممنوع يعدّي حد السطر ويربط
// `KEY=` الفاضية بسطر المفتاح اللي بعدها (بصيرها قيمة وهمية).
const ENV_ASSIGN_RE = /^[ \t]*(?:export[ \t]+)?([A-Za-z0-9_]*(?:TOKEN|PASSWORD|SECRET|API_KEY)[A-Za-z0-9_]*)[ \t]*=[ \t]*(\S+)[ \t]*$/gim;
const EXAMPLE_PATH_RE = /example/i;
const MAX_SCAN_BYTES = 5 * 1024 * 1024; // ملفات أكتر من كده بتتخطى فحص المحتوى (مش مخفيّة — بتتسجل)

function isBenignValue(raw) {
    let v = raw.trim().replace(/^["']|["']$/g, '').trim();
    if (v === '') return true;
    if (/[^\x20-\x7E]/.test(v)) return true; // placeholder بالعربي/إيموجي — مش سر حقيقي
    const low = v.toLowerCase();
    for (const p of ['process.env', 'os.environ', 'null', 'undefined', '<', 'your', 'xxx', 'changeme', '${']) {
        if (low.startsWith(p)) return true;
    }
    return false;
}

function maskSecret(s) {
    return s.length <= 8 ? '***' : `${s.slice(0, 6)}…***`;
}

// ── فحص محتوى `.env.example` بنفس قواعد الأسرار (قبل إدخاله الـzip) ──
// بيرجّع أسباب الاستبعاد (مُقنَّعة) — فاضي = نظيف وداخل الـzip.
// القيم المسموحة: فاضية أو placeholders واضحة (your…/changeme/xxx/عربي/${...)
function scanEnvExampleContent(text) {
    const reasons = [];
    for (const m of text.match(TOKEN_SHAPE_RE) ?? []) {
        reasons.push(`شكل توكن ديسكورد → ${maskSecret(m)}`);
    }
    for (const m of text.matchAll(ENV_ASSIGN_RE)) {
        const [, key, value] = m;
        if (isBenignValue(value)) continue;
        reasons.push(`سطر سر بقيمة مش placeholder (${key}) → ${maskSecret(value)}`);
    }
    return reasons;
}

// ── تشغيل git ──
let repoRoot = null;

function git(args, { indexFile = null, allowFail = false } = {}) {
    const env = { ...process.env };
    if (indexFile) env.GIT_INDEX_FILE = indexFile;
    const r = spawnSync('git', args, { cwd: repoRoot, env, encoding: 'utf8' });
    if (r.status !== 0 || r.error) {
        if (allowFail) return null;
        const err = r.error?.message ?? r.stderr ?? `exit ${r.status}`;
        fail(`git ${args[0]} فشل: ${String(err).trim()}`);
    }
    return r.stdout;
}

function fail(msg, { zipPath = null } = {}) {
    console.error('');
    console.error('════════════════════════════════════════════');
    console.error(`❌ review-zip: ${msg}`);
    if (zipPath) {
        try { rmSync(zipPath, { force: true }); console.error(`🗑️  الـzip اتحذف: ${zipPath}`); } catch {}
    }
    console.error('════════════════════════════════════════════');
    process.exit(1);
}

// ── قراءة الفهرس المؤقت ──
function listIndex(indexFile) {
    const out = git(['ls-files', '-s'], { indexFile });
    return out.split('\n').filter(Boolean).map((line) => {
        const [meta, ...pathParts] = line.split('\t');
        const [, sha] = meta.split(/\s+/);
        return { sha, path: pathParts.join('\t') };
    });
}

// ── تنظيف الفهرس من المسارات الممنوعة (منطق واحد للـzip ولـ--list) ──
// الاستثناء: `.env.example` بتتعملها فحص أسرار — لو فشلت بتستبعد بأسباب مُقنَّعة.
function cleanIndex(indexFile) {
    const entries = listIndex(indexFile);
    const removed  = []; // { path, why?: string[] }
    const toRemove = [];
    for (const e of entries) {
        let size = null;
        if (/\.png$/i.test(e.path)) {
            const s = git(['cat-file', '-s', e.sha], { indexFile, allowFail: true });
            size = s ? Number(s.trim()) : null;
        }
        const base = e.path.split('/').pop().toLowerCase();
        if (base === '.env.example') {
            // مش مستبعدة تلقائيًا — الفحص هو اللي بيقرر
            const blob = git(['cat-file', '-p', e.sha], { indexFile, allowFail: true });
            const why = blob != null
                ? scanEnvExampleContent(blob)
                : ['تعذّر قراءة المحتوى للفحص — استبعاد احتياطي'];
            if (why.length) {
                toRemove.push(e.path);
                removed.push({ path: e.path, why });
            }
            continue; // نظيفة → تفضل داخل الـzip
        }
        if (isForbiddenPath(e.path, size)) {
            toRemove.push(e.path);
            removed.push({ path: e.path });
        }
    }
    if (toRemove.length) {
        git(['update-index', '--force-remove', '--', ...toRemove], { indexFile });
    }
    return { removed, entries: listIndex(indexFile) };
}

// ── فك الـzip (للفحص) ──
function extractZip(zipPath, destDir) {
    if (process.platform === 'win32') {
        const psPath = zipPath.replaceAll("'", "''");
        const psDest = destDir.replaceAll("'", "''");
        return spawnSync('powershell', [
            '-NoProfile', '-NonInteractive', '-Command',
            `$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath '${psPath}' -DestinationPath '${psDest}' -Force`,
        ], { encoding: 'utf8' });
    }
    return spawnSync('unzip', ['-q', zipPath, '-d', destDir], { encoding: 'utf8' });
}

function walkFiles(dir, baseDir = dir, acc = []) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, e.name);
        if (e.isDirectory()) walkFiles(full, baseDir, acc);
        else acc.push({ full, rel: relative(baseDir, full).replaceAll('\\', '/') });
    }
    return acc;
}

// ── فحص محتوى الـzip المفكوك ──
function scanExtracted(scanDir, findings) {
    for (const { full, rel } of walkFiles(scanDir)) {
        let st;
        try { st = statSync(full); } catch { continue; }
        if (st.size > MAX_SCAN_BYTES) continue;
        let buf;
        try { buf = readFileSync(full); } catch { continue; }
        if (buf.includes(0)) continue; // binary
        const text = buf.toString('utf8');

        // 1) شكل توكن ديسكورد — في أي ملف نصي (حتى example)
        for (const m of text.match(TOKEN_SHAPE_RE) ?? []) {
            findings.push({ file: rel, why: 'شكل توكن ديسكورد', preview: maskSecret(m) });
        }

        // 2) سطور KEY=VALUE السرية بأسلوب env-file — مستثنى ملفات example
        if (!EXAMPLE_PATH_RE.test(rel)) {
            for (const m of text.matchAll(ENV_ASSIGN_RE)) {
                const [, key, value] = m;
                if (isBenignValue(value)) continue;
                findings.push({ file: rel, why: `سطر سر env-file (${key})`, preview: maskSecret(value) });
            }
        }
    }
}

// ══════════════════════════════════════════════
//  Main
// ══════════════════════════════════════════════
const args         = process.argv.slice(2);
const withUncommitted = args.includes('--with-uncommitted');
const wantList     = args.includes('--list');
const outArg       = args.find(a => a.startsWith('--out='));
const showHelp     = args.includes('--help') || args.includes('-h');

if (showHelp) {
    console.log('npm run review-zip [-- --with-uncommitted] [-- --list] [-- --out=<path>]');
    process.exit(0);
}

// الاكتشاف من مجلد انطلاق المستخدم (مش مجلد السكريبت) — عشان يشتغل على أي repo
repoRoot = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: process.cwd(), encoding: 'utf8' });
if (repoRoot.status !== 0) fail('السكريبت لازم يتشغل جوه git repo.');
repoRoot = repoRoot.stdout.trim();

// ── 1) لازم يكون فيه HEAD (على الأقل كوميت واحد) ──
if (!git(['rev-parse', '--verify', 'HEAD'], { allowFail: true })) {
    fail('مفيش كوميتات في الريبو — اعمل commit الأول.');
}

// ── 2) شجرة الشغل: لازم تكون نضيفة أو --with-uncommitted ──
const dirty = git(['status', '--porcelain'])?.trim() ?? '';
if (dirty && !withUncommitted) {
    console.error('❌ شجرة الشغل فيها تغييرات مش متكومِتة.');
    console.error('   اعمل commit، أو استخدم: npm run review-zip -- --with-uncommitted');
    console.error('   (لحمايتك من مشاركة نسخة قديمة/مختلطة بالغلط.)');
    process.exit(1);
}

// ── 3) مسار الإخراج ──
const date = new Date().toISOString().slice(0, 10);
const out = outArg
    ? resolve(outArg.slice('--out='.length))
    : resolve(repoRoot, '..', `TOKYO-BOT-REVIEW-${date}.zip`);

// ── 4) فهرس مؤقت: HEAD (+الشجرة الشغّالة لو مطلوب) ──
const tmpIndexDir = mkdtempSync(join(tmpdir(), 'at-review-zip-'));
const tmpIndex    = join(tmpIndexDir, 'index');
let entries = [];
try {
    git(['read-tree', 'HEAD'], { indexFile: tmpIndex });
    if (withUncommitted) {
        git(['add', '-A'], { indexFile: tmpIndex }); // بتحترم .gitignore
    }

    // ── 5) شيل أي مسار ممنوع من الفهرس (حتى لو متتبَّع بالغلط) ──
    //    (.env.example بتتعامل مع فحص أسرار بدل الاستبعاد التلقائي)
    const { removed, entries: cleanEntries } = cleanIndex(tmpIndex);
    for (const r of removed) {
        if (r.why) for (const w of r.why) console.log(`🚫 استُبعد ${r.path} من الـzip: ${w}`);
        else console.log(`🚫 استُبعد من الـzip: ${r.path}`);
    }
    entries = cleanEntries;
    // ── 6) شجرة نظيفة → zip ──
    const tree = git(['write-tree'], { indexFile: tmpIndex }).trim();
    git(['archive', '--format=zip', `--output=${out}`, tree]);
} finally {
    rmSync(tmpIndexDir, { recursive: true, force: true });
}

// ── 7) فحص محتوى الـzip بعد البناء (آخر خط دفاع) ──
const scanDir = mkdtempSync(join(tmpdir(), 'at-review-scan-'));
try {
    const ex = extractZip(out, scanDir);
    if (ex.status !== 0 || ex.error) {
        const why = ex.error?.message ?? ex.stderr ?? `exit ${ex.status}`;
        fail(`تعذّر فك الـzip للفحص (${String(why).trim().slice(0, 120)}) — مش هنسلّم zip من غير فحص.`, { zipPath: out });
    }
    const findings = [];
    scanExtracted(scanDir, findings);
    if (findings.length) {
        console.error('⚠️  حاجة مشبوهة اتلقت جوه الـzip:');
        for (const f of findings.slice(0, 20)) {
            console.error(`   • ${f.file} → ${f.why} → ${f.preview}`);
        }
        if (findings.length > 20) console.error(`   … و${findings.length - 20} كمان`);
        fail('فحص المحتوى طابق نمط أسرار — مراجعة الـzip مرفوضة.', { zipPath: out });
    }
} finally {
    rmSync(scanDir, { recursive: true, force: true });
}

// ── 8) النتيجة ──
const finalList = wantList ? computeFinalList() : null;
if (finalList) {
    console.log('');
    console.log('📋 الملفات اللي جوه الـzip:');
    for (const p of finalList) console.log(`  ${p}`);
}
const sizeBytes = statSync(out).size;
const sizeHuman = sizeBytes >= 1024 * 1024
    ? `${(sizeBytes / 1024 / 1024).toFixed(2)} MB`
    : `${(sizeBytes / 1024).toFixed(1)} KB`;
console.log('');
console.log('════════════════════════════════════════════');
console.log(`✅ نسخة المراجعة جاهزة: ${out}`);
console.log(`📊 عدد الملفات: ${entries.length}`);
console.log(`📦 الحجم: ${sizeHuman}`);
console.log('════════════════════════════════════════════');

// ── إعادة بناء خفيفة لقائمة الأسماء النهائية (لوضع --list) ──
// نفس منطق cleanIndex بالظبط — القائمة بتطابق الـzip الفعلي
function computeFinalList() {
    const d   = mkdtempSync(join(tmpdir(), 'at-review-list-'));
    const idx = join(d, 'index');
    try {
        git(['read-tree', 'HEAD'], { indexFile: idx });
        if (withUncommitted) git(['add', '-A'], { indexFile: idx });
        const { entries: es } = cleanIndex(idx);
        return es.map(e => e.path).sort();
    } finally {
        rmSync(d, { recursive: true, force: true });
    }
}
