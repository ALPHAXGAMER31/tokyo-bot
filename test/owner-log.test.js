import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
    initOwnerLogSchema,
    logOwnerAction,
    listOwnerActions,
    countOwnerActions,
    getRecentOwnerActionsForUser,
} from '../lib/owner-log.js';

function freshDb() {
    const db = new Database(':memory:');
    initOwnerLogSchema(db);
    return db;
}

// ── Schema ──

test('initOwnerLogSchema creates the owner_actions table', () => {
    const db = freshDb();
    const tables = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='owner_actions'"
    ).all();
    assert.equal(tables.length, 1);
    db.close();
});

// ── logOwnerAction ──

test('logOwnerAction records a basic action', () => {
    const db = freshDb();
    logOwnerAction(db, {
        owner_id: 'u1',
        action: 'maintenance_enable',
        details: 'reason=upgrading',
    });
    const all = listOwnerActions(db, 10);
    assert.equal(all.length, 1);
    assert.equal(all[0].owner_id, 'u1');
    assert.equal(all[0].action, 'maintenance_enable');
    assert.equal(all[0].details, 'reason=upgrading');
    db.close();
});

test('logOwnerAction handles optional fields', () => {
    const db = freshDb();
    logOwnerAction(db, {
        owner_id: 'u1',
        action: 'reload_cog',
    });
    const all = listOwnerActions(db, 10);
    assert.equal(all.length, 1);
    assert.equal(all[0].guild_id, null);
    assert.equal(all[0].details, null);
    db.close();
});

test('logOwnerAction includes guild_id when provided', () => {
    const db = freshDb();
    logOwnerAction(db, {
        owner_id: 'u1',
        action: 'permissions_audit',
        guild_id: 'g1',
        details: 'missing=ManageRoles',
    });
    const all = listOwnerActions(db, 10);
    assert.equal(all[0].guild_id, 'g1');
    assert.equal(all[0].details, 'missing=ManageRoles');
    db.close();
});

// ── listOwnerActions ──

test('listOwnerActions orders by created_at DESC', () => {
    const db = freshDb();
    logOwnerAction(db, { owner_id: 'u1', action: 'a1' });
    logOwnerAction(db, { owner_id: 'u1', action: 'a2' });
    logOwnerAction(db, { owner_id: 'u1', action: 'a3' });
    const all = listOwnerActions(db, 10);
    assert.equal(all[0].action, 'a3');
    assert.equal(all[1].action, 'a2');
    assert.equal(all[2].action, 'a1');
    db.close();
});

test('listOwnerActions respects limit', () => {
    const db = freshDb();
    for (let i = 0; i < 20; i++) {
        logOwnerAction(db, { owner_id: 'u1', action: `a${i}` });
    }
    assert.equal(listOwnerActions(db, 5).length, 5);
    db.close();
});

// ── countOwnerActions ──

test('countOwnerActions returns total count', () => {
    const db = freshDb();
    assert.equal(countOwnerActions(db), 0);
    logOwnerAction(db, { owner_id: 'u1', action: 'a1' });
    logOwnerAction(db, { owner_id: 'u1', action: 'a2' });
    logOwnerAction(db, { owner_id: 'u2', action: 'a3' });
    assert.equal(countOwnerActions(db), 3);
    db.close();
});

test('countOwnerActions can filter by owner_id', () => {
    const db = freshDb();
    logOwnerAction(db, { owner_id: 'u1', action: 'a1' });
    logOwnerAction(db, { owner_id: 'u1', action: 'a2' });
    logOwnerAction(db, { owner_id: 'u2', action: 'a3' });
    assert.equal(countOwnerActions(db, { owner_id: 'u1' }), 2);
    assert.equal(countOwnerActions(db, { owner_id: 'u2' }), 1);
    assert.equal(countOwnerActions(db, { owner_id: 'u3' }), 0);
    db.close();
});

test('countOwnerActions can filter by action', () => {
    const db = freshDb();
    logOwnerAction(db, { owner_id: 'u1', action: 'maintenance_enable' });
    logOwnerAction(db, { owner_id: 'u1', action: 'maintenance_disable' });
    logOwnerAction(db, { owner_id: 'u1', action: 'maintenance_enable' });
    assert.equal(countOwnerActions(db, { action: 'maintenance_enable' }), 2);
    db.close();
});

// ── getRecentOwnerActionsForUser ──

test('getRecentOwnerActionsForUser returns only that owner', () => {
    const db = freshDb();
    logOwnerAction(db, { owner_id: 'u1', action: 'a1' });
    logOwnerAction(db, { owner_id: 'u1', action: 'a2' });
    logOwnerAction(db, { owner_id: 'u2', action: 'a3' });
    const u1 = getRecentOwnerActionsForUser(db, 'u1', 10);
    assert.equal(u1.length, 2);
    assert.ok(u1.every(r => r.owner_id === 'u1'));
    db.close();
});
