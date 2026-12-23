// ═══════════════════════════════════════════════════════════════
//  اختبارات المرحلة 5 — lib/db-common.js (إدارة قواعد البيانات)
// ═══════════════════════════════════════════════════════════════
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
    openDb,
    projectDataDir,
    listDbFiles,
    dbFileCount,
    dbIntegrityCheck,
} from '../lib/db-common.js';

function makeTmpDir() {
    return mkdtempSync(path.join(tmpdir(), 'at-dbcommon-'));
}

test('openDb يطبّق إعدادات الأداء (WAL/busy_timeout/synchronous/cache)', () => {
    const dir = makeTmpDir();
    const file = path.join(dir, 'perf.db');
    const db = openDb(file);
    try {
        assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
        assert.equal(db.pragma('busy_timeout', { simple: true }), 5000);
        assert.ok([1, 'NORMAL'].includes(db.pragma('synchronous', { simple: true })));
        assert.equal(db.pragma('cache_size', { simple: true }), 10000);
        // والقاعدة فعلاً شغالة
        db.exec('CREATE TABLE t (id INTEGER)');
        db.prepare('INSERT INTO t VALUES (?)').run(1);
        assert.equal(db.prepare('SELECT COUNT(*) c FROM t').get().c, 1);
    } finally {
        db.close();
        rmSync(dir, { recursive: true, force: true });
    }
});

test('openDb readonly ما بيطلعش pragmas وما بيفتحش الكتابة', () => {
    const dir = makeTmpDir();
    const file = path.join(dir, 'r.db');
    const w = openDb(file);
    w.exec('CREATE TABLE t (id INTEGER)');
    w.prepare('INSERT INTO t VALUES (1)').run();
    w.close();

    const r = openDb(file, { readonly: true });
    try {
        assert.equal(r.prepare('SELECT COUNT(*) c FROM t').get().c, 1);
        assert.throws(() => r.exec('INSERT INTO t VALUES (2)'));
    } finally {
        r.close();
        rmSync(dir, { recursive: true, force: true });
    }
});

test('openDb بيفتح ملفات موجودة بس (readonly+fileMustExist)', () => {
    const dir = makeTmpDir();
    const file = path.join(dir, 'must.db');
    const db = openDb(file);
    db.close();

    // موجود → يفتح عادي
    const ok = openDb(file, { readonly: true, fileMustExist: true });
    ok.close();
    // مش موجود → يرمي خطأ
    assert.throws(() => openDb(path.join(dir, 'nope.db'), { readonly: true, fileMustExist: true }));
    rmSync(dir, { recursive: true, force: true });
});

test('dbIntegrityCheck يرجّع ok على قاعدة سليمة و false على المفقودة', () => {
    const dir = makeTmpDir();
    const good = path.join(dir, 'good.db');
    const db = openDb(good);
    db.exec('CREATE TABLE t (id INTEGER)');
    db.close();

    assert.deepEqual(dbIntegrityCheck(good), { ok: true, result: 'ok' });
    assert.equal(dbIntegrityCheck(path.join(dir, 'missing.db')).ok, false);
    rmSync(dir, { recursive: true, force: true });
});

test('projectDataDir يحترم DATA_DIR أو يرجع <root>/data', () => {
    const root = makeTmpDir();
    const prev = process.env.DATA_DIR;
    try {
        delete process.env.DATA_DIR;
        assert.equal(projectDataDir(root), path.join(root, 'data'));

        process.env.DATA_DIR = 'custom-data';
        assert.equal(projectDataDir(root), path.join(root, 'custom-data'));

        if (tmpdir().length > 0) {
            process.env.DATA_DIR = tmpdir();
            assert.equal(projectDataDir(root), tmpdir());
        }
    } finally {
        if (prev === undefined) delete process.env.DATA_DIR;
        else process.env.DATA_DIR = prev;
        rmSync(root, { recursive: true, force: true });
    }
});

test('listDbFiles/dbFileCount بيعداوا ملفات .db بس', () => {
    const dir = makeTmpDir();
    writeFileSync(path.join(dir, 'a.db'), 'x');
    writeFileSync(path.join(dir, 'b.db-wal'), 'x'); // مش .db حقيقي
    writeFileSync(path.join(dir, 'c.txt'), 'x');

    assert.deepEqual(listDbFiles(dir), ['a.db']);
    assert.equal(dbFileCount(dir), 1);
    rmSync(dir, { recursive: true, force: true });
});