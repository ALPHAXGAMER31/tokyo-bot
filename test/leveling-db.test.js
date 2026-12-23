import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
    createUserRecord,
    getUserRecord,
    addMessageXp,
    addVoiceXp,
    getLeaderboard,
    countUsersInGuild,
    setAutoRoleThreshold,
    removeAutoRoleThreshold,
    listAutoRoleThresholds,
    cooldownAllows,
    markCooldown,
    shouldAwardXpFromCooldown,
    initLevelingSchema,
} from '../lib/leveling-db.js';

function freshDb() {
    const db = new Database(':memory:');
    initLevelingSchema(db);
    return db;
}

test('initLevelingSchema creates the expected tables', () => {
    const db = freshDb();
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(t => t.name);
    assert.ok(tables.includes('leveling_users'));
    assert.ok(tables.includes('leveling_cooldowns'));
    assert.ok(tables.includes('leveling_auto_roles'));
    db.close();
});

test('createUserRecord inserts a new user with zero xp', () => {
    const db = freshDb();
    const user = createUserRecord(db, 'g1', 'u1');
    assert.equal(user.guild_id, 'g1');
    assert.equal(user.user_id, 'u1');
    assert.equal(user.xp, 0);
    assert.equal(user.total_xp, 0);
    db.close();
});

test('createUserRecord is idempotent', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u1');
    createUserRecord(db, 'g1', 'u1');
    const count = db.prepare('SELECT COUNT(*) AS c FROM leveling_users').get().c;
    assert.equal(count, 1);
    db.close();
});

test('addMessageXp awards xp and increments total_xp', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u1');
    const result = addMessageXp(db, 'g1', 'u1', 25);
    assert.ok(result.gained >= 15 && result.gained <= 35, `expected 15..35, got ${result.gained}`);
    assert.equal(result.total_xp, result.gained);
    const stored = getUserRecord(db, 'g1', 'u1');
    assert.equal(stored.xp, result.gained);
    assert.equal(stored.total_xp, result.gained);
    db.close();
});

test('addMessageXp returns level when leveling up', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u1');
    // Bring user close to level 1 (100 xp)
    addMessageXp(db, 'g1', 'u1', 90);
    const result = addMessageXp(db, 'g1', 'u1', 30);
    assert.ok(result.leveled_up, 'should level up');
    assert.equal(result.new_level, 1);
    db.close();
});

test('addMessageXp respects per-channel cooldown (15s)', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u1');
    const first = addMessageXp(db, 'g1', 'u1', 20, 'c1', 1000);
    const second = addMessageXp(db, 'g1', 'u1', 20, 'c1', 1005); // 5s later
    assert.ok(first.gained > 0);
    assert.equal(second.gained, 0, 'second message within cooldown should give no xp');
    const third = addMessageXp(db, 'g1', 'u1', 20, 'c1', 20000); // 20s later
    assert.ok(third.gained > 0, 'message after cooldown should give xp');
    db.close();
});

test('addMessageXp cooldown is per-user per-channel', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u1');
    createUserRecord(db, 'g1', 'u2');
    addMessageXp(db, 'g1', 'u1', 20, 'c1', 1000);
    const other = addMessageXp(db, 'g1', 'u2', 20, 'c1', 1005);
    assert.ok(other.gained > 0, 'different user should bypass cooldown');
    db.close();
});

test('addVoiceXp adds xp and increments total_xp', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u1');
    const result = addVoiceXp(db, 'g1', 'u1', 10); // 10 minutes
    assert.equal(result.gained, 10 * 5);
    assert.equal(result.total_xp, 10 * 5);
    db.close();
});

test('getLeaderboard ranks users by xp descending', () => {
    const db = freshDb();
    addMessageXp(db, 'g1', 'u1', 200);
    addMessageXp(db, 'g1', 'u2', 500);
    addMessageXp(db, 'g1', 'u3', 100);
    addMessageXp(db, 'g2', 'u9', 9999); // different guild, must not appear

    const board = getLeaderboard(db, 'g1', 10);
    assert.equal(board.length, 3);
    assert.equal(board[0].user_id, 'u2');
    assert.equal(board[1].user_id, 'u1');
    assert.equal(board[2].user_id, 'u3');
    db.close();
});

test('countUsersInGuild returns the number of records', () => {
    const db = freshDb();
    assert.equal(countUsersInGuild(db, 'g1'), 0);
    addMessageXp(db, 'g1', 'u1', 10);
    addMessageXp(db, 'g1', 'u2', 10);
    addMessageXp(db, 'g1', 'u3', 10);
    assert.equal(countUsersInGuild(db, 'g1'), 3);
    assert.equal(countUsersInGuild(db, 'g2'), 0);
    db.close();
});

test('auto-role thresholds can be set, listed, removed', () => {
    const db = freshDb();
    setAutoRoleThreshold(db, 'g1', 5, 'role5');
    setAutoRoleThreshold(db, 'g1', 10, 'role10');
    setAutoRoleThreshold(db, 'g1', 5, 'role5b'); // overwrite
    const list = listAutoRoleThresholds(db, 'g1');
    assert.equal(list.length, 2);
    assert.equal(list.find(r => r.level === 5).role_id, 'role5b');
    removeAutoRoleThreshold(db, 'g1', 5);
    const after = listAutoRoleThresholds(db, 'g1');
    assert.equal(after.length, 1);
    assert.equal(after[0].level, 10);
    db.close();
});

test('cooldown helpers work independently', () => {
    const db = freshDb();
    const key = 'g1:u1:c1';
    assert.ok(cooldownAllows(db, key, 1000));
    markCooldown(db, key, 1000);
    assert.ok(!cooldownAllows(db, key, 1005));
    assert.ok(cooldownAllows(db, key, 16001)); // 15s + 1ms later
    db.close();
});

test('shouldAwardXpFromCooldown is the legacy wrapper', () => {
    const db = freshDb();
    const key = 'g1:u1:c1';
    assert.ok(shouldAwardXpFromCooldown(db, key, 1000));
    assert.ok(!shouldAwardXpFromCooldown(db, key, 1005));
    assert.ok(shouldAwardXpFromCooldown(db, key, 17000)); // after 15s cooldown
    db.close();
});

test('addMessageXp is atomic — never loses data', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u1');
    addMessageXp(db, 'g1', 'u1', 20);
    addMessageXp(db, 'g1', 'u1', 20);
    addMessageXp(db, 'g1', 'u1', 20);
    const u = getUserRecord(db, 'g1', 'u1');
    assert.equal(u.xp, 60);
    assert.equal(u.total_xp, 60);
    db.close();
});
