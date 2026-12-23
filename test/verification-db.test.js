import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
    initVerificationSchema,
    getVerificationConfig,
    setVerificationConfig,
    deleteVerificationConfig,
    logVerificationAttempt,
    countVerificationAttempts,
    getRecentVerificationAttempts,
} from '../lib/verification-db.js';

function freshDb() {
    const db = new Database(':memory:');
    initVerificationSchema(db);
    return db;
}

// ── Schema ──

test('initVerificationSchema creates the expected tables', () => {
    const db = freshDb();
    const tables = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'verification%'"
    ).all().map(r => r.name).sort();
    assert.deepEqual(tables, [
        'verification_attempts',
        'verification_config',
    ]);
    db.close();
});

// ── Config CRUD ──

test('getVerificationConfig returns null for unconfigured guild', () => {
    const db = freshDb();
    const cfg = getVerificationConfig(db, 'g1');
    assert.equal(cfg, null);
    db.close();
});

test('setVerificationConfig creates a new config row', () => {
    const db = freshDb();
    setVerificationConfig(db, 'g1', {
        enabled: true,
        role_id: 'r1',
        age_limit_days: 7,
        captcha_enabled: true,
        log_channel_id: 'c1',
    });
    const cfg = getVerificationConfig(db, 'g1');
    assert.ok(cfg);
    assert.equal(cfg.enabled, 1);
    assert.equal(cfg.role_id, 'r1');
    assert.equal(cfg.age_limit_days, 7);
    assert.equal(cfg.captcha_enabled, 1);
    assert.equal(cfg.log_channel_id, 'c1');
    db.close();
});

test('setVerificationConfig updates existing config', () => {
    const db = freshDb();
    setVerificationConfig(db, 'g1', { enabled: false, age_limit_days: 0, captcha_enabled: false });
    setVerificationConfig(db, 'g1', { enabled: true, age_limit_days: 14 });
    const cfg = getVerificationConfig(db, 'g1');
    assert.equal(cfg.enabled, 1);
    assert.equal(cfg.age_limit_days, 14);
    db.close();
});

test('setVerificationConfig handles null log_channel_id (disabled)', () => {
    const db = freshDb();
    setVerificationConfig(db, 'g1', { enabled: true, log_channel_id: null });
    const cfg = getVerificationConfig(db, 'g1');
    assert.equal(cfg.log_channel_id, null);
    db.close();
});

test('deleteVerificationConfig removes the row', () => {
    const db = freshDb();
    setVerificationConfig(db, 'g1', { enabled: true });
    deleteVerificationConfig(db, 'g1');
    assert.equal(getVerificationConfig(db, 'g1'), null);
    db.close();
});

// ── Verification Log ──

test('logVerificationAttempt records a successful attempt', () => {
    const db = freshDb();
    logVerificationAttempt(db, {
        guild_id: 'g1',
        user_id: 'u1',
        success: true,
        reason: null,
        captcha_question: '5 + 3 = ?',
        account_age_days: 30,
    });
    const attempts = getRecentVerificationAttempts(db, 'g1', 10);
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0].success, 1);
    assert.equal(attempts[0].reason, null);
    assert.equal(attempts[0].captcha_question, '5 + 3 = ?');
    db.close();
});

test('logVerificationAttempt records a failed attempt with reason', () => {
    const db = freshDb();
    logVerificationAttempt(db, {
        guild_id: 'g1',
        user_id: 'u1',
        success: false,
        reason: 'account_too_young',
        captcha_question: null,
        account_age_days: 2,
    });
    const attempts = getRecentVerificationAttempts(db, 'g1', 10);
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0].success, 0);
    assert.equal(attempts[0].reason, 'account_too_young');
    db.close();
});

test('countVerificationAttempts returns the total count for a guild', () => {
    const db = freshDb();
    assert.equal(countVerificationAttempts(db, 'g1'), 0);
    logVerificationAttempt(db, { guild_id: 'g1', user_id: 'u1', success: true });
    logVerificationAttempt(db, { guild_id: 'g1', user_id: 'u2', success: true });
    logVerificationAttempt(db, { guild_id: 'g1', user_id: 'u3', success: false, reason: 'captcha_failed' });
    assert.equal(countVerificationAttempts(db, 'g1'), 3);
    db.close();
});

test('getRecentVerificationAttempts orders by created_at DESC', () => {
    const db = freshDb();
    logVerificationAttempt(db, { guild_id: 'g1', user_id: 'u1', success: true });
    logVerificationAttempt(db, { guild_id: 'g1', user_id: 'u2', success: true });
    logVerificationAttempt(db, { guild_id: 'g1', user_id: 'u3', success: true });
    const attempts = getRecentVerificationAttempts(db, 'g1', 10);
    // Most recent first
    assert.equal(attempts[0].user_id, 'u3');
    assert.equal(attempts[1].user_id, 'u2');
    assert.equal(attempts[2].user_id, 'u1');
    db.close();
});

test('getRecentVerificationAttempts scopes to a guild', () => {
    const db = freshDb();
    logVerificationAttempt(db, { guild_id: 'g1', user_id: 'u1', success: true });
    logVerificationAttempt(db, { guild_id: 'g2', user_id: 'u2', success: true });
    assert.equal(getRecentVerificationAttempts(db, 'g1', 10).length, 1);
    assert.equal(getRecentVerificationAttempts(db, 'g2', 10).length, 1);
    db.close();
});

test('getRecentVerificationAttempts respects the limit', () => {
    const db = freshDb();
    for (let i = 0; i < 20; i++) {
        logVerificationAttempt(db, { guild_id: 'g1', user_id: `u${i}`, success: true });
    }
    assert.equal(getRecentVerificationAttempts(db, 'g1', 5).length, 5);
    db.close();
});
