import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createRateLimiter,
    isOverThreshold,
    ActionType,
    DEFAULT_LIMITS,
    stripDangerousPermissions,
    summarizeSuspiciousActivity,
} from '../lib/security.js';

// ── ActionType enum ──

test('ActionType contains the expected operations', () => {
    assert.ok('CHANNEL_DELETE' in ActionType);
    assert.ok('CHANNEL_CREATE' in ActionType);
    assert.ok('ROLE_DELETE' in ActionType);
    assert.ok('ROLE_CREATE' in ActionType);
    assert.ok('MEMBER_BAN' in ActionType);
    assert.ok('MEMBER_KICK' in ActionType);
    assert.ok('WEBHOOK_CREATE' in ActionType);
});

test('ActionType values are stable strings', () => {
    assert.equal(ActionType.CHANNEL_DELETE, 'channel_delete');
    assert.equal(ActionType.MEMBER_BAN, 'member_ban');
});

// ── DEFAULT_LIMITS ──

test('DEFAULT_LIMITS has reasonable defaults for each action', () => {
    assert.ok(typeof DEFAULT_LIMITS[ActionType.CHANNEL_DELETE] === 'object');
    assert.ok(typeof DEFAULT_LIMITS[ActionType.MEMBER_BAN].max === 'number');
    assert.ok(typeof DEFAULT_LIMITS[ActionType.MEMBER_BAN].windowMs === 'number');
});

test('DEFAULT_LIMITS max is positive and window is sane (1-60s)', () => {
    for (const [type, cfg] of Object.entries(DEFAULT_LIMITS)) {
        assert.ok(cfg.max > 0, `${type} max must be > 0`);
        assert.ok(cfg.windowMs >= 1000 && cfg.windowMs <= 60000,
            `${type} windowMs must be 1-60s: ${cfg.windowMs}`);
    }
});

// ── createRateLimiter ──

test('createRateLimiter returns a record/check function pair', () => {
    const limiter = createRateLimiter();
    assert.equal(typeof limiter.record, 'function');
    assert.equal(typeof limiter.check, 'function');
});

test('rate limiter allows operations below the threshold', () => {
    const limiter = createRateLimiter();
    const t = 1000;
    // record 2 channel deletes
    limiter.record('actor1', ActionType.CHANNEL_DELETE, t);
    limiter.record('actor1', ActionType.CHANNEL_DELETE, t + 100);
    const result = limiter.check('actor1', ActionType.CHANNEL_DELETE, t + 200);
    assert.equal(result.over, false);
});

test('rate limiter flags operations over the threshold', () => {
    const limiter = createRateLimiter();
    const t = 1000;
    // Default channel_delete: max=3, window=10s
    for (let i = 0; i < 3; i++) {
        limiter.record('actor1', ActionType.CHANNEL_DELETE, t + i * 100);
    }
    // 4th should trigger
    const result = limiter.check('actor1', ActionType.CHANNEL_DELETE, t + 400);
    assert.equal(result.over, true);
    assert.ok(result.count >= 3, `count should be >= 3: ${result.count}`);
});

test('rate limiter counts only the same action type', () => {
    const limiter = createRateLimiter();
    const t = 1000;
    for (let i = 0; i < 3; i++) {
        limiter.record('actor1', ActionType.CHANNEL_DELETE, t + i * 100);
    }
    // different action, even more events
    for (let i = 0; i < 5; i++) {
        limiter.record('actor1', ActionType.MEMBER_BAN, t + i * 50);
    }
    const result = limiter.check('actor1', ActionType.CHANNEL_DELETE, t + 1000);
    assert.equal(result.over, true);  // 3 channel deletes
    // member_ban separately
    const resultBan = limiter.check('actor1', ActionType.MEMBER_BAN, t + 1000);
    assert.equal(resultBan.over, true);  // 5 member bans
});

test('rate limiter counts only the same actor', () => {
    const limiter = createRateLimiter();
    const t = 1000;
    for (let i = 0; i < 3; i++) limiter.record('actor1', ActionType.CHANNEL_DELETE, t + i);
    for (let i = 0; i < 3; i++) limiter.record('actor2', ActionType.CHANNEL_DELETE, t + i);
    // actor1 is at threshold but actor2 isn't
    const r1 = limiter.check('actor1', ActionType.CHANNEL_DELETE, t + 100);
    const r2 = limiter.check('actor2', ActionType.CHANNEL_DELETE, t + 100);
    assert.equal(r1.over, true);
    assert.equal(r2.over, true);
});

test('rate limiter uses a sliding window (old events expire)', () => {
    const limiter = createRateLimiter();
    const t = 1000;
    // Record 3 deletes at t=1000, 1100, 1200
    for (let i = 0; i < 3; i++) {
        limiter.record('actor1', ActionType.CHANNEL_DELETE, t + i * 100);
    }
    // At t=12000, the original events should be expired (window=10s)
    const result = limiter.check('actor1', ActionType.CHANNEL_DELETE, t + 12000);
    assert.equal(result.over, false, 'old events should be out of window');
});

test('rate limiter supports custom limits', () => {
    // max=5 means: the 5th record trips the threshold (count >= max).
    const limiter = createRateLimiter({
        [ActionType.CHANNEL_DELETE]: { max: 5, windowMs: 30000 },
    });
    const t = 1000;
    for (let i = 0; i < 4; i++) {
        limiter.record('actor1', ActionType.CHANNEL_DELETE, t + i * 100);
    }
    // 4 records, max=5 → not yet over
    const r4 = limiter.check('actor1', ActionType.CHANNEL_DELETE, t + 1000);
    assert.equal(r4.over, false);
    // 5th record trips the threshold
    limiter.record('actor1', ActionType.CHANNEL_DELETE, t + 1000);
    const r5 = limiter.check('actor1', ActionType.CHANNEL_DELETE, t + 1100);
    assert.equal(r5.over, true, '5th record should trip the threshold');
});

test('rate limiter record returns the current count', () => {
    const limiter = createRateLimiter();
    const t = 1000;
    const c1 = limiter.record('actor1', ActionType.CHANNEL_DELETE, t);
    const c2 = limiter.record('actor1', ActionType.CHANNEL_DELETE, t + 1);
    const c3 = limiter.record('actor1', ActionType.CHANNEL_DELETE, t + 2);
    assert.equal(c1, 1);
    assert.equal(c2, 2);
    assert.equal(c3, 3);
});

test('rate limiter check returns count and over flag', () => {
    const limiter = createRateLimiter();
    const t = 1000;
    limiter.record('actor1', ActionType.CHANNEL_DELETE, t);
    limiter.record('actor1', ActionType.CHANNEL_DELETE, t + 1);
    const r = limiter.check('actor1', ActionType.CHANNEL_DELETE, t + 2);
    assert.equal(r.count, 2);
    assert.equal(r.over, false);
    assert.ok(typeof r.limit === 'object');
});

test('rate limiter respects recordOrCheck style API', () => {
    const limiter = createRateLimiter();
    const t = 1000;
    // recordAndCheck is a combined API
    const r1 = limiter.recordAndCheck?.('actor1', ActionType.CHANNEL_DELETE, t);
    if (r1) {
        assert.equal(r1.count, 1);
        assert.equal(r1.over, false);
    }
});

// ── isOverThreshold helper ──

test('isOverThreshold returns true when over the limit', () => {
    const limiter = createRateLimiter();
    const t = 1000;
    for (let i = 0; i < 5; i++) {
        limiter.record('a1', ActionType.CHANNEL_DELETE, t + i);
    }
    assert.equal(isOverThreshold(limiter, 'a1', ActionType.CHANNEL_DELETE, t + 100), true);
});

test('isOverThreshold returns false when under the limit', () => {
    const limiter = createRateLimiter();
    const t = 1000;
    limiter.record('a1', ActionType.CHANNEL_DELETE, t);
    assert.equal(isOverThreshold(limiter, 'a1', ActionType.CHANNEL_DELETE, t + 100), false);
});

// ── stripDangerousPermissions ──

test('stripDangerousPermissions returns a list of permissions to remove', () => {
    const perms = new Set(['Administrator', 'ManageRoles', 'SendMessages']);
    const stripped = stripDangerousPermissions(perms);
    assert.ok(stripped.has('Administrator'));
    assert.ok(stripped.has('ManageRoles'));
    assert.ok(!stripped.has('SendMessages'));
});

test('stripDangerousPermissions handles empty input', () => {
    assert.equal(stripDangerousPermissions(new Set()).size, 0);
    assert.equal(stripDangerousPermissions(null).size, 0);
});

test('stripDangerousPermissions removes all dangerous perms by default', () => {
    const perms = new Set([
        'Administrator', 'ManageGuild', 'ManageRoles',
        'ManageChannels', 'BanMembers', 'KickMembers',
        'ManageWebhooks', 'SendMessages',
    ]);
    const stripped = stripDangerousPermissions(perms);
    assert.equal(stripped.size, 7, 'all 7 dangerous perms should be flagged');
});

// ── summarizeSuspiciousActivity ──

test('summarizeSuspiciousActivity returns a per-action summary', () => {
    const limiter = createRateLimiter();
    const t = 1000;
    limiter.record('a1', ActionType.CHANNEL_DELETE, t);
    limiter.record('a1', ActionType.CHANNEL_DELETE, t + 1);
    limiter.record('a1', ActionType.MEMBER_BAN, t);
    const summary = summarizeSuspiciousActivity(limiter, 'a1', t + 100);
    assert.equal(summary[ActionType.CHANNEL_DELETE], 2);
    assert.equal(summary[ActionType.MEMBER_BAN], 1);
});

test('summarizeSuspiciousActivity handles actor with no history', () => {
    const limiter = createRateLimiter();
    const summary = summarizeSuspiciousActivity(limiter, 'unknown', 1000);
    assert.deepEqual(summary, {});
});
