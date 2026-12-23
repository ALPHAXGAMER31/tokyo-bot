import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { initWarningsLogSchema, logWarning, purgeOldWarnings } from '../lib/warnings-db.js';

function freshDb() {
    const db = new Database(':memory:');
    initWarningsLogSchema(db);
    // نفس schema جدول warnings في punisher.db
    db.exec(`CREATE TABLE warnings (user_id TEXT, guild_id TEXT, warn_count INTEGER);`);
    return db;
}

function insertLogAt(db, userId, guildId, sqlModifier, reason = null) {
    const info = db.prepare(
        `INSERT INTO warnings_log (user_id, guild_id, reason) VALUES (?, ?, ?)`
    ).run(userId, guildId, reason);
    if (sqlModifier) {
        db.prepare(`UPDATE warnings_log SET warned_at = datetime('now', ?) WHERE id = ?`).run(sqlModifier, info.lastInsertRowid);
    }
    return info.lastInsertRowid;
}

test('initWarningsLogSchema creates warnings_log with indexes', () => {
    const db = freshDb();
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(t => t.name);
    assert.ok(tables.includes('warnings_log'));
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='warnings_log'").all().map(i => i.name);
    assert.ok(indexes.some(n => n.includes('warned_at')));
    db.close();
});

test('logWarning inserts a record and returns its id', () => {
    const db = freshDb();
    const id = logWarning(db, 'u3', 'g1', 'سبب الاختبار');
    assert.ok(id > 0);
    const row = db.prepare('SELECT * FROM warnings_log WHERE id=?').get(id);
    assert.equal(row.user_id, 'u3');
    assert.equal(row.guild_id, 'g1');
    assert.equal(row.reason, 'سبب الاختبار');
    db.close();
});

test('purgeOldWarnings removes expired logs and recomputes warn_count', () => {
    const db = freshDb();
    insertLogAt(db, 'u1', 'g1', '-40 days', 'قديم'); // أقدم من 30 يوم
    insertLogAt(db, 'u1', 'g1', null, 'جديد');       // الآن
    db.prepare("INSERT INTO warnings (user_id, guild_id, warn_count) VALUES ('u1','g1',2)").run();

    const res = purgeOldWarnings(db, 30);
    assert.equal(res.expired, 1);
    assert.equal(res.removed, 0);
    const count = db.prepare("SELECT warn_count FROM warnings WHERE user_id='u1' AND guild_id='g1'").get().warn_count;
    assert.equal(count, 1); // اتعدل من 2 → 1 (القديم اتشال)
    db.close();
});

test('purgeOldWarnings removes user counter when all warnings expire', () => {
    const db = freshDb();
    insertLogAt(db, 'u2', 'g1', '-60 days');
    db.prepare("INSERT INTO warnings (user_id, guild_id, warn_count) VALUES ('u2','g1',1)").run();

    const res = purgeOldWarnings(db, 30);
    assert.equal(res.expired, 1);
    assert.equal(res.removed, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM warnings').get().c, 0);
    db.close();
});