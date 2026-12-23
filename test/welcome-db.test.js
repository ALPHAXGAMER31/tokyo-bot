import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
    initWelcomeSchema,
    getWelcomeConfig,
    setWelcomeConfig,
    deleteWelcomeConfig,
    listWelcomeConfigs,
} from '../lib/welcome-db.js';

function freshDb() {
    const db = new Database(':memory:');
    initWelcomeSchema(db);
    return db;
}

// ── Schema ──

test('initWelcomeSchema creates the welcome_config table', () => {
    const db = freshDb();
    const tables = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name = 'welcome_config'"
    ).all();
    assert.equal(tables.length, 1);
    db.close();
});

// ── Config CRUD ──

test('getWelcomeConfig returns null for unconfigured guild', () => {
    const db = freshDb();
    assert.equal(getWelcomeConfig(db, 'g1'), null);
    db.close();
});

test('setWelcomeConfig creates a new config with welcome channel', () => {
    const db = freshDb();
    setWelcomeConfig(db, 'g1', {
        enabled: true,
        welcome_channel_id: 'c1',
        welcome_message: 'Welcome {user} to {server}!',
    });
    const cfg = getWelcomeConfig(db, 'g1');
    assert.ok(cfg);
    assert.equal(cfg.enabled, 1);
    assert.equal(cfg.welcome_channel_id, 'c1');
    assert.equal(cfg.welcome_message, 'Welcome {user} to {server}!');
    db.close();
});

test('setWelcomeConfig updates existing config without clearing unset fields', () => {
    const db = freshDb();
    setWelcomeConfig(db, 'g1', {
        enabled: true,
        welcome_channel_id: 'c1',
        welcome_message: 'Hello {user}',
        auto_role_ids: ['r1', 'r2'],
    });
    setWelcomeConfig(db, 'g1', {
        enabled: true,
        welcome_channel_id: 'c2',
    });
    const cfg = getWelcomeConfig(db, 'g1');
    assert.equal(cfg.welcome_channel_id, 'c2');
    assert.equal(cfg.welcome_message, 'Hello {user}', 'message preserved');
    db.close();
});

test('setWelcomeConfig stores auto_role_ids as JSON array', () => {
    const db = freshDb();
    setWelcomeConfig(db, 'g1', {
        auto_role_ids: ['r1', 'r2', 'r3'],
    });
    const cfg = getWelcomeConfig(db, 'g1');
    assert.ok(cfg.auto_role_ids);
    assert.deepEqual(JSON.parse(cfg.auto_role_ids), ['r1', 'r2', 'r3']);
    db.close();
});

test('setWelcomeConfig handles empty auto_role_ids', () => {
    const db = freshDb();
    setWelcomeConfig(db, 'g1', { auto_role_ids: [] });
    const cfg = getWelcomeConfig(db, 'g1');
    assert.deepEqual(JSON.parse(cfg.auto_role_ids), []);
    db.close();
});

test('setWelcomeConfig handles leave_channel_id', () => {
    const db = freshDb();
    setWelcomeConfig(db, 'g1', {
        leave_channel_id: 'lc1',
        leave_message: 'Goodbye {username}',
    });
    const cfg = getWelcomeConfig(db, 'g1');
    assert.equal(cfg.leave_channel_id, 'lc1');
    assert.equal(cfg.leave_message, 'Goodbye {username}');
    db.close();
});

test('setWelcomeConfig stores image_enabled flag', () => {
    const db = freshDb();
    setWelcomeConfig(db, 'g1', { image_enabled: true });
    const cfg = getWelcomeConfig(db, 'g1');
    assert.equal(cfg.image_enabled, 1);
    db.close();
});

test('setWelcomeConfig stores image_url', () => {
    const db = freshDb();
    setWelcomeConfig(db, 'g1', {
        image_url: 'https://example.com/bg.png',
    });
    const cfg = getWelcomeConfig(db, 'g1');
    assert.equal(cfg.image_url, 'https://example.com/bg.png');
    db.close();
});

test('deleteWelcomeConfig removes the row', () => {
    const db = freshDb();
    setWelcomeConfig(db, 'g1', { enabled: true });
    deleteWelcomeConfig(db, 'g1');
    assert.equal(getWelcomeConfig(db, 'g1'), null);
    db.close();
});

test('listWelcomeConfigs returns all guild configs', () => {
    const db = freshDb();
    setWelcomeConfig(db, 'g1', { enabled: true });
    setWelcomeConfig(db, 'g2', { enabled: true });
    setWelcomeConfig(db, 'g3', { enabled: false });
    const all = listWelcomeConfigs(db);
    assert.equal(all.length, 3);
    db.close();
});

test('listWelcomeConfigs can filter by enabled only', () => {
    const db = freshDb();
    setWelcomeConfig(db, 'g1', { enabled: true });
    setWelcomeConfig(db, 'g2', { enabled: true });
    setWelcomeConfig(db, 'g3', { enabled: false });
    const enabled = listWelcomeConfigs(db, { enabledOnly: true });
    assert.equal(enabled.length, 2);
    db.close();
});

// ── Backward compat with existing welcome_utils DB calls ──

test('setWelcomeConfig coerces boolean to integer (SQLite compat)', () => {
    const db = freshDb();
    setWelcomeConfig(db, 'g1', { enabled: true, image_enabled: false });
    const cfg = getWelcomeConfig(db, 'g1');
    assert.equal(cfg.enabled, 1);
    assert.equal(cfg.image_enabled, 0);
    db.close();
});
