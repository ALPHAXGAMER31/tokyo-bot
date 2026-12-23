// ═══════════════════════════════════════════════════════════════
//  اختبارات — الإغلاق النظيف (lib/db.js closeAll + سجل liveHandles)
// ═══════════════════════════════════════════════════════════════
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDb, liveHandles } from '../lib/db-common.js';
import { closeAll } from '../lib/db.js';

function makeTmpDir() {
    return mkdtempSync(path.join(tmpdir(), 'at-dbclose-'));
}

test('openDb بيسجّل المقابض غير الـreadonly بس في liveHandles', () => {
    const dir = makeTmpDir();
    const file = path.join(dir, 'reg.db');
    const w = openDb(file);
    try {
        const r = openDb(file, { readonly: true });
        r.close();
        assert.ok(liveHandles.has(w), 'المقبض ال writable لازم يتسجّل');
        assert.ok(!liveHandles.has(r), 'المقبض ال readonly ميتسجّلش');
        w.close();
    } finally {
        closeAll(); // تنظيف السجل بعد الاختبار
        rmSync(dir, { recursive: true, force: true });
    }
});

test('closeAll بتقفل كل المقابض المسجّلة وتقضم الـWAL', () => {
    const dir = makeTmpDir();
    const a = path.join(dir, 'a.db');
    const b = path.join(dir, 'b.db');

    const dbA = openDb(a);
    const dbB = openDb(b);
    dbA.exec('CREATE TABLE t (id INTEGER)');
    dbA.prepare('INSERT INTO t VALUES (1)').run();
    dbA.prepare('INSERT INTO t VALUES (2)').run();

    assert.ok(liveHandles.has(dbA) && liveHandles.has(dbB));
    closeAll();

    // هما الاتنين اتقفلوا فعلاً
    assert.equal(dbA.open, false, 'dbA لازم تكون مقفولة');
    assert.equal(dbB.open, false, 'dbB لازم تكون مقفولة');
    // والسجل فضى
    assert.equal(liveHandles.size, 0);
    // الـ-wal اتقضم: إما اتشال أو حجمه صفر (مفيش تضخم)
    for (const f of [a, b]) {
        const wal = f + '-wal';
        if (existsSync(wal)) {
            assert.equal(statSync(wal).size, 0, 'الـ-wal لازم يكون مضغوط (0 بايت) أو مش موجود');
        }
    }
    // الداتا لسه موجودة بعد الإغلاق (checkpoint نجح مش ضاع حاجة)
    const ro = openDb(a, { readonly: true, fileMustExist: true });
    assert.equal(ro.prepare('SELECT COUNT(*) c FROM t').get().c, 2);
    ro.close();
    rmSync(dir, { recursive: true, force: true });
});

test('closeAll آمنة على المقابض المغلقة مسبقاً وماتكسرش حاجة لو مفيش حاجة مفتوحة', () => {
    const dir = makeTmpDir();
    const file = path.join(dir, 'dead.db');
    const db = openDb(file);
    db.close(); // اتقفلت صراحة من الكود بتاعها — مقبض ميت في السجل

    // مفروض مايكسرش حاجة ويشيل المقبض الميت من السجل
    closeAll();
    assert.equal(liveHandles.size, 0);
    closeAll(); // تاني على سجل فاضي — no-op
    assert.equal(liveHandles.size, 0);
    rmSync(dir, { recursive: true, force: true });
});
