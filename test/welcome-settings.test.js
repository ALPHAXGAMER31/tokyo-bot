// ═══════════════════════════════════════════════════════════════
//  📄 اختبارات welcome_settings.json — المسار القياسي + توافق الجذر القديم
//  (ux/finish Task J)
//
//   القواعد المثبّتة:
//     1. المسار القياسي = <DATA_DIR>/welcome_settings.json
//     2. لو المسار الجديد مش موجود والنسخة القديمة (جذر المشروع) موجودة
//        → نسخة واحدة + سطر log واحد — من غير حذف القديمة
//     3. لو المسار الجديد موجود → لا نسخ ولا log (الجديد هو المرجع)
//     4. تحذير الإقلاع (warnLegacyDataFiles) بيتكلم عن نسخة welcome_settings.json
//        القديمة في الجذر — report-only
// ═══════════════════════════════════════════════════════════════
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, existsSync, rmSync, writeFileSync, readFileSync } from 'node:fs';

import {
    DATA_DIR,
    WELCOME_SETTINGS_NAME,
    welcomeSettingsPath,
    ensureWelcomeSettingsInDataDir,
    warnLegacyDataFiles,
} from '../lib/data-dir.js';

function tempPair() {
    const rootDir = mkdtempSync(join(tmpdir(), 'ws-root-'));
    const dataDir = mkdtempSync(join(tmpdir(), 'ws-data-'));
    return {
        rootDir,
        dataDir,
        cleanup() {
            rmSync(rootDir, { recursive: true, force: true });
            rmSync(dataDir, { recursive: true, force: true });
        },
    };
}

function spyLog() {
    const lines = [];
    return {
        lines,
        warn: (m) => lines.push(String(m)),
    };
}

// ── 1) المسار القياسي ──

test('welcomeSettingsPath() = <DATA_DIR>/welcome_settings.json', () => {
    assert.equal(welcomeSettingsPath(), join(DATA_DIR, WELCOME_SETTINGS_NAME));
    assert.equal(WELCOME_SETTINGS_NAME, 'welcome_settings.json');
});

// ── 2) ensureWelcomeSettingsInDataDir ──

test('ensure: مفيش قديمة ومفيش جديدة → لا نسخ ولا log', () => {
    const { rootDir, dataDir, cleanup } = tempPair();
    try {
        const log = spyLog();
        const res = ensureWelcomeSettingsInDataDir({ rootDir, dataDir, log });
        assert.equal(res.copied, false);
        assert.equal(existsSync(join(dataDir, WELCOME_SETTINGS_NAME)), false);
        assert.equal(log.lines.length, 0);
    } finally { cleanup(); }
});

test('ensure: قديمة موجودة والجديدة مش موجودة → نسخة واحدة + log واحد + القديمة فضلت موجودة', () => {
    const { rootDir, dataDir, cleanup } = tempPair();
    try {
        writeFileSync(join(rootDir, WELCOME_SETTINGS_NAME), '{"guilds":[]}', 'utf8');
        const log = spyLog();
        const res = ensureWelcomeSettingsInDataDir({ rootDir, dataDir, log });

        assert.equal(res.copied, true);
        assert.equal(existsSync(join(dataDir, WELCOME_SETTINGS_NAME)), true);
        assert.equal(readFileSync(join(dataDir, WELCOME_SETTINGS_NAME), 'utf8'), '{"guilds":[]}');
        assert.equal(existsSync(join(rootDir, WELCOME_SETTINGS_NAME)), true, 'القديمة مش بتتشال');
        assert.equal(log.lines.length, 1, 'سطر log واحد بالظبط');
        assert.match(log.lines[0], /Welcome Settings/);
        assert.match(log.lines[0], /انسخت/);
    } finally { cleanup(); }
});

test('ensure: الجديدة موجودة أصلًا → لا نسخ ولا log حتى لو القديمة مختلفة', () => {
    const { rootDir, dataDir, cleanup } = tempPair();
    try {
        writeFileSync(join(rootDir, WELCOME_SETTINGS_NAME), '{"from":"root"}', 'utf8');
        writeFileSync(join(dataDir, WELCOME_SETTINGS_NAME), '{"from":"data"}', 'utf8');
        const log = spyLog();
        const res = ensureWelcomeSettingsInDataDir({ rootDir, dataDir, log });

        assert.equal(res.copied, false);
        assert.equal(log.lines.length, 0);
        assert.equal(
            readFileSync(join(dataDir, WELCOME_SETTINGS_NAME), 'utf8'),
            '{"from":"data"}',
            'محتوى مجلد البيانات ما اتلمسش',
        );
    } finally { cleanup(); }
});

// ── 3) تحذير الإقلاع — welcome_settings.json ──

test('warnLegacyDataFiles: نسخة welcome قديمة في الجذر بس → تحذير بذكر اسم الملف', () => {
    const { rootDir, dataDir, cleanup } = tempPair();
    try {
        writeFileSync(join(rootDir, WELCOME_SETTINGS_NAME), '{"only":"root"}', 'utf8');
        const log = spyLog();
        const flagged = warnLegacyDataFiles({ rootDir, dataDir, log });

        assert.equal(flagged, 1);
        const joined = log.lines.join('\n');
        assert.match(joined, /welcome_settings\.json/);
        assert.match(joined, /مجلد البيانات/);
    } finally { cleanup(); }
});

test('warnLegacyDataFiles: نسختان مختلفتان → تحذير؛ متطابقتان → صامت', () => {
    const { rootDir, dataDir, cleanup } = tempPair();
    try {
        // مختلفة → تحذير
        writeFileSync(join(rootDir, WELCOME_SETTINGS_NAME), '{"v":1}', 'utf8');
        writeFileSync(join(dataDir, WELCOME_SETTINGS_NAME), '{"v":2}', 'utf8');
        const log1 = spyLog();
        assert.equal(warnLegacyDataFiles({ rootDir, dataDir, log: log1 }), 1);
        assert.match(log1.lines.join('\n'), /مختلفتين/);

        // متطابقتين → صامت
        writeFileSync(join(dataDir, WELCOME_SETTINGS_NAME), '{"v":1}', 'utf8');
        const log2 = spyLog();
        assert.equal(warnLegacyDataFiles({ rootDir, dataDir, log: log2 }), 0);
        assert.equal(log2.lines.length, 0);
    } finally { cleanup(); }
});

test('warnLegacyDataFiles: علامة الإقرار بتسكّت تحذير welcome زي قواعد البيانات', () => {
    const { rootDir, dataDir, cleanup } = tempPair();
    try {
        writeFileSync(join(rootDir, WELCOME_SETTINGS_NAME), '{"acked":true}', 'utf8');
        // marker بنفس sha القديمة
        const sha = createHash('sha256').update(readFileSync(join(rootDir, WELCOME_SETTINGS_NAME))).digest('hex');
        writeFileSync(
            join(dataDir, '.migrate-legacy-acked.json'),
            JSON.stringify({ [WELCOME_SETTINGS_NAME]: sha }),
            'utf8',
        );

        const log = spyLog();
        assert.equal(warnLegacyDataFiles({ rootDir, dataDir, log }), 0);
        assert.equal(log.lines.length, 0);
    } finally { cleanup(); }
});
