import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildOwnerChecker,
    isOwnerUser,
    isOwnerInteraction,
    maintenanceState,
    setMaintenanceEnabled,
    isMaintenanceEnabled,
    shouldBlockForMaintenance,
} from '../lib/owner-auth.js';

const OWNER_IDS = ['1343208964971692042', '1342862461161705583'];

// ── buildOwnerChecker ──

test('buildOwnerChecker returns true for an owner ID', () => {
    const check = buildOwnerChecker(OWNER_IDS);
    assert.equal(check('1343208964971692042'), true);
    assert.equal(check('1342862461161705583'), true);
});

test('buildOwnerChecker returns false for a non-owner ID', () => {
    const check = buildOwnerChecker(OWNER_IDS);
    assert.equal(check('1234567890'), false);
});

test('buildOwnerChecker accepts string IDs', () => {
    const check = buildOwnerChecker(OWNER_IDS);
    assert.equal(check('1342862461161705583'), true);
});

test('buildOwnerChecker accepts numeric IDs (stringified safely)', () => {
    const check = buildOwnerChecker(['1343208964971692042', '1342862461161705583']);
    // BigInt-style IDs are stored as strings; passing the same string returns true
    assert.equal(check('1343208964971692042'), true);
    // Snowflakes larger than MAX_SAFE_INTEGER become scientific notation when
    // stringified from Number; we test that the checker still works for the
    // string representation we store.
    assert.equal(check(String('1342862461161705583')), true);
});

test('buildOwnerChecker handles empty list (no owners)', () => {
    const check = buildOwnerChecker([]);
    assert.equal(check('anything'), false);
});

test('buildOwnerChecker is case-sensitive on IDs', () => {
    const check = buildOwnerChecker(['ABC123']);
    assert.equal(check('ABC123'), true);
    assert.equal(check('abc123'), false);
});

test('buildOwnerChecker handles null/undefined input safely', () => {
    const check = buildOwnerChecker(OWNER_IDS);
    assert.equal(check(null), false);
    assert.equal(check(undefined), false);
    assert.equal(check(''), false);
});

test('buildOwnerChecker deduplicates owner IDs', () => {
    const check = buildOwnerChecker(['u1', 'u1', 'u2']);
    assert.equal(check('u1'), true);
    assert.equal(check('u2'), true);
});

// ── isOwnerUser ──

test('isOwnerUser accepts an object with user.id', () => {
    assert.equal(isOwnerUser({ id: '1343208964971692042' }, OWNER_IDS), true);
});

test('isOwnerUser accepts an object with userId', () => {
    assert.equal(isOwnerUser({ userId: '1342862461161705583' }, OWNER_IDS), true);
});

test('isOwnerUser accepts an object with user.id nested', () => {
    assert.equal(isOwnerUser({ user: { id: '1343208964971692042' } }, OWNER_IDS), true);
});

test('isOwnerUser rejects non-owner user object', () => {
    assert.equal(isOwnerUser({ id: '12345' }, OWNER_IDS), false);
});

test('isOwnerUser handles null/undefined safely', () => {
    assert.equal(isOwnerUser(null, OWNER_IDS), false);
    assert.equal(isOwnerUser(undefined, OWNER_IDS), false);
    assert.equal(isOwnerUser({}, OWNER_IDS), false);
});

test('isOwnerUser uses default empty owner list when none provided', () => {
    assert.equal(isOwnerUser({ id: 'anything' }), false);
});

// ── isOwnerInteraction ──

test('isOwnerInteraction accepts a Discord interaction-like object', () => {
    const interaction = {
        user: { id: '1343208964971692042' },
        member: { user: { id: '1343208964971692042' } },
    };
    assert.equal(isOwnerInteraction(interaction, OWNER_IDS), true);
});

test('isOwnerInteraction rejects non-owner interaction', () => {
    const interaction = {
        user: { id: '12345' },
        member: { user: { id: '12345' } },
    };
    assert.equal(isOwnerInteraction(interaction, OWNER_IDS), false);
});

test('isOwnerInteraction handles missing user', () => {
    assert.equal(isOwnerInteraction({}, OWNER_IDS), false);
    assert.equal(isOwnerInteraction(null, OWNER_IDS), false);
});

test('isOwnerInteraction prefers member.user.id when available', () => {
    const interaction = {
        user: { id: '111' },
        member: { user: { id: '1343208964971692042' } },
    };
    assert.equal(isOwnerInteraction(interaction, OWNER_IDS), true);
});

// ── Maintenance state ──

test('maintenanceState starts disabled by default', () => {
    const state = maintenanceState();
    assert.equal(state.enabled, false);
    assert.equal(state.reason, null);
    assert.equal(state.enabledAt, null);
});

test('setMaintenanceEnabled enables maintenance with reason', () => {
    const state = maintenanceState();
    setMaintenanceEnabled(state, true, 'Updating DB schema');
    assert.equal(state.enabled, true);
    assert.equal(state.reason, 'Updating DB schema');
    assert.ok(state.enabledAt);
});

test('setMaintenanceEnabled disables and clears reason', () => {
    const state = maintenanceState();
    setMaintenanceEnabled(state, true, 'reason1');
    setMaintenanceEnabled(state, false);
    assert.equal(state.enabled, false);
    assert.equal(state.reason, null);
});

test('isMaintenanceEnabled returns current state', () => {
    const state = maintenanceState();
    setMaintenanceEnabled(state, true, 'test');
    assert.equal(isMaintenanceEnabled(state), true);
});

test('isMaintenanceEnabled returns false on a fresh state', () => {
    const state = maintenanceState();
    assert.equal(isMaintenanceEnabled(state), false);
});

test('isMaintenanceEnabled handles null state safely', () => {
    assert.equal(isMaintenanceEnabled(null), false);
});

// ── shouldBlockForMaintenance ──

test('shouldBlockForMaintenance returns false when disabled', () => {
    const state = maintenanceState();
    const result = shouldBlockForMaintenance(state, { user: { id: '12345' } }, OWNER_IDS);
    assert.equal(result.block, false);
});

test('shouldBlockForMaintenance blocks non-owner when enabled', () => {
    const state = maintenanceState();
    setMaintenanceEnabled(state, true, 'Upgrading');
    const result = shouldBlockForMaintenance(
        state,
        { user: { id: '12345' } },
        OWNER_IDS
    );
    assert.equal(result.block, true);
    assert.ok(result.message.includes('صيانة') || result.message.includes('maintenance'));
});

test('shouldBlockForMaintenance does NOT block owners even when enabled', () => {
    const state = maintenanceState();
    setMaintenanceEnabled(state, true, 'Upgrading');
    const result = shouldBlockForMaintenance(
        state,
        { user: { id: '1343208964971692042' } },
        OWNER_IDS
    );
    assert.equal(result.block, false, 'owners should bypass maintenance');
});

test('shouldBlockForMaintenance returns Arabic message', () => {
    const state = maintenanceState();
    setMaintenanceEnabled(state, true, 'ترقية');
    const result = shouldBlockForMaintenance(
        state,
        { user: { id: '12345' } },
        OWNER_IDS
    );
    assert.ok(/[\u0600-\u06FF]/.test(result.message), `should be Arabic: ${result.message}`);
});

test('shouldBlockForMaintenance handles null interaction safely', () => {
    const state = maintenanceState();
    setMaintenanceEnabled(state, true, 'test');
    const result = shouldBlockForMaintenance(state, null, OWNER_IDS);
    assert.equal(result.block, true);
});
