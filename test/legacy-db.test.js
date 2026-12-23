// ═══════════════════════════════════════════════════════════════
//  اختبارات lib/legacy-db.js + scripts/migrate-legacy-db.js
//  كل الدمج بيحصل على fixtures مؤقتة في temp — عمرها ما بتلمس data/
// ═══════════════════════════════════════════════════════════════
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';

import {
    listTables,
    tableRowCounts,
    describeDatabase,
    schemaIssuesForFiles,
    checkpointWal,
    mergeDatabases,
} from '../lib/legacy-db.js';
import { LEGACY_ACK_MARKER, sha256File } from '../lib/data-dir.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const WARN_SCHEMA = 'CREATE TABLE warnings (id INTEGER PRIMARY KEY, warn_count INTEGER)';

function buildDb(filePath, tables) {
    const db = new Database(filePath);
    try {
        for (const { name, schema, rows = [] } of tables) {
            db.exec(schema);
            if (rows.length) {
                const stmt = db.prepare(
                    `INSERT INTO ${name} VALUES (${new Array(rows[0].length).fill('?').join(',')})`
                );
                for (const r of rows) stmt.run(...r);
            }
        }
    } finally {
        db.close();
    }
}

function makeDir(prefix) {
    return mkdtempSync(join(tmpdir(), prefix));
}

function idsOf(filePath, table) {
    const db = new Database(filePath, { readonly: true });
    try {
        return db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all();
    } finally {
        db.close();
    }
}

test('describeDatabase بيرجع الجداول (مرتبة) وعدد الصفوف لكل جدول', () => {
    const dir = makeDir('lg-desc-');
    try {
        const file = join(dir, 'x.db');
        buildDb(file, [
            { name: 'warnings', schema: WARN_SCHEMA, rows: [[1, 2], [2, 5]] },
            { name: 'empty_t', schema: 'CREATE TABLE empty_t (x INTEGER)' },
        ]);

        const desc = describeDatabase(file);
        assert.deepEqual(desc.tables, ['empty_t', 'warnings']);
        assert.deepEqual(desc.rows, { empty_t: 0, warnings: 2 });
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('tableRowCounts/listTables على connection مفتوح', () => {
    const dir = makeDir('lg-counts-');
    try {
        const file = join(dir, 'x.db');
        buildDb(file, [{ name: 't', schema: 'CREATE TABLE t (a)', rows: [['x'], ['y'], ['z']] }]);
        const db = new Database(file, { readonly: true });
        try {
            assert.deepEqual(listTables(db), ['t']);
            assert.deepEqual(tableRowCounts(db), { t: 3 });
        } finally {
            db.close();
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('mergeDatabases — INSERT OR IGNORE: صفوف الهدف هي الغالبة والموجود يتضاف بس', () => {
    const dir = makeDir('lg-merge-');
    try {
        const target = join(dir, 'target.db');
        const legacy = join(dir, 'legacy.db');
        buildDb(target, [{ name: 't', schema: 'CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)', rows: [[1, 'target1'], [2, 'target2']] }]);
        buildDb(legacy, [{ name: 't', schema: 'CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)', rows: [[2, 'legacy2'], [3, 'legacy3']] }]);

        const res = mergeDatabases(target, legacy);
        assert.equal(res.inserted, 1);
        assert.deepEqual(res.tables, [{ name: 't', legacyRows: 2, inserted: 1 }]);

        const rows = idsOf(target, 't');
        assert.equal(rows.length, 3);
        assert.deepEqual(rows.map((r) => r.name), ['target1', 'target2', 'legacy3']); // 2 فضل target2
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('mergeDatabases — تعارض تعريف جدول → رفض والملف سليم', () => {
    const dir = makeDir('lg-conflict-');
    try {
        const target = join(dir, 'target.db');
        const legacy = join(dir, 'legacy.db');
        buildDb(target, [{ name: 't', schema: 'CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)', rows: [[1, 'a']] }]);
        buildDb(legacy, [{ name: 't', schema: 'CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, extra TEXT)', rows: [[9, 'b', 'c']] }]);

        assert.throws(() => mergeDatabases(target, legacy), /schema/);
        // الملف المستهدف ما اتلمسش
        assert.equal(idsOf(target, 't').length, 1);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('mergeDatabases — جدول موجود في القديمة ومش في الهدف → رفض', () => {
    const dir = makeDir('lg-missing-');
    try {
        const target = join(dir, 'target.db');
        const legacy = join(dir, 'legacy.db');
        buildDb(target, [{ name: 't', schema: 'CREATE TABLE t (id INTEGER PRIMARY KEY)' }]);
        buildDb(legacy, [
            { name: 't', schema: 'CREATE TABLE t (id INTEGER PRIMARY KEY)' },
            { name: 'other', schema: 'CREATE TABLE other (x)' },
        ]);

        assert.throws(() => mergeDatabases(target, legacy), /other/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('schemaIssuesForFiles — بيرجع الفروقات من غير أي تعديل', () => {
    const dir = makeDir('lg-schemacheck-');
    try {
        const a = join(dir, 'a.db');
        const b = join(dir, 'b.db');
        buildDb(a, [{ name: 't', schema: 'CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)' }]);
        buildDb(b, [{ name: 't', schema: 'CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)' }]);
        assert.deepEqual(schemaIssuesForFiles(a, b), []);

        buildDb(a, [{ name: 'extra', schema: 'CREATE TABLE extra (x)' }]);
        assert.equal(schemaIssuesForFiles(a, b).length, 1);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('checkpointWal بتفريغ الـWAL والبيانات تفضل سليمة', () => {
    const dir = makeDir('lg-checkpoint-');
    try {
        const file = join(dir, 'x.db');
        buildDb(file, [{ name: 't', schema: 'CREATE TABLE t (a)', rows: [['v1']] }]);
        checkpointWal(file);
        assert.deepEqual(idsOf(file, 't'), [{ a: 'v1' }]);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

// ═══════════════════════════════════════════════════════════════
//  E2E — تشغيل السكربت نفسه (child process) على fixtures مؤقتة
// ═══════════════════════════════════════════════════════════════

function runScript(extraArgs, rootDir, dataDir) {
    return spawnSync(
        process.execPath,
        [
            join(ROOT, 'scripts', 'migrate-legacy-db.js'),
            ...extraArgs,
            `--root=${rootDir}`,
            `--data=${dataDir}`,
        ],
        { encoding: 'utf8' }
    );
}

test('migrate-legacy-db.js — DRY-RUN بيطبع الأرقام ومش بيلمس أي حاجة', () => {
    const rootDir = makeDir('lg-e2e-root-');
    const dataDir = makeDir('lg-e2e-data-');
    try {
        buildDb(join(rootDir, 'punisher.db'), [{ name: 'warnings', schema: WARN_SCHEMA, rows: [[1, 1], [2, 2]] }]);
        buildDb(join(dataDir, 'punisher.db'), [{ name: 'warnings', schema: WARN_SCHEMA, rows: [[2, 9], [3, 3]] }]);
        const liveBefore = readFileSync(join(dataDir, 'punisher.db'));

        const r = runScript(['--db=punisher.db'], rootDir, dataDir);
        assert.equal(r.status, 0, r.stderr || r.stdout);
        assert.match(r.stdout, /DRY-RUN/);
        assert.match(r.stdout, /punisher\.db/);
        assert.match(r.stdout, /صفوف القديمة/);
        assert.match(r.stdout, /warnings=2/);
        assert.match(r.stdout, /warnings=2/); // الفعّالة كمان 2
        // مفيش أي تغيير
        assert.ok(readFileSync(join(dataDir, 'punisher.db')).equals(liveBefore));
        assert.ok(existsSync(join(rootDir, 'punisher.db')));
        assert.ok(!existsSync(join(dataDir, LEGACY_ACK_MARKER)));
    } finally {
        rmSync(rootDir, { recursive: true, force: true });
        rmSync(dataDir, { recursive: true, force: true });
    }
});

test('migrate-legacy-db.js --apply بيدمج + باك أب + علامة إقرار + النسخة القديمة بتضل', () => {
    const rootDir = makeDir('lg-e2e-root-');
    const dataDir = makeDir('lg-e2e-data-');
    try {
        const legacyPath = join(rootDir, 'punisher.db');
        const livePath = join(dataDir, 'punisher.db');
        buildDb(legacyPath, [{ name: 'warnings', schema: WARN_SCHEMA, rows: [[1, 1], [2, 2], [3, 3]] }]);
        buildDb(livePath, [{ name: 'warnings', schema: WARN_SCHEMA, rows: [[2, 99], [4, 4]] }]);

        const r = runScript(['--db=punisher.db', '--apply'], rootDir, dataDir);
        assert.equal(r.status, 0, r.stderr || r.stdout);
        assert.match(r.stdout, /تم الدمج/);
        assert.match(r.stdout, /المجموع المضاف: 2 صف/);

        // الدمج: الهدف كسب (2=99) + القديمة اتضافت (1,3)
        const rows = idsOf(livePath, 'warnings');
        assert.deepEqual(rows.map((x) => x.id).sort(), [1, 2, 3, 4]);
        assert.equal(rows.find((x) => x.id === 2).warn_count, 99);

        // باك أب زمني للنسختين
        assert.ok(readdirSync(rootDir).some((f) => f.includes('punisher.db.migrate-backup-')));
        assert.ok(readdirSync(dataDir).some((f) => f.includes('punisher.db.migrate-backup-')));

        // علامة الإقرار بنفس sha القديمة
        const marker = JSON.parse(readFileSync(join(dataDir, LEGACY_ACK_MARKER), 'utf8'));
        assert.equal(marker['punisher.db'], sha256File(legacyPath));

        // النسخة القديمة لسه في مكانها (عمرها ما بتتشال)
        assert.ok(existsSync(legacyPath));
    } finally {
        rmSync(rootDir, { recursive: true, force: true });
        rmSync(dataDir, { recursive: true, force: true });
    }
});

test('migrate-legacy-db.js --apply مع تعارض schema → exit 1 والملف سليم', () => {
    const rootDir = makeDir('lg-e2e-root-');
    const dataDir = makeDir('lg-e2e-data-');
    try {
        const livePath = join(dataDir, 'punisher.db');
        buildDb(join(rootDir, 'punisher.db'), [{ name: 'warnings', schema: 'CREATE TABLE warnings (id INTEGER PRIMARY KEY, warn_count INTEGER, extra TEXT)' }]);
        buildDb(livePath, [{ name: 'warnings', schema: WARN_SCHEMA, rows: [[1, 1]] }]);
        const liveBefore = readFileSync(livePath);

        const r = runScript(['--db=punisher.db', '--apply'], rootDir, dataDir);
        assert.equal(r.status, 1);
        assert.match(r.stdout, /schema/);
        assert.ok(readFileSync(livePath).equals(liveBefore));
    } finally {
        rmSync(rootDir, { recursive: true, force: true });
        rmSync(dataDir, { recursive: true, force: true });
    }
});
