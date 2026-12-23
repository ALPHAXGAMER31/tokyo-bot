#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
//  🗄️  migrate-legacy-db.js — دمج اختياري للنسخ القديمة من جذر المشروع
//
//  قبل توحيد مجلد البيانات (lib/data-dir.js)، بعض الـcogs كانوا بيكتبوا
//  DB في جذر المشروع. البوت دلوقتي بيقرأ من DATA_DIR بس — والنسخ القديمة
//  راجلة في الجذر من غير ما حد يستخدمها. السكربت ده بيدّي المالك قرار الدمج:
//
//    node scripts/migrate-legacy-db.js                      → DRY-RUN (فحص + أرقام بس)
//    node scripts/migrate-legacy-db.js --apply              → دمج فعلي (بعد باك أب مزدوج)
//    node scripts/migrate-legacy-db.js --db=punisher.db     → ملف واحد بس
//    node scripts/migrate-legacy-db.js --root=DIR --data=DIR → مسارات يدوية (للاختبار)
//
//  اللي بيحصل مع --apply لكل ملف:
//    1) checkpoint للـWAL + باك أب نسخة زمنية للنسختين (القديمة والفعّالة)
//    2) فحص schema — أي اختلاف = رفض (آمن)
//    3) دمج داخل transaction بـINSERT OR IGNORE (صفوف مجلد البيانات هي الغالبة)
//    4) تسجيل علامة الإقرار .migrate-legacy-acked.json في مجلد البيانات
//
//  ⚠️ النسخة القديمة في الجذر عمرها ما بتتشال — الحذف قرار يدوي بعد التأكد.
//  ⚠️ اقفل البوت الأول (pm2 stop tokyo-bot) قبل --apply.
// ═══════════════════════════════════════════════════════════════

import Database from 'better-sqlite3';
import { copyFileSync, existsSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import {
    DATA_DIR,
    projectRoot,
    LEGACY_DB_NAMES,
    LEGACY_ACK_MARKER,
    sha256File,
} from '../lib/data-dir.js';
import { describeDatabase, mergeDatabases, schemaIssuesForFiles, checkpointWal } from '../lib/legacy-db.js';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const dbFilter = args.map((a) => a.match(/^--db=(.+)$/)?.[1]).filter(Boolean);
const rootOverride = args.find((a) => a.startsWith('--root='))?.slice(7);
const dataOverride = args.find((a) => a.startsWith('--data='))?.slice(7);

const rootDir = rootOverride || projectRoot;
const dataDir = dataOverride || DATA_DIR;

const names = dbFilter.length
    ? LEGACY_DB_NAMES.filter((n) => dbFilter.includes(n))
    : [...LEGACY_DB_NAMES];
if (dbFilter.length && !names.length) {
    console.error(`❌ --db مش معروف. المسماح بيهم: ${LEGACY_DB_NAMES.join(' / ')}`);
    process.exit(1);
}

const fmtKB = (p) => `${Math.round(statSync(p).size / 1024)} KB`;
const sha12 = (p) => `${sha256File(p).slice(0, 12)}…`;
const fmtRows = (rows) => {
    const entries = Object.entries(rows);
    return entries.length ? entries.map(([k, v]) => `${k}=${v}`).join(' | ') : '(مفيش جداول)';
};

console.log(`🗄️  migrate-legacy-db — ${APPLY ? 'وضع الدمج الفعلي (--apply)' : 'DRY-RUN (فحص بس — مفيش أي تغيير)'}`);
console.log(`   جذر المشروع   : ${rootDir}`);
console.log(`   مجلد البيانات : ${dataDir}`);

let exitCode = 0;

for (const name of names) {
    const legacyPath = join(rootDir, name);
    const livePath = join(dataDir, name);

    console.log(`\n━━━ ${name} ━━━`);

    if (!existsSync(legacyPath)) {
        console.log('✅ مفيش نسخة قديمة في جذر المشروع — تمام');
        continue;
    }
    console.log(`📦 القديمة (جذر المشروع)  : ${legacyPath} — ${fmtKB(legacyPath)} — sha256 ${sha12(legacyPath)}`);

    if (!existsSync(livePath)) {
        console.log('⚠️  مفيش نسخة فعّالة في مجلد البيانات — الدمج مش ممكن (البوت هيعمل ملف جديد عند التشغيل).');
        continue;
    }
    console.log(`✅ الفعّالة (مجلد البيانات): ${livePath} — ${fmtKB(livePath)} — sha256 ${sha12(livePath)}`);

    const legacyDesc = describeDatabase(legacyPath);
    const liveDesc = describeDatabase(livePath);
    console.log(`   صفوف القديمة : ${fmtRows(legacyDesc.rows)}`);
    console.log(`   صفوف الفعّالة: ${fmtRows(liveDesc.rows)}`);

    if (sha256File(legacyPath) === sha256File(livePath)) {
        console.log('🟰 النسختين متطابقتين — مفيش دمج محتاج');
        continue;
    }

    const issues = schemaIssuesForFiles(livePath, legacyPath);
    if (issues.length) {
        console.log('❌ تعارض schema — الدمج مرفوض (آمن):');
        for (const i of issues) console.log(`   - ${i}`);
        exitCode = 1;
        continue;
    }

    if (!APPLY) {
        console.log('🟡 DRY-RUN — مفيش أي تغيير حصل. لو الأرقام أعلاه منطقية، شغّل نفس الأمر مع --apply.');
        continue;
    }

    // ── 1) checkpoint للـWAL + باك أب زمني للنسختين ──
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    try { checkpointWal(livePath); } catch {}

    const legacyBackup = `${legacyPath}.migrate-backup-${stamp}`;
    const liveBackup = `${livePath}.migrate-backup-${stamp}`;
    copyFileSync(legacyPath, legacyBackup);
    copyFileSync(livePath, liveBackup);
    if (existsSync(`${legacyPath}-wal`)) copyFileSync(`${legacyPath}-wal`, `${legacyBackup}-wal`);
    if (existsSync(`${livePath}-wal`)) copyFileSync(`${livePath}-wal`, `${liveBackup}-wal`);
    if (existsSync(`${legacyPath}-shm`)) copyFileSync(`${legacyPath}-shm`, `${legacyBackup}-shm`);
    if (existsSync(`${livePath}-shm`)) copyFileSync(`${livePath}-shm`, `${liveBackup}-shm`);
    console.log(`💾 Backup القديمة : ${legacyBackup}`);
    console.log(`💾 Backup الفعّالة: ${liveBackup}`);

    // ── 2+3) دمج داخل transaction ──
    try {
        const res = mergeDatabases(livePath, legacyPath);
        console.log(`✅ تم الدمج في ${livePath}`);
        for (const t of res.tables) {
            console.log(`   • ${t.name}: ${t.inserted} صف اتضاف من أصل ${t.legacyRows} في القديمة`);
        }
        console.log(`   المجموع المضاف: ${res.inserted} صف`);

        // ── 4) علامة الإقرار ──
        const markerPath = join(dataDir, LEGACY_ACK_MARKER);
        let marker = {};
        try { marker = JSON.parse(readFileSync(markerPath, 'utf8')); } catch {}
        marker[name] = sha256File(legacyPath);
        marker._mergedAt = new Date().toISOString();
        writeFileSync(markerPath, JSON.stringify(marker, null, 2), 'utf8');
        console.log(`📝 اتسجلت علامة الإقرار: ${markerPath}`);
        console.log('ℹ️  النسخة القديمة لسه في مكانها (متتشالتش) — الحذف قرار يدوي بعد التأكد.');
    } catch (err) {
        exitCode = 1;
        console.error(`❌ فشل الدمج (${name}): ${err.message}`);
        console.error(`   مفيش أي تغيير دائم — الباك أب موجود: ${liveBackup}`);
    }
}

if (!APPLY && exitCode === 0) {
    console.log('\nℹ️  DRY-RUN (افتراضي) — أي دمج فعلي محتاج --apply. قفل البوت الأول (pm2 stop tokyo-bot).');
}

process.exit(exitCode);
