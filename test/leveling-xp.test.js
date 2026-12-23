import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
    initLevelingSchema,
    addMessageXp,
    setXpBoost,
    removeXpBoost,
    listXpBoosts,
    hasAnyXpBoost,
    maxBoostForRoles,
} from '../lib/leveling-db.js';

function freshDb() {
    const db = new Database(':memory:');
    initLevelingSchema(db);
    return db;
}

test('initLevelingSchema creates leveling_xp_boosts table', () => {
    const db = freshDb();
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((t) => t.name);
    assert.ok(tables.includes('leveling_xp_boosts'));
    db.close();
});

test('setXpBoost / listXpBoosts / maxBoostForRoles round-trip', () => {
    const db = freshDb();
    setXpBoost(db, 'g1', 'r1', 1.5);
    setXpBoost(db, 'g1', 'r2', 2);
    setXpBoost(db, 'g2', 'r1', 3); // قيلد مختلف معزول

    const rows = listXpBoosts(db, 'g1');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].role_id, 'r2'); // مرتبة تنازلياً
    assert.equal(rows[0].multiplier, 2);

    assert.equal(maxBoostForRoles(db, 'g1', ['r1', 'r2']), 2);
    assert.equal(maxBoostForRoles(db, 'g1', ['r1']), 1.5);
    assert.equal(maxBoostForRoles(db, 'g1', []), 1);
    assert.equal(maxBoostForRoles(db, 'g1', ['rx']), 1);
    assert.equal(hasAnyXpBoost(db, 'g1'), true);
    assert.equal(hasAnyXpBoost(db, 'g2'), true);
    assert.equal(hasAnyXpBoost(db, 'g3'), false);
    db.close();
});

test('setXpBoost overwrites existing value on conflict', () => {
    const db = freshDb();
    setXpBoost(db, 'g1', 'r1', 1.5);
    setXpBoost(db, 'g1', 'r1', 3);
    const rows = listXpBoosts(db, 'g1');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].multiplier, 3);
    db.close();
});

test('removeXpBoost removes a single boost', () => {
    const db = freshDb();
    setXpBoost(db, 'g1', 'r1', 1.5);
    setXpBoost(db, 'g1', 'r2', 2);
    removeXpBoost(db, 'g1', 'r1');
    assert.equal(hasAnyXpBoost(db, 'g1'), true);
    assert.equal(maxBoostForRoles(db, 'g1', ['r1', 'r2']), 2);
    removeXpBoost(db, 'g1', 'r2');
    assert.equal(hasAnyXpBoost(db, 'g1'), false);
    db.close();
});

test('setXpBoost rejects multiplier below 1', () => {
    const db = freshDb();
    assert.throws(() => setXpBoost(db, 'g1', 'r1', 0.5));
    assert.throws(() => setXpBoost(db, 'g1', 'r1', Number.NaN));
    db.close();
});

test('global anti-spam: same user cannot gain in two channels inside the window', () => {
    const db = freshDb();
    const t0 = 1000;
    const first = addMessageXp(db, 'g1', 'u1', 20, 'c1', t0);
    assert.equal(first.gained, 20);

    // قفزة لقناة تانية خلال المهلة → ممنوعة (منع سبام النقاط، بند 86)
    const second = addMessageXp(db, 'g1', 'u1', 20, 'c2', t0 + 5_000);
    assert.equal(second.gained, 0);

    // مستخدم مختلف في نفس اللحظة → مسموح (الـ cooldown لكل مستخدم)
    const other = addMessageXp(db, 'g1', 'u2', 20, 'c2', t0 + 5_000);
    assert.equal(other.gained, 20);

    // بعد مرور المهلة (15 ثانية) → مسموح تاني
    const third = addMessageXp(db, 'g1', 'u1', 20, 'c2', t0 + 16_000);
    assert.equal(third.gained, 20);
    db.close();
});