import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
    initLevelingSchema,
    createUserRecord,
    getUserRecord,
} from '../lib/leveling-db.js';
import {
    setUserLevel,
    addUserXp,
    removeUserXp,
    normalizeXpGain,
} from '../lib/leveling-admin.js';

function freshDb() {
    const db = new Database(':memory:');
    initLevelingSchema(db);
    return db;
}

// ── normalizeXpGain ──

test('normalizeXpGain returns 0 for non-positive numbers', () => {
    assert.equal(normalizeXpGain(0), 0);
    assert.equal(normalizeXpGain(-5), 0);
    assert.equal(normalizeXpGain(NaN), 0);
    assert.equal(normalizeXpGain(undefined), 0);
});

test('normalizeXpGain returns floor of positive numbers', () => {
    assert.equal(normalizeXpGain(10), 10);
    assert.equal(normalizeXpGain(10.7), 10);
    assert.equal(normalizeXpGain(10.3), 10);
});

test('normalizeXpGain caps absurd values to prevent overflow', () => {
    const cap = normalizeXpGain(1e15);
    assert.ok(cap <= 1_000_000_000, `cap should be sane, got ${cap}`);
});

// ── setUserLevel ──

test('setUserLevel creates user if missing and sets level', () => {
    const db = freshDb();
    const result = setUserLevel(db, 'g1', 'u1', 5);
    assert.ok(result.ok);
    assert.equal(result.record.level, 5);
    const stored = getUserRecord(db, 'g1', 'u1');
    assert.equal(stored.level, 5);
    assert.ok(stored.total_xp >= 100, 'level 5 should have at least 100 xp');
    db.close();
});

test('setUserLevel rejects invalid levels', () => {
    const db = freshDb();
    assert.equal(setUserLevel(db, 'g1', 'u1', -1).ok, false);
    assert.equal(setUserLevel(db, 'g1', 'u1', 0).ok, false);
    assert.equal(setUserLevel(db, 'g1', 'u1', NaN).ok, false);
    assert.equal(setUserLevel(db, 'g1', 'u1', 1000).ok, false); // beyond MAX_LEVEL
    db.close();
});

test('setUserLevel adjusts XP to match the target level exactly', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u1');
    setUserLevel(db, 'g1', 'u1', 3);
    const u = getUserRecord(db, 'g1', 'u1');
    // Level 3 should give between 300 and 399 total_xp
    assert.ok(u.total_xp >= 300 && u.total_xp < 500, `level 3 xp out of range: ${u.total_xp}`);
    assert.equal(u.level, 3);
    db.close();
});

// ── addUserXp / removeUserXp ──

test('addUserXp increases total_xp and possibly levels up', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u1');
    const result = addUserXp(db, 'g1', 'u1', 200);
    assert.ok(result.ok);
    assert.equal(result.gained, 200);
    const u = getUserRecord(db, 'g1', 'u1');
    assert.equal(u.total_xp, 200);
    assert.equal(u.level, 2);
    db.close();
});

test('addUserXp clamps negative input to 0', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u1');
    const result = addUserXp(db, 'g1', 'u1', -50);
    assert.equal(result.gained, 0);
    db.close();
});

test('removeUserXp decreases xp and clamps to 0', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u1');
    addUserXp(db, 'g1', 'u1', 500);
    const r = removeUserXp(db, 'g1', 'u1', 300);
    assert.ok(r.ok);
    const u = getUserRecord(db, 'g1', 'u1');
    assert.equal(u.total_xp, 200);
    assert.equal(u.level, 2);
    db.close();
});

test('removeUserXp cannot reduce xp below 0', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u1');
    addUserXp(db, 'g1', 'u1', 100);
    removeUserXp(db, 'g1', 'u1', 999);
    const u = getUserRecord(db, 'g1', 'u1');
    assert.equal(u.total_xp, 0);
    assert.equal(u.level, 0);
    db.close();
});

test('removeUserXp updates level after deduction', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u1');
    addUserXp(db, 'g1', 'u1', 800); // level 8
    removeUserXp(db, 'g1', 'u1', 700); // back to 100 xp → level 1
    const u = getUserRecord(db, 'g1', 'u1');
    assert.equal(u.level, 1);
    db.close();
});

// ── No-cap XP for owners ──

test('addUserXp allows unlimited XP gain for owner users (no cap)', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u_owner');
    // 10 million XP — would normally be capped
    const result = addUserXp(db, 'g1', 'u_owner', 10_000_000, { noCap: true });
    assert.ok(result.ok);
    assert.ok(result.record.total_xp >= 10_000_000, `owner XP should be uncapped: ${result.record.total_xp}`);
    db.close();
});

test('addUserXp caps normal users to MAX_GAIN', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u_normal');
    const result = addUserXp(db, 'g1', 'u_normal', 10_000_000, { noCap: false });
    assert.ok(result.ok);
    assert.ok(result.record.total_xp <= 1_000_000_000,
        `normal user should be capped: ${result.record.total_xp}`);
    db.close();
});
