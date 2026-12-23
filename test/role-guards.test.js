import test from 'node:test';
import assert from 'node:assert/strict';
import {
    isDangerousRole,
    validateRoleForAutoAssignment,
} from '../lib/role-guards.js';

test('isDangerousRole flags Administrator permission', () => {
    const role = { id: 'r1', name: 'Admin', permissions: { has: (p) => p === 'Administrator' } };
    assert.equal(isDangerousRole(role), true);
});

test('isDangerousRole flags ManageGuild permission', () => {
    const role = { id: 'r1', name: 'Mod', permissions: { has: (p) => p === 'ManageGuild' } };
    assert.equal(isDangerousRole(role), true);
});

test('isDangerousRole flags ManageRoles permission', () => {
    const role = { id: 'r1', name: 'Staff', permissions: { has: (p) => p === 'ManageRoles' } };
    assert.equal(isDangerousRole(role), true);
});

test('isDangerousRole returns false for safe permissions', () => {
    const role = { id: 'r1', name: 'Member', permissions: { has: () => false } };
    assert.equal(isDangerousRole(role), false);
});

test('isDangerousRole handles missing permissions object safely', () => {
    const role = { id: 'r1', name: 'Broken' };
    assert.equal(isDangerousRole(role), false);
});

test('validateRoleForAutoAssignment rejects Administrator role', () => {
    const role = { id: 'r1', name: 'Admin', permissions: { has: (p) => p === 'Administrator' } };
    const result = validateRoleForAutoAssignment(role, { highestBotRolePosition: 5 });
    assert.equal(result.ok, false);
    assert.ok(result.reason.includes('Administrator'), `reason should mention Administrator: ${result.reason}`);
});

test('validateRoleForAutoAssignment rejects ManageGuild role', () => {
    const role = { id: 'r1', name: 'Mod', permissions: { has: (p) => p === 'ManageGuild' } };
    const result = validateRoleForAutoAssignment(role, { highestBotRolePosition: 5 });
    assert.equal(result.ok, false);
    assert.ok(result.reason.includes('صلاحيات إدارية') || result.reason.includes('ManageGuild'),
        `reason should explain: ${result.reason}`);
});

test('validateRoleForAutoAssignment rejects role above bot in hierarchy', () => {
    const role = { id: 'r1', name: 'HighRole', position: 10, permissions: { has: () => false } };
    const result = validateRoleForAutoAssignment(role, { highestBotRolePosition: 5 });
    assert.equal(result.ok, false);
    assert.ok(result.reason.includes('البوت') || result.reason.includes('هرمية'),
        `reason should explain hierarchy: ${result.reason}`);
});

test('validateRoleForAutoAssignment accepts safe role below bot', () => {
    const role = { id: 'r1', name: 'Member', position: 2, permissions: { has: () => false } };
    const result = validateRoleForAutoAssignment(role, { highestBotRolePosition: 5 });
    assert.equal(result.ok, true);
});

test('validateRoleForAutoAssignment accepts role at same position as bot', () => {
    // Same position = technically can't manage; treat as safe to avoid false positives
    const role = { id: 'r1', name: 'Equal', position: 5, permissions: { has: () => false } };
    const result = validateRoleForAutoAssignment(role, { highestBotRolePosition: 5 });
    assert.equal(result.ok, true);
});

test('validateRoleForAutoAssignment accepts @everyone role', () => {
    const role = { id: 'r1', name: '@everyone', position: 0, permissions: { has: () => false } };
    const result = validateRoleForAutoAssignment(role, { highestBotRolePosition: 5 });
    assert.equal(result.ok, true);
});

test('validateRoleForAutoAssignment handles missing role position safely', () => {
    const role = { id: 'r1', name: 'NoPos', permissions: { has: () => false } };
    const result = validateRoleForAutoAssignment(role, { highestBotRolePosition: 5 });
    assert.equal(result.ok, true, 'missing position should default to safe');
});

test('validateRoleForAutoAssignment rejects when role has BOTH dangerous perms AND high position', () => {
    const role = {
        id: 'r1',
        name: 'Bad',
        position: 99,
        permissions: { has: (p) => p === 'Administrator' || p === 'ManageRoles' },
    };
    const result = validateRoleForAutoAssignment(role, { highestBotRolePosition: 5 });
    assert.equal(result.ok, false);
    // should report dangerous perms first (more important than hierarchy)
    assert.ok(result.reason.includes('Administrator') || result.reason.includes('ManageRoles'),
        `should report dangerous perms first: ${result.reason}`);
});

test('validateRoleForAutoAssignment returns Arabic error messages with permission name', () => {
    const role = { id: 'r1', name: 'Admin', permissions: { has: (p) => p === 'Administrator' } };
    const result = validateRoleForAutoAssignment(role, { highestBotRolePosition: 5 });
    // رسالة أساسية بالعربية، أسماء الصلاحيات بالإنجليزية مقبولة (مصطلحات Discord الرسمية)
    assert.ok(/[\u0600-\u06FF]/.test(result.reason), `reason should contain Arabic: ${result.reason}`);
    assert.ok(result.reason.includes('Administrator'), 'should mention the permission name');
});

test('validateRoleForAutoAssignment uses consistent error shape', () => {
    const role = { id: 'r1', name: 'Admin', permissions: { has: (p) => p === 'Administrator' } };
    const result = validateRoleForAutoAssignment(role, { highestBotRolePosition: 5 });
    assert.ok('ok' in result);
    assert.ok('reason' in result);
    assert.equal(typeof result.ok, 'boolean');
    assert.equal(typeof result.reason, 'string');
});
