// ═══════════════════════════════════════════════════════════════
//  📁 lib/data-dir.js — المصدر الوحيد لتحديد مجلد البيانات
//
//  كل الـcogs والـlibs والسكربتات لازم تقرأ من هنا:
//   - DATA_DIR:      المسار النهائي (absolute) — بيتحسب مرة عند الاستيراد
//   - ensureDataDir(): يضمن وجود المجلد ويرجّعه (idempotent)
//   - dataFile(name):  ملف جوّه مجلد البيانات
//   - resolveDataDir:  منطق الترجمة الخالص (نفس دلالات projectDataDir)
//
//  الدلالات:
//   - من غير متغير DATA_DIR → <root>/data
//   - متغير نسبي            → join(root, d)
//   - متغير مطلق            → كما هو
//
//  ⚠️ إلزامي: الوحدة دي ما تستوردش dotenv ولا config.js — عشان
//     الـlibs والاختبارات تستوردها من غير ما تلمس ملف .env
// ═══════════════════════════════════════════════════════════════

import { mkdirSync, readFileSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

// ── جذر المشروع (بيتحسب من موقع الموديول — مستقل عن مجلد التشغيل cwd) ──
export const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));

// ── منطق الترجمة الخالص (no side effects — بياخد env كـبيانات) ──
export function resolveDataDir(root = projectRoot, env = process.env) {
    const d = env.DATA_DIR;
    if (!d) return join(root, 'data');
    return isAbsolute(d) ? d : join(root, d);
}

// ── المسار النهائي لمجلد البيانات (snapshot واحدة عند الاستيراد) ──
export const DATA_DIR = resolveDataDir();

// ── يضمن وجود المجلد ويرجّعه ──
export function ensureDataDir(dir = DATA_DIR) {
    mkdirSync(dir, { recursive: true });
    return dir;
}

// ── ملف جوّه مجلد البيانات ──
export function dataFile(name) {
    return join(DATA_DIR, name);
}

// ═══════════════════════════════════════════════════════════════
//  📄 welcome_settings.json — نفس عائلة مشكلة توحيد الداتا
//
//  قبل التوحيد الملف كان بيتكتب في جذر المشروع. المسار القياسي
//  بعد التوحيد هو مجلد البيانات (dataFile). القاعدة:
//   - القارئ/الكاتب يستخدم welcomeSettingsPath() دايماً.
//   - لو المسار الجديد مش موجود ونسخة الجذر القديمة موجودة →
//     ensureWelcomeSettingsInDataDir() تنسخها مرة واحدة (بدون حذف
//     القديمة) وبسطر log واحد — نفس فلسفة النسخ القديمة: مفيش
//     أي حذف تلقائي.
// ═══════════════════════════════════════════════════════════════

export const WELCOME_SETTINGS_NAME = 'welcome_settings.json';

// المسار القياسي لملف إعدادات الترحيب (جوّه مجلد البيانات)
export function welcomeSettingsPath() {
    return dataFile(WELCOME_SETTINGS_NAME);
}

// توافق قديم: لو المسار الجديد مش موجود ونسخة الجذر موجودة →
// نسخة واحدة (copy) للجديد + سطر log واحد. بيرجّع { copied, path }.
export function ensureWelcomeSettingsInDataDir({
    rootDir = projectRoot,
    dataDir = DATA_DIR,
    log = console,
} = {}) {
    const newPath = join(dataDir, WELCOME_SETTINGS_NAME);
    if (existsSync(newPath)) return { copied: false, path: newPath };

    const legacyPath = join(rootDir, WELCOME_SETTINGS_NAME);
    if (!existsSync(legacyPath)) return { copied: false, path: newPath };

    const buf = readFileSync(legacyPath);
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(newPath, buf);
    log?.warn?.(
        `📦 [Welcome Settings] ${WELCOME_SETTINGS_NAME}: انسخت النسخة القديمة من جذر المشروع لمجلد البيانات (${legacyPath} → ${newPath}) — النسخة القديمة اتعملت report-only ومش هتتشال تلقائياً.`
    );
    return { copied: true, path: newPath };
}

// ═══════════════════════════════════════════════════════════════
//  ⚠️  تحذير النسخ القديمة في جذر المشروع (report-only)
//
//  قبل التوحيد بعض الـcogs كانوا بيكتبوا DB في جذر المشروع
//  (punisher.db / honeypot.db / logger.db / private_categories.db).
//  بعد التوحيد البوت بيقرأ من DATA_DIR بس — الوحدة دي بتنبّه المالك
//  لو فيه نسخة قديمة راجلة في الجذر (مختلفة عن نسخة مجلد البيانات)
//  عشان يدمجها بنفسه بـ scripts/migrate-legacy-db.js.
//  مفيش أي نقل/دمج/حذف تلقائي من هنا.
// ═══════════════════════════════════════════════════════════════

// أسماء النسخ القديمة اللي كانت بتتكتب غلط في جذر المشروع
export const LEGACY_DB_NAMES = [
    'punisher.db',
    'honeypot.db',
    'logger.db',
    'private_categories.db',
];

// اسم علامة الإقرار — بتتكتب بـ scripts/migrate-legacy-db.js --apply
// (اسم الملف القديم → sha256 بتاع النسخة القديمة وقت الدمج)
export const LEGACY_ACK_MARKER = '.migrate-legacy-acked.json';

// ── sha256 لملف (قراءة بس — مش بتعدل أي حاجة) ──
export function sha256File(filePath) {
    return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

// ── بيفحص النسخ القديمة وينبّه — ويرجّع عدد النسخ اللي اتعمل عنها تحذير ──
//  الحالات:
//   - نسخة قديمة في الجذر بس (مفيش نسخة في مجلد البيانات)  → ⚠️ تحذير
//   - النسختين موجودتين ومختلفتين (sha256)                 → ⚠️ تحذير
//   - النسختين متطابقتين                                   → صامت
//   - مقفولة بعلامة الإقرار (sha القديمة = sha في marker)   → صامت
export function warnLegacyDataFiles({
    legacyNames = LEGACY_DB_NAMES,
    rootDir = projectRoot,
    dataDir = DATA_DIR,
    log = console,
} = {}) {
    // علامة الإقرار (اختيارية) — لو المالك شغّل --apply بنفس نسخة الجذر القديمة دي، اصمت
    let acked = {};
    try {
        acked = JSON.parse(readFileSync(join(dataDir, LEGACY_ACK_MARKER), 'utf8'));
    } catch {
        // مفيش marker (أو بايظ) — نكمل عادي
    }

    let flagged = 0;
    for (const name of legacyNames) {
        const legacyPath = join(rootDir, name);
        const livePath = join(dataDir, name);
        if (!existsSync(legacyPath)) continue;

        const legacySha = sha256File(legacyPath);
        if (acked[name] === legacySha) continue; // اتدمجت/اتشافت قبل كده بنفس النسخة دي

        let reason;
        if (!existsSync(livePath)) {
            reason = 'موجودة في جذر المشروع بس — مفيش نسخة منها في مجلد البيانات';
        } else if (sha256File(livePath) === legacySha) {
            continue; // نسختين متطابقتين — مفيش مشكلة
        } else {
            reason = 'النسختين مختلفتين (جذر المشروع ≠ مجلد البيانات)';
        }

        flagged++;
        const kb = Math.round(statSync(legacyPath).size / 1024);
        log.warn(
            `⚠️ [Legacy DB] ${name}: ${reason}\n` +
            `   📦 القديمة (جذر المشروع)  : ${legacyPath} — ${kb} KB — sha256 ${legacySha.slice(0, 12)}…\n` +
            `   ✅ الفعّالة (مجلد البيانات): ${livePath}\n` +
            `   البوت بيقرأ من مجلد البيانات بس — النسخة القديمة دي مش بتتستخدم خالص.\n` +
            `   للدمج الاختياري: node scripts/migrate-legacy-db.js (dry-run) وبعدها --apply لو راجعت النتيجة.`
        );
    }

    // ── welcome_settings.json القديمة في جذر المشروع (نفس عائلة المشكلة — report-only) ──
    //  بعد التوحيد المكان القياسي للملف هو مجلد البيانات (welcomeSettingsPath).
    //  نسخة الجذر القديمة لو لسه موجودة ومختلفة عن نسخة مجلد البيانات تستاهل تحذير.
    //  (النسخ التلقائي للجديد بيحصل في ensureWelcomeSettingsInDataDir — مش هنا.)
    const legacyWelcomePath = join(rootDir, WELCOME_SETTINGS_NAME);
    if (existsSync(legacyWelcomePath)) {
        const legacyWelcomeSha = sha256File(legacyWelcomePath);
        if (acked[WELCOME_SETTINGS_NAME] === legacyWelcomeSha) {
            // متأكدة بنفس النسخة دي — صامت
        } else {
            const liveWelcomePath = join(dataDir, WELCOME_SETTINGS_NAME);
            let welcomeReason;
            if (!existsSync(liveWelcomePath)) {
                welcomeReason = 'موجودة في جذر المشروع بس — مكانها القياسي بعد التوحيد هو مجلد البيانات';
            } else if (sha256File(liveWelcomePath) !== legacyWelcomeSha) {
                welcomeReason = 'النسختين مختلفتين (جذر المشروع ≠ مجلد البيانات) — الفعّالة هي اللي في مجلد البيانات';
            }
            if (welcomeReason) {
                flagged++;
                log.warn(
                    `⚠️ [Legacy DB] ${WELCOME_SETTINGS_NAME}: ${welcomeReason}\n` +
                    `   📦 القديمة (جذر المشروع)  : ${legacyWelcomePath} — sha256 ${legacyWelcomeSha.slice(0, 12)}…\n` +
                    `   ✅ الفعّالة (مجلد البيانات): ${liveWelcomePath}`
                );
            }
        }
    }
    if (flagged > 0) {
        log.warn(
            `ℹ️ [Legacy DB] ${flagged} نسخة/نسخ قديمة في جذر المشروع — report-only: مفيش أي نقل/دمج/حذف تلقائي.`
        );
    }
    return flagged;
}
