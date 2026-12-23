import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
    xpForMessage,
    xpForVoiceMinute,
    levelFromXp,
    formatOrdinal,
    shouldCountMessage,
} from '../lib/leveling.js';
import {
    initLevelingSchema,
    addMessageXp,
    addVoiceXp,
    getUserRecord,
    getLeaderboard,
    createUserRecord,
    setAutoRoleThreshold,
    rolesToAddForLevelUp,
} from '../lib/leveling-db.js';

function freshDb() {
    const db = new Database(':memory:');
    initLevelingSchema(db);
    return db;
}

// ── Integration: XP flow end-to-end ──

test('integration: 100 medium messages = level 1', () => {
    const db = freshDb();
    createUserRecord(db, 'g1', 'u1');
    for (let i = 0; i < 100; i++) {
        // Each medium message ~15-25 xp, with 15s cooldown simulated
        addMessageXp(db, 'g1', 'u1', xpForMessage('hello everyone welcome to the server'), 'c1', i * 1000);
    }
    const u = getUserRecord(db, 'g1', 'u1');
    assert.equal(u.level, 1, `should reach level 1 after ~100 messages (got ${u.level})`);
    db.close();
});

test('integration: voice XP counts only whole minutes', () => {
    const db = freshDb();
    const result = addVoiceXp(db, 'g1', 'u1', 5, xpForVoiceMinute());
    assert.equal(result.gained, 25);
    db.close();
});

test('integration: leaderboard reflects total_xp accurately', () => {
    const db = freshDb();
    addMessageXp(db, 'g1', 'alice', 1000, 'c1', 1);
    addMessageXp(db, 'g1', 'bob',   500, 'c1', 1);
    const board = getLeaderboard(db, 'g1', 10);
    assert.equal(board[0].user_id, 'alice');
    assert.equal(board[1].user_id, 'bob');
    db.close();
});

test('integration: formatOrdinal handles Arabic in leaderboard display', () => {
    assert.equal(formatOrdinal(1), '١');
    assert.equal(formatOrdinal(2), '٢');
    assert.equal(formatOrdinal(10), '١٠');
    assert.equal(formatOrdinal(46), '٤٦');
    assert.equal(formatOrdinal(123), '١٢٣');
});

test('integration: auto-role escalation on level-up', () => {
    const db = freshDb();
    setAutoRoleThreshold(db, 'g1', 3, 'role_lvl3');
    setAutoRoleThreshold(db, 'g1', 5, 'role_lvl5');

    // From level 0 → 5 by voice XP
    const result = addVoiceXp(db, 'g1', 'u1', 5); // 25 xp, no level up
    assert.ok(!result.leveled_up);

    const bigResult = addVoiceXp(db, 'g1', 'u1', 100); // 500 xp, level 5
    assert.ok(bigResult.leveled_up);

    const crossed = rolesToAddForLevelUp(db, 'g1', 0, bigResult.new_level);
    const levels = crossed.map(r => r.level).sort((a, b) => a - b);
    assert.deepEqual(levels, [3, 5]);
    db.close();
});

test('integration: shouldCountMessage and addMessageXp agree on validity', () => {
    const db = freshDb();
    const message = {
        author: { bot: false, id: 'u1' },
        content: 'this is a real message from a real user',
        guild: { id: 'g1' },
        channel: { id: 'c1' },
        attachments: new Map(),
    };
    assert.equal(shouldCountMessage(message), true);
    createUserRecord(db, 'g1', 'u1');
    const r = addMessageXp(db, 'g1', 'u1', xpForMessage(message.content, false), 'c1', 1);
    assert.ok(r.gained > 0, 'integration: valid message should give xp');
    db.close();
});

test('integration: bot messages never get XP', () => {
    const db = freshDb();
    const botMessage = {
        author: { bot: true, id: 'bot1' },
        content: 'hello from a bot',
        guild: { id: 'g1' },
        channel: { id: 'c1' },
    };
    assert.equal(shouldCountMessage(botMessage), false);
    db.close();
});

test('integration: command messages never get XP', () => {
    const cmdMessage = {
        author: { bot: false, id: 'u1' },
        content: '/rank',
        guild: { id: 'g1' },
        channel: { id: 'c1' },
    };
    assert.equal(shouldCountMessage(cmdMessage), false);
    assert.equal(xpForMessage('/rank', false), 0, 'commands start with / → no xp');
});

test('integration: total_xp never decreases', () => {
    const db = freshDb();
    addMessageXp(db, 'g1', 'u1', 100, 'c1', 1);
    const before = getUserRecord(db, 'g1', 'u1').total_xp;
    // Spam the same channel with cooldown — no xp added but total_xp unchanged
    for (let i = 0; i < 20; i++) {
        addMessageXp(db, 'g1', 'u1', 50, 'c1', 1 + i);
    }
    const after = getUserRecord(db, 'g1', 'u1').total_xp;
    assert.ok(after >= before, `total_xp should not decrease (${before} → ${after})`);
    db.close();
});

test('integration: levelFromXp matches DB-recorded levels', () => {
    const db = freshDb();
    addMessageXp(db, 'g1', 'u1', 850, 'c1', 1);
    const u = getUserRecord(db, 'g1', 'u1');
    assert.equal(u.level, levelFromXp(u.total_xp));
    db.close();
});
