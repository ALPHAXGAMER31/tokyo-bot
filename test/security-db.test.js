import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
    initSecuritySchema,
    getSecurityConfig,
    setSecurityConfig,
    recordSecurityEvent,
    listSecurityEvents,
    countSecurityEvents,
    getRecentSecurityEvents,
    isLockdownEnabled,
    setLockdown,
    clearLockdown,
    saveBackup,
    listBackups,
    getBackup,
    deleteBackup,
    countBackupsForGuild,
} from '../lib/security-db.js';

function freshDb() {
    const db = new Database(':memory:');
    initSecuritySchema(db);
    return db;
}

// ── Schema ──

test('initSecuritySchema creates the expected tables', () => {
    const db = freshDb();
    const tables = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'security%' ORDER BY name"
    ).all().map(r => r.name);
    assert.ok(tables.includes('security_config'));
    assert.ok(tables.includes('security_events'));
    assert.ok(tables.includes('security_backups'));
    db.close();
});

// ── Config CRUD ──

test('getSecurityConfig returns null for unconfigured guild', () => {
    const db = freshDb();
    assert.equal(getSecurityConfig(db, 'g1'), null);
    db.close();
});

test('setSecurityConfig creates a new config row', () => {
    const db = freshDb();
    setSecurityConfig(db, 'g1', {
        enabled: true,
        rate_limit: 3,
        time_window: 10_000,
        action: 'strip_roles',
        log_channel_id: 'c1',
    });
    const cfg = getSecurityConfig(db, 'g1');
    assert.ok(cfg);
    assert.equal(cfg.enabled, 1);
    assert.equal(cfg.rate_limit, 3);
    assert.equal(cfg.time_window, 10000);
    assert.equal(cfg.action, 'strip_roles');
    assert.equal(cfg.log_channel_id, 'c1');
    db.close();
});

test('setSecurityConfig updates existing config', () => {
    const db = freshDb();
    setSecurityConfig(db, 'g1', { enabled: true, rate_limit: 3 });
    setSecurityConfig(db, 'g1', { rate_limit: 5 });
    const cfg = getSecurityConfig(db, 'g1');
    assert.equal(cfg.rate_limit, 5);
    assert.equal(cfg.enabled, 1);
    db.close();
});

test('setSecurityConfig coerces boolean to integer', () => {
    const db = freshDb();
    setSecurityConfig(db, 'g1', { enabled: true, lockdown: false });
    const cfg = getSecurityConfig(db, 'g1');
    assert.equal(cfg.enabled, 1);
    assert.equal(cfg.lockdown, 0);
    db.close();
});

// ── Security events log ──

test('recordSecurityEvent logs a basic event', () => {
    const db = freshDb();
    recordSecurityEvent(db, {
        guild_id: 'g1',
        actor_id: 'u1',
        action_type: 'channel_delete',
        target_id: 'c1',
        triggered: true,
    });
    const events = listSecurityEvents(db, 'g1', 10);
    assert.equal(events.length, 1);
    assert.equal(events[0].actor_id, 'u1');
    assert.equal(events[0].action_type, 'channel_delete');
    assert.equal(events[0].triggered, 1);
    db.close();
});

test('recordSecurityEvent handles optional fields', () => {
    const db = freshDb();
    recordSecurityEvent(db, {
        guild_id: 'g1',
        actor_id: 'u1',
        action_type: 'channel_delete',
    });
    const events = listSecurityEvents(db, 'g1', 10);
    assert.equal(events[0].target_id, null);
    assert.equal(events[0].triggered, 0);
    db.close();
});

test('listSecurityEvents orders by created_at DESC', () => {
    const db = freshDb();
    recordSecurityEvent(db, { guild_id: 'g1', actor_id: 'u1', action_type: 'a1' });
    recordSecurityEvent(db, { guild_id: 'g1', actor_id: 'u1', action_type: 'a2' });
    recordSecurityEvent(db, { guild_id: 'g1', actor_id: 'u1', action_type: 'a3' });
    const events = listSecurityEvents(db, 'g1', 10);
    assert.equal(events[0].action_type, 'a3');
    db.close();
});

test('listSecurityEvents scopes to a guild', () => {
    const db = freshDb();
    recordSecurityEvent(db, { guild_id: 'g1', actor_id: 'u1', action_type: 'a1' });
    recordSecurityEvent(db, { guild_id: 'g2', actor_id: 'u1', action_type: 'a1' });
    assert.equal(listSecurityEvents(db, 'g1', 10).length, 1);
    assert.equal(listSecurityEvents(db, 'g2', 10).length, 1);
    db.close();
});

test('listSecurityEvents respects limit', () => {
    const db = freshDb();
    for (let i = 0; i < 20; i++) {
        recordSecurityEvent(db, { guild_id: 'g1', actor_id: 'u1', action_type: 'a' + i });
    }
    assert.equal(listSecurityEvents(db, 'g1', 5).length, 5);
    db.close();
});

test('getRecentSecurityEvents can filter triggered only', () => {
    const db = freshDb();
    recordSecurityEvent(db, { guild_id: 'g1', actor_id: 'u1', action_type: 'a1', triggered: true });
    recordSecurityEvent(db, { guild_id: 'g1', actor_id: 'u1', action_type: 'a2', triggered: false });
    recordSecurityEvent(db, { guild_id: 'g1', actor_id: 'u1', action_type: 'a3', triggered: true });
    const triggered = getRecentSecurityEvents(db, 'g1', 10, { triggeredOnly: true });
    assert.equal(triggered.length, 2);
    assert.ok(triggered.every(e => e.triggered === 1));
    db.close();
});

test('countSecurityEvents returns total count', () => {
    const db = freshDb();
    recordSecurityEvent(db, { guild_id: 'g1', actor_id: 'u1', action_type: 'a1' });
    recordSecurityEvent(db, { guild_id: 'g1', actor_id: 'u2', action_type: 'a2' });
    assert.equal(countSecurityEvents(db, 'g1'), 2);
    assert.equal(countSecurityEvents(db, 'g2'), 0);
    db.close();
});

// ── Lockdown state ──

test('isLockdownEnabled returns false when not set', () => {
    const db = freshDb();
    assert.equal(isLockdownEnabled(db, 'g1'), false);
    db.close();
});

test('setLockdown enables lockdown with reason', () => {
    const db = freshDb();
    setLockdown(db, 'g1', 'Raid detected', 'u_owner');
    assert.equal(isLockdownEnabled(db, 'g1'), true);
    const cfg = getSecurityConfig(db, 'g1');
    assert.equal(cfg.lockdown_reason, 'Raid detected');
    assert.equal(cfg.lockdown_by, 'u_owner');
    db.close();
});

test('clearLockdown disables lockdown', () => {
    const db = freshDb();
    setLockdown(db, 'g1', 'reason', 'u1');
    clearLockdown(db, 'g1');
    assert.equal(isLockdownEnabled(db, 'g1'), false);
    db.close();
});

// ── Backups ──

test('saveBackup creates a backup record', () => {
    const db = freshDb();
    const id = saveBackup(db, {
        guild_id: 'g1',
        name: 'pre-raid',
        data: { roles: [], channels: [] },
        created_by: 'u_owner',
    });
    assert.ok(id > 0);
    const backup = getBackup(db, id);
    assert.ok(backup);
    assert.equal(backup.name, 'pre-raid');
    assert.equal(backup.created_by, 'u_owner');
    db.close();
});

test('saveBackup stores the data as JSON', () => {
    const db = freshDb();
    const data = { roles: [{ id: 'r1' }], channels: [{ id: 'c1' }] };
    const id = saveBackup(db, {
        guild_id: 'g1', name: 'b1', data, created_by: 'u1',
    });
    const backup = getBackup(db, id);
    assert.deepEqual(JSON.parse(backup.data), data);
    db.close();
});

test('listBackups returns all backups for a guild', () => {
    const db = freshDb();
    saveBackup(db, { guild_id: 'g1', name: 'b1', data: {}, created_by: 'u1' });
    saveBackup(db, { guild_id: 'g1', name: 'b2', data: {}, created_by: 'u1' });
    saveBackup(db, { guild_id: 'g2', name: 'b3', data: {}, created_by: 'u1' });
    const all = listBackups(db, 'g1');
    assert.equal(all.length, 2);
    db.close();
});

test('listBackups orders by created_at DESC', () => {
    const db = freshDb();
    const id1 = saveBackup(db, { guild_id: 'g1', name: 'b1', data: {}, created_by: 'u1' });
    const id2 = saveBackup(db, { guild_id: 'g1', name: 'b2', data: {}, created_by: 'u1' });
    const all = listBackups(db, 'g1');
    assert.equal(all[0].id, id2);
    assert.equal(all[1].id, id1);
    db.close();
});

test('getBackup returns null for non-existent id', () => {
    const db = freshDb();
    assert.equal(getBackup(db, 999), null);
    db.close();
});

test('deleteBackup removes the row', () => {
    const db = freshDb();
    const id = saveBackup(db, { guild_id: 'g1', name: 'b1', data: {}, created_by: 'u1' });
    deleteBackup(db, id);
    assert.equal(getBackup(db, id), null);
    db.close();
});

test('countBackupsForGuild returns the count', () => {
    const db = freshDb();
    saveBackup(db, { guild_id: 'g1', name: 'b1', data: {}, created_by: 'u1' });
    saveBackup(db, { guild_id: 'g1', name: 'b2', data: {}, created_by: 'u1' });
    saveBackup(db, { guild_id: 'g2', name: 'b3', data: {}, created_by: 'u1' });
    assert.equal(countBackupsForGuild(db, 'g1'), 2);
    assert.equal(countBackupsForGuild(db, 'g2'), 1);
    db.close();
});
