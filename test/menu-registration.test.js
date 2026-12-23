// ═══════════════════════════════════════════════════════════════
//  🧭 Tests — lib/menu.js kept layer (ux/hub-redesign Task E)
//
//   Task E deleted the old interactive menu layer (catalogs,
//   sections, buttons, planners, deferral helpers) along with
//   their tests. This file pins the survivors that index.js and
//   cogs/menu.js still import:
//     1. ALLOWED_COMMAND_NAMES / shouldKeepCommand
//     2. buildMasterRegistrationPlan
//     3. canUserAccessAdminAction
//   (Replaces the deleted test/menu-defer.test.js, menu.test.js
//    and menu-sections.test.js — every kept assertion lives on here.)
// ═══════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    ALLOWED_COMMAND_NAMES,
    shouldKeepCommand,
    buildMasterRegistrationPlan,
    canUserAccessAdminAction,
} from '../lib/menu.js';

// ── ALLOWED_COMMAND_NAMES / shouldKeepCommand ──

test('ALLOWED_COMMAND_NAMES contains at, tokyo-admin', () => {
    assert.deepEqual(
        [...ALLOWED_COMMAND_NAMES].sort(),
        ['tokyo', 'tokyo-admin'],
    );
});

test('shouldKeepCommand returns true for at + tokyo-admin, false for anything else', () => {
    for (const n of ['tokyo', 'tokyo-admin']) {
        assert.equal(shouldKeepCommand(n), true, `${n} should be kept`);
    }
    assert.equal(shouldKeepCommand('menu'), false);
    assert.equal(shouldKeepCommand('mod-menu'), false);
    assert.equal(shouldKeepCommand('help'), false);
    assert.equal(shouldKeepCommand('staff-help'), false);
    assert.equal(shouldKeepCommand('stats'), false);
    assert.equal(shouldKeepCommand('backup-db'), false);
    assert.equal(shouldKeepCommand('rank'), false);
});

// ── buildMasterRegistrationPlan ──

test('buildMasterRegistrationPlan includes at + tokyo-admin', () => {
    const plan = buildMasterRegistrationPlan();
    assert.equal(plan.keep.length, 2);
    const names = plan.keep.map(c => c.name).sort();
    assert.deepEqual(names, ['tokyo', 'tokyo-admin']);
    // The plan can report "remove" if older commands were registered.
    assert.ok(Array.isArray(plan.remove));
});

test('buildMasterRegistrationPlan.keep entries have data (SlashCommandBuilder-like)', () => {
    const plan = buildMasterRegistrationPlan();
    for (const c of plan.keep) {
        assert.ok(c.data, `${c.name} missing data`);
        assert.ok(typeof c.data.name === 'string');
    }
});

// ── canUserAccessAdminAction ──

test('canUserAccessAdminAction requires Administrator bit or owner', () => {
    const member = { id: 'u1', permissions: { has: (p) => p === 1n << 3n }, owner: false };
    assert.equal(canUserAccessAdminAction(member, { ownerIds: [] }), true);  // admin perm
    const nonAdmin = { id: 'u2', permissions: { has: () => false }, owner: false };
    assert.equal(canUserAccessAdminAction(nonAdmin, { ownerIds: [] }), false);
    const owner = { id: 'owner1', permissions: { has: () => false }, owner: true };
    assert.equal(canUserAccessAdminAction(owner, { ownerIds: [] }), true);
    // Configured owner id (Owner Immunity from /owner-commands).
    const god = { id: 'u3', permissions: { has: () => false }, owner: false };
    assert.equal(canUserAccessAdminAction(god, { ownerIds: ['u3'] }), true);
});
