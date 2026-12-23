import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { initLevelingSchema } from '../lib/leveling-db.js';
import {
    getDebugStats,
} from '../lib/leveling-admin.js';
import { addMessageXp } from '../lib/leveling-db.js';

function freshDb() {
    const db = new Database(':memory:');
    initLevelingSchema(db);
    return db;
}

test('getDebugStats returns zero counts on empty db', () => {
    const db = freshDb();
    const stats = getDebugStats(db, 'g1');
    assert.equal(stats.userCount, 0);
    assert.equal(stats.totalXpInGuild, 0);
    assert.deepEqual(stats.recentUsers, []);
    db.close();
});

test('getDebugStats reports correct user count and total XP', () => {
    const db = freshDb();
    addMessageXp(db, 'g1', 'u1', 100);
    addMessageXp(db, 'g1', 'u2', 200);
    addMessageXp(db, 'g1', 'u3', 50);
    const stats = getDebugStats(db, 'g1');
    assert.equal(stats.userCount, 3);
    assert.equal(stats.totalXpInGuild, 350);
    assert.equal(stats.recentUsers.length, 3);
    db.close();
});

test('getDebugStats scopes to a single guild', () => {
    const db = freshDb();
    addMessageXp(db, 'g1', 'u1', 100);
    addMessageXp(db, 'g2', 'u2', 200);
    const stats1 = getDebugStats(db, 'g1');
    const stats2 = getDebugStats(db, 'g2');
    assert.equal(stats1.userCount, 1);
    assert.equal(stats2.userCount, 1);
    assert.equal(stats1.totalXpInGuild, 100);
    assert.equal(stats2.totalXpInGuild, 200);
    db.close();
});

test('getDebugStats returns recent users sorted by total_xp DESC', () => {
    const db = freshDb();
    addMessageXp(db, 'g1', 'u1', 100);
    addMessageXp(db, 'g1', 'u2', 300);
    addMessageXp(db, 'g1', 'u3', 200);
    const stats = getDebugStats(db, 'g1');
    // Sorted by total_xp DESC
    assert.equal(stats.recentUsers[0].user_id, 'u2'); // 300
    assert.equal(stats.recentUsers[1].user_id, 'u3'); // 200
    assert.equal(stats.recentUsers[2].user_id, 'u1'); // 100
    db.close();
});
