import test from 'node:test';
import assert from 'node:assert/strict';
import {
    isUnlimitedLevelUser,
    buildRankDisplay,
} from '../lib/role-guards.js';

const OWNER_ROLE_ID = '1558925098000449739';

test('isUnlimitedLevelUser returns true when user has the owner role', () => {
    const member = { roles: { cache: new Map([[OWNER_ROLE_ID, { id: OWNER_ROLE_ID }]]) } };
    assert.equal(isUnlimitedLevelUser(member, [OWNER_ROLE_ID]), true);
});

test('isUnlimitedLevelUser returns false when user does not have the owner role', () => {
    const member = { roles: { cache: new Map([['other-role', { id: 'other-role' }]]) } };
    assert.equal(isUnlimitedLevelUser(member, [OWNER_ROLE_ID]), false);
});

test('isUnlimitedLevelUser returns false when member has no roles', () => {
    const member = { roles: { cache: new Map() } };
    assert.equal(isUnlimitedLevelUser(member, [OWNER_ROLE_ID]), false);
});

test('isUnlimitedLevelUser returns false when unlimited role ids is empty', () => {
    const member = { roles: { cache: new Map([[OWNER_ROLE_ID, { id: OWNER_ROLE_ID }]]) } };
    assert.equal(isUnlimitedLevelUser(member, []), false);
});

test('isUnlimitedLevelUser supports multiple unlimited role ids', () => {
    const member = { roles: { cache: new Map([['role-2', { id: 'role-2' }]]) } };
    assert.equal(isUnlimitedLevelUser(member, [OWNER_ROLE_ID, 'role-2']), true);
});

test('isUnlimitedLevelUser handles missing roles.cache safely', () => {
    assert.equal(isUnlimitedLevelUser({}, [OWNER_ROLE_ID]), false);
    assert.equal(isUnlimitedLevelUser(null, [OWNER_ROLE_ID]), false);
    assert.equal(isUnlimitedLevelUser(undefined, [OWNER_ROLE_ID]), false);
});

test('buildRankDisplay: unlimited users display ∞ with real values kept aside', () => {
    const member = { roles: { cache: new Map([[OWNER_ROLE_ID, { id: OWNER_ROLE_ID }]]) } };
    const display = buildRankDisplay(member, { xp: 9999, total_xp: 9999, level: 99 }, [OWNER_ROLE_ID]);
    // 👑 (fix/owner-infinite Task B) العرض ∞ — مش القيم الحقيقية
    assert.equal(display.unlimited, true);
    assert.equal(display.level, '∞');
    assert.equal(display.xp, '∞');
    assert.equal(display.total_xp, '∞');
    // القيم الحقيقية محفوظة في حقول منفصلة للاستخدام الداخلي
    assert.equal(display.realLevel, 99);
    assert.equal(display.realXp, 9999);
});

test('buildRankDisplay: unlimited user with no DB row still shows ∞ (real zeros)', () => {
    const member = { roles: { cache: new Map([[OWNER_ROLE_ID, { id: OWNER_ROLE_ID }]]) } };
    const display = buildRankDisplay(member, null, [OWNER_ROLE_ID]);
    assert.equal(display.level, '∞');
    assert.equal(display.xp, '∞');
    assert.equal(display.realLevel, 0);
    assert.equal(display.realXp, 0);
});

test('buildRankDisplay returns numeric for normal user', () => {
    const member = { roles: { cache: new Map() } };
    const display = buildRankDisplay(member, { xp: 50, total_xp: 150, level: 1 }, [OWNER_ROLE_ID]);
    assert.equal(display.level, 1);
    assert.equal(display.xp, 150);
});

test('buildRankDisplay accepts array of role ids from member.roles', () => {
    const member = { roles: [{ id: OWNER_ROLE_ID }, { id: 'other' }] };
    const display = buildRankDisplay(member, { xp: 0, total_xp: 0, level: 0 }, [OWNER_ROLE_ID]);
    assert.equal(display.realLevel, 0);   // القيم الحقيقية في realLevel (العرض ∞)
    assert.equal(display.unlimited, true);
});

test('buildRankDisplay includes Arabic ordinal for rank position', () => {
    const member = { roles: { cache: new Map() } };
    const display = buildRankDisplay(
        member,
        { xp: 0, total_xp: 0, level: 0 },
        [OWNER_ROLE_ID],
        5  // rank position
    );
    assert.ok(display.rank.includes('٥'), `rank should be Arabic: ${display.rank}`);
});

// ── Owner User IDs (not role-based) ──

test('isUnlimitedLevelUser accepts user-based owner IDs', () => {
    const ownerUser = { id: '1342862461161705583', user: { id: '1342862461161705583' } };
    assert.equal(isUnlimitedLevelUser(ownerUser, [], ['1342862461161705583']), true);
});

test('isUnlimitedLevelUser accepts multiple owner user IDs', () => {
    const owner1 = { id: '1342862461161705583', user: { id: '1342862461161705583' } };
    const owner2 = { id: '1343208964971692042', user: { id: '1343208964971692042' } };
    assert.equal(isUnlimitedLevelUser(owner1, [], ['1342862461161705583', '1343208964971692042']), true);
    assert.equal(isUnlimitedLevelUser(owner2, [], ['1342862461161705583', '1343208964971692042']), true);
});

test('isUnlimitedLevelUser returns false for non-owner users', () => {
    const member = { id: '12345', user: { id: '12345' } };
    assert.equal(isUnlimitedLevelUser(member, [], ['1342862461161705583', '1343208964971692042']), false);
});

test('isUnlimitedLevelUser falls back to user.id property on user objects', () => {
    const userOnly = { id: '1342862461161705583' };
    assert.equal(isUnlimitedLevelUser(userOnly, [], ['1342862461161705583']), true);
});
