// ═══════════════════════════════════════════════════════════════
//  اختبارات lib/data-dir.js — المصدر الوحيد لمسار البيانات
// ═══════════════════════════════════════════════════════════════
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { mkdtempSync, existsSync, rmSync, writeFileSync, readFileSync } from 'node:fs';

import {
    projectRoot,
    DATA_DIR,
    resolveDataDir,
    ensureDataDir,
    dataFile,
    LEGACY_ACK_MARKER,
    sha256File,
    warnLegacyDataFiles,
} from '../lib/data-dir.js';

// جذر المشروع الحقيقي (test/ → جذر المشروع) — نفس طريقة حساب projectRoot
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

test('projectRoot بيتحسب من موقع الموديول مش من cwd', () => {
    assert.equal(projectRoot, ROOT);
});

test('resolveDataDir — من غير DATA_DIR بيرجع <root>/data', () => {
    const root = mkdtempSync(join(tmpdir(), 'dd-root-'));
    try {
        assert.equal(resolveDataDir(root, {}), join(root, 'data'));
        assert.equal(resolveDataDir(root, { DATA_DIR: undefined }), join(root, 'data'));
        assert.equal(resolveDataDir(root, { DATA_DIR: '' }), join(root, 'data'));
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('resolveDataDir — متغير نسبي بيتفسر على جذر المشروع', () => {
    const root = mkdtempSync(join(tmpdir(), 'dd-rel-'));
    try {
        assert.equal(resolveDataDir(root, { DATA_DIR: 'custom-data' }), join(root, 'custom-data'));
        assert.equal(resolveDataDir(root, { DATA_DIR: './nested/data' }), join(root, 'nested/data'));
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('resolveDataDir — مسار مطلق بيمشي زي ما هو', () => {
    const root = mkdtempSync(join(tmpdir(), 'dd-abs-root-'));
    const dir = mkdtempSync(join(tmpdir(), 'dd-abs-target-'));
    try {
        assert.equal(resolveDataDir(root, { DATA_DIR: dir }), dir);
    } finally {
        rmSync(root, { recursive: true, force: true });
        rmSync(dir, { recursive: true, force: true });
    }
});

test('DATA_DIR الثابت بيتسق مع resolveDataDir(process.env)', () => {
    assert.equal(DATA_DIR, resolveDataDir(projectRoot, process.env));
});

test('ensureDataDir بيبني المجلد المتداخل مرة واحدة وبيرجّعه (idempotent)', () => {
    const base = mkdtempSync(join(tmpdir(), 'dd-ensure-'));
    const nested = join(base, 'a', 'data');
    try {
        assert.equal(ensureDataDir(nested), nested);
        assert.ok(existsSync(nested));
        assert.doesNotThrow(() => ensureDataDir(nested));
        assert.doesNotThrow(() => ensureDataDir()); // الافتراضي (data/ موجود فعلاً — no-op)
    } finally {
        rmSync(base, { recursive: true, force: true });
    }
});

test('dataFile بيركّب المسار تحت DATA_DIR', () => {
    assert.equal(dataFile('logger.db'), join(DATA_DIR, 'logger.db'));
});

// ═══════════════════════════════════════════════════════════════
//  اختبارات تحذير النسخ القديمة (warnLegacyDataFiles — report-only)
// ═══════════════════════════════════════════════════════════════

function makeWarnSandbox() {
    const rootDir = mkdtempSync(join(tmpdir(), 'dd-warn-root-'));
    const dataDir = mkdtempSync(join(tmpdir(), 'dd-warn-data-'));
    return {
        rootDir,
        dataDir,
        cleanup() {
            rmSync(rootDir, { recursive: true, force: true });
            rmSync(dataDir, { recursive: true, force: true });
        },
    };
}

test('warnLegacyDataFiles — نسخة قديمة في الجذر بس → تحذير ومفيش أي تعديل', () => {
    const { rootDir, dataDir, cleanup } = makeWarnSandbox();
    try {
        const legacyPath = join(rootDir, 'punisher.db');
        writeFileSync(legacyPath, Buffer.from('legacy-bytes-1'));
        const before = readFileSync(legacyPath);

        const msgs = [];
        const flagged = warnLegacyDataFiles({
            legacyNames: ['punisher.db'],
            rootDir,
            dataDir,
            log: { warn: (m) => msgs.push(m) },
        });

        assert.equal(flagged, 1);
        assert.equal(msgs.length, 2); // تحذير الملف + سطر الملخص
        assert.match(msgs[0], /punisher\.db/);
        assert.match(msgs[0], /مجلد البيانات بس/);
        assert.match(msgs[1], /report-only/);
        // report-only: الملف القديم زي ما هو + مفيش حاجة اتكتبت في مجلد البيانات
        assert.ok(readFileSync(legacyPath).equals(before));
        assert.ok(!existsSync(join(dataDir, 'punisher.db')));
        assert.ok(!existsSync(join(dataDir, LEGACY_ACK_MARKER)));
    } finally {
        cleanup();
    }
});

test('warnLegacyDataFiles — نسختين متطابقتين → صامت', () => {
    const { rootDir, dataDir, cleanup } = makeWarnSandbox();
    try {
        writeFileSync(join(rootDir, 'logger.db'), Buffer.from('same-bytes'));
        writeFileSync(join(dataDir, 'logger.db'), Buffer.from('same-bytes'));

        const msgs = [];
        const flagged = warnLegacyDataFiles({
            legacyNames: ['logger.db'],
            rootDir,
            dataDir,
            log: { warn: (m) => msgs.push(m) },
        });

        assert.equal(flagged, 0);
        assert.deepEqual(msgs, []);
    } finally {
        cleanup();
    }
});

test('warnLegacyDataFiles — نسختين مختلفتين → تحذير بـsha256 بتاع القديمة', () => {
    const { rootDir, dataDir, cleanup } = makeWarnSandbox();
    try {
        writeFileSync(join(rootDir, 'honeypot.db'), Buffer.from('old-state'));
        writeFileSync(join(dataDir, 'honeypot.db'), Buffer.from('new-state'));
        const legacySha = sha256File(join(rootDir, 'honeypot.db'));

        const msgs = [];
        const flagged = warnLegacyDataFiles({
            legacyNames: ['honeypot.db'],
            rootDir,
            dataDir,
            log: { warn: (m) => msgs.push(m) },
        });

        assert.equal(flagged, 1);
        assert.match(msgs[0], /honeypot\.db/);
        assert.match(msgs[0], /مختلفتين/);
        assert.ok(msgs[0].includes(legacySha.slice(0, 12)));
    } finally {
        cleanup();
    }
});

test('warnLegacyDataFiles — علامة إقرار بنفس sha القديمة → صامت', () => {
    const { rootDir, dataDir, cleanup } = makeWarnSandbox();
    try {
        writeFileSync(join(rootDir, 'private_categories.db'), Buffer.from('old'));
        writeFileSync(join(dataDir, 'private_categories.db'), Buffer.from('new'));
        writeFileSync(
            join(dataDir, LEGACY_ACK_MARKER),
            JSON.stringify({ 'private_categories.db': sha256File(join(rootDir, 'private_categories.db')) })
        );

        const msgs = [];
        const flagged = warnLegacyDataFiles({
            legacyNames: ['private_categories.db'],
            rootDir,
            dataDir,
            log: { warn: (m) => msgs.push(m) },
        });

        assert.equal(flagged, 0);
        assert.deepEqual(msgs, []);
    } finally {
        cleanup();
    }
});

test('warnLegacyDataFiles — علامة إقرار قديمة (الجذر اتغير بعد كده) → بيبّه تاني', () => {
    const { rootDir, dataDir, cleanup } = makeWarnSandbox();
    try {
        writeFileSync(join(rootDir, 'punisher.db'), Buffer.from('stale-marker-state'));
        writeFileSync(
            join(dataDir, LEGACY_ACK_MARKER),
            JSON.stringify({ 'punisher.db': sha256File(join(rootDir, 'punisher.db')) })
        );
        // النسخة القديمة في الجذر اتغيرت بعد ما اتسجل الإقرار
        writeFileSync(join(rootDir, 'punisher.db'), Buffer.from('changed-after-ack'));

        const flagged = warnLegacyDataFiles({
            legacyNames: ['punisher.db'],
            rootDir,
            dataDir,
            log: { warn: () => {} },
        });

        assert.equal(flagged, 1);
    } finally {
        cleanup();
    }
});

test('warnLegacyDataFiles — مفيش نسخ قديمة → صامت ويرجّع 0', () => {
    const { rootDir, dataDir, cleanup } = makeWarnSandbox();
    try {
        const flagged = warnLegacyDataFiles({
            rootDir,
            dataDir,
            log: { warn: () => { throw new Error('مفروض ميبّهش'); } },
        });

        assert.equal(flagged, 0);
    } finally {
        cleanup();
    }
});
