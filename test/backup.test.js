import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import crypto from 'node:crypto';

import {
    ensureBackupDir,
    listBackups,
    pruneOldBackups,
    buildBackupFilename,
    sanitizeArchiveName,
    captureSqliteSnapshot,
    packBackupBundle,
    verifyBundle,
    sha256File,
    isLikelyCorruptBackup,
} from '../lib/backup.js';

function tmpdir() {
    return fsp.mkdtemp(path.join(os.tmpdir(), 'at-bak-'));
}

function makeSqlite(file) {
    const db = new Database(file);
    db.exec(`
        CREATE TABLE messages (
            id INTEGER PRIMARY KEY,
            author TEXT NOT NULL,
            body TEXT NOT NULL
        );
    `);
    const insert = db.prepare('INSERT INTO messages (author, body) VALUES (?, ?)');
    for (let i = 0; i < 50; i++) {
        insert.run('alice', `hello ${i}`);
        insert.run('bob',   `reply ${i}`);
    }
    db.close();
}

// ── ensureBackupDir ──

test('ensureBackupDir creates the directory if missing', async () => {
    const dir = await tmpdir();
    const target = path.join(dir, 'backups');
    assert.equal(fs.existsSync(target), false);
    const result = await ensureBackupDir(target);
    assert.equal(result, target);
    assert.equal(fs.existsSync(target), true);
    await fsp.rm(dir, { recursive: true, force: true });
});

test('ensureBackupDir is idempotent', async () => {
    const dir = await tmpdir();
    const target = path.join(dir, 'b');
    await ensureBackupDir(target);
    const r2 = await ensureBackupDir(target);
    assert.equal(r2, target);
    await fsp.rm(dir, { recursive: true, force: true });
});

// ── buildBackupFilename ──

test('buildBackupFilename uses the db name and timestamp', () => {
    const name = buildBackupFilename({ dbName: 'welcome', date: new Date('2026-10-07T03:00:00Z') });
    assert.match(name, /^welcome-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.bak$/);
});

// ── sanitizeArchiveName ──

test('sanitizeArchiveName strips path separators and leading dots', () => {
    assert.equal(sanitizeArchiveName('a/b\\c'), 'a_b_c');
    // Leading dots are also replaced to avoid '..' traversal names.
    assert.equal(sanitizeArchiveName('../etc/passwd'), '__etc_passwd');
});

// ── sha256File ──

test('sha256File returns a 64-char hex digest', async () => {
    const dir = await tmpdir();
    const p = path.join(dir, 'x.bin');
    await fsp.writeFile(p, 'hello');
    const hex = await sha256File(p);
    assert.equal(hex.length, 64);
    assert.match(hex, /^[a-f0-9]+$/);
    // Known value for "hello"
    assert.equal(hex, crypto.createHash('sha256').update('hello').digest('hex'));
    await fsp.rm(dir, { recursive: true, force: true });
});

// ── captureSqliteSnapshot ──

test('captureSqliteSnapshot produces a valid sqlite copy', async () => {
    const dir = await tmpdir();
    const dbPath = path.join(dir, 'src.db');
    makeSqlite(dbPath);

    const snap = await captureSqliteSnapshot(dbPath, { reason: 'manual' });
    assert.ok(snap.filePath, 'snapshot file should exist');

    const db = new Database(snap.filePath, { readonly: true });
    const rows = db.prepare('SELECT COUNT(*) AS n FROM messages').get();
    assert.equal(rows.n, 100);
    db.close();

    await fsp.rm(dir, { recursive: true, force: true });
});

test('captureSqliteSnapshot rejects missing source db', async () => {
    const dir = await tmpdir();
    await assert.rejects(
        () => captureSqliteSnapshot(path.join(dir, 'nope.db')),
        /not found|ENOENT|missing/i,
    );
    await fsp.rm(dir, { recursive: true, force: true });
});

test('captureSqliteSnapshot uses online backup so writers are not blocked', async () => {
    const dir = await tmpdir();
    const dbPath = path.join(dir, 'live.db');
    const db = new Database(dbPath);
    db.exec('CREATE TABLE t(x);');
    const snap = await captureSqliteSnapshot(dbPath);
    assert.ok(fs.statSync(snap.filePath).size > 0);

    // Original is still usable.
    db.prepare('INSERT INTO t VALUES (1)').run();
    const r = db.prepare('SELECT COUNT(*) AS n FROM t').get();
    assert.equal(r.n, 1);
    db.close();
    await fsp.rm(dir, { recursive: true, force: true });
});

// ── packBackupBundle / verifyBundle ──
//
// Bundle format: the .bak is the raw snapshot. A sidecar .sha256
// file holds the manifest + checksum. verifyBundle() reads the
// .bak and the sidecar and confirms they match.

test('packBackupBundle produces a .bak + .sha256 sidecar with manifest', async () => {
    const dir = await tmpdir();
    const dbPath = path.join(dir, 'welcome.db');
    makeSqlite(dbPath);

    const snap = await captureSqliteSnapshot(dbPath);
    const out = path.join(dir, 'bundle.bak');
    const { manifest, archivePath, bytes, sidecarPath } = await packBackupBundle({
        snapshotPath: snap.filePath,
        archivePath: out,
        dbName: 'welcome',
        reason: 'test',
    });

    assert.equal(archivePath, out);
    assert.ok(bytes > 0, 'archive should be non-empty');
    assert.ok(fs.existsSync(sidecarPath), 'sidecar manifest should exist');
    assert.equal(manifest.dbName, 'welcome');
    assert.ok(manifest.originalBytes > 0);
    assert.match(manifest.sha256, /^[a-f0-9]{64}$/);

    const re = await verifyBundle(out);
    assert.equal(re.ok, true);
    assert.equal(re.manifest.dbName, 'welcome');
    assert.match(re.manifest.sha256, /^[a-f0-9]{64}$/);

    await fsp.rm(dir, { recursive: true, force: true });
});

test('verifyBundle detects a tampered .bak', async () => {
    const dir = await tmpdir();
    const dbPath = path.join(dir, 'welcome.db');
    makeSqlite(dbPath);

    const snap = await captureSqliteSnapshot(dbPath);
    const out = path.join(dir, 'bundle.bak');
    await packBackupBundle({
        snapshotPath: snap.filePath,
        archivePath: out,
        dbName: 'welcome',
    });

    // Corrupt one byte deep inside the file.
    const buf = await fsp.readFile(out);
    const idx = Math.floor(buf.length / 2);
    buf[idx] = buf[idx] ^ 0xFF;
    await fsp.writeFile(out, buf);

    const r = await verifyBundle(out);
    assert.equal(r.ok, false, 'verify should detect tampering');

    await fsp.rm(dir, { recursive: true, force: true });
});

// ── listBackups / pruneOldBackups ──

test('listBackups returns sorted newest-first by mtime', async () => {
    const dir = await tmpdir();
    const a = path.join(dir, 'a.bak');
    const b = path.join(dir, 'b.bak');
    const c = path.join(dir, 'c.bak');
    await fsp.writeFile(a, 'a');
    await fsp.writeFile(b, 'b');
    await fsp.writeFile(c, 'c');
    await fsp.utimes(a, 1_000, 1_000);
    await fsp.utimes(b, 3_000, 3_000);
    await fsp.utimes(c, 2_000, 2_000);

    const list = await listBackups(dir);
    assert.deepEqual(list.map(x => x.name), ['b.bak', 'c.bak', 'a.bak']);
    await fsp.rm(dir, { recursive: true, force: true });
});

test('pruneOldBackups keeps the newest N', async () => {
    const dir = await tmpdir();
    for (let i = 0; i < 5; i++) {
        const p = path.join(dir, `f${i}.bak`);
        await fsp.writeFile(p, 'x');
        await fsp.utimes(p, (i + 1) * 1000, (i + 1) * 1000);
    }
    const removed = await pruneOldBackups(dir, { keep: 2 });
    const remaining = (await fsp.readdir(dir)).sort();
    assert.equal(remaining.length, 2);
    assert.ok(remaining.includes('f3.bak') && remaining.includes('f4.bak'));
    assert.equal(removed.length, 3);
    await fsp.rm(dir, { recursive: true, force: true });
});

// ── isLikelyCorruptBackup ──

test('isLikelyCorruptBackup flags tiny files', () => {
    assert.equal(isLikelyCorruptBackup(Buffer.from('hi')), true);
    assert.equal(isLikelyCorruptBackup(Buffer.alloc(0)), true);
});

test('isLikelyCorruptBackup allows real sqlite magic', () => {
    const sqliteMagic = Buffer.concat([
        Buffer.from('SQLite format 3\0'),
        Buffer.alloc(100, 0),
    ]);
    assert.equal(isLikelyCorruptBackup(sqliteMagic), false);
});
