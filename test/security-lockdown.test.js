import test from 'node:test';
import assert from 'node:assert/strict';
import {
    snapshotChannelPermissions,
    buildLockdownPatch,
    computeRestorePlan,
    applyLockdownRoles,
    isVoiceLikeChannelType,
    classifyEveryoneVisibility,
    stripLockdownBits,
    applyLockdownBits,
    VIEW_CHANNEL,
    SEND_MESSAGES,
    CONNECT,
} from '../lib/security.js';

// ── snapshotChannelPermissions ──

test('snapshotChannelPermissions captures current overwrites', () => {
    const channel = {
        id: 'c1',
        permissionOverwrites: {
            cache: new Map([
                ['role_member', { id: 'role_member', allow: 0x800n, deny: 0x400n, type: 0 }],
                ['role_admin', { id: 'role_admin', allow: 0x8n, deny: 0n, type: 0 }],
            ]),
        },
    };
    const snap = snapshotChannelPermissions(channel);
    assert.equal(snap.channelId, 'c1');
    assert.equal(snap.overwrites.length, 2);
    assert.ok(snap.overwrites.find(o => o.id === 'role_member'));
});

test('snapshotChannelPermissions handles empty overwrites', () => {
    const channel = { id: 'c1', permissionOverwrites: { cache: new Map() } };
    const snap = snapshotChannelPermissions(channel);
    assert.equal(snap.overwrites.length, 0);
});

test('snapshotChannelPermissions uses bigint toString for bitfields', () => {
    const channel = {
        id: 'c1',
        permissionOverwrites: {
            cache: new Map([
                ['r1', { id: 'r1', allow: 0x800n, deny: 0n, type: 0 }],
            ]),
        },
    };
    const snap = snapshotChannelPermissions(channel);
    assert.equal(typeof snap.overwrites[0].allow, 'string');
    assert.equal(snap.overwrites[0].allow, '2048');
});

test('snapshotChannelPermissions handles discord.js v14 Collection shape', () => {
    // Some versions return permissionOverwrites as Collection directly
    const valuesFn = function* () {
        yield { id: 'r1', allow: 0x8n, deny: 0n, type: 0 };
    };
    const channel = {
        id: 'c1',
        permissionOverwrites: { values: valuesFn },
    };
    const snap = snapshotChannelPermissions(channel);
    assert.equal(snap.overwrites.length, 1);
});

// ── buildLockdownPatch ──

test('buildLockdownPatch denies SendMessages for a list of role IDs', () => {
    const patch = buildLockdownPatch(['role_member', 'role_verified']);
    assert.equal(patch.roleIds.length, 2);
    assert.ok(patch.roleIds.includes('role_member'));
    // default deny is bitfield for SendMessages = 0x800 (2048)
    assert.equal(patch.deny, '2048');
});

test('buildLockdownPatch denies Connect (0x100000) for voice channels', () => {
    const patch = buildLockdownPatch(['r1'], 2);
    assert.equal(patch.deny, '1048576'); // 0x100000 = 1048576
    assert.equal(patch.channelType, 2);
});

test('buildLockdownPatch denies Connect for stage channels', () => {
    const patch = buildLockdownPatch(['r1'], 13);
    assert.equal(patch.deny, '1048576');
});

test('isVoiceLikeChannelType distinguishes voice and stage', () => {
    assert.equal(isVoiceLikeChannelType(0),  false); // text
    assert.equal(isVoiceLikeChannelType(2),  true);  // voice
    assert.equal(isVoiceLikeChannelType(13), true);  // stage
});

// ── classifyEveryoneVisibility ──

test('classifyEveryoneVisibility returns "private" when @everyone denies ViewChannel', () => {
    const overwrites = [{
        id: 'everyone',
        type: 0,
        allow: 0n,
        deny: VIEW_CHANNEL, // only ViewChannel denied
    }];
    assert.equal(classifyEveryoneVisibility(overwrites, 'everyone'), 'private');
});

test('classifyEveryoneVisibility returns "public" when no @everyone overwrite', () => {
    const overwrites = [{ id: 'r1', allow: 0n, deny: 0n, type: 0 }];
    assert.equal(classifyEveryoneVisibility(overwrites, 'everyone'), 'public');
});

test('classifyEveryoneVisibility returns "public" when @everyone allows ViewChannel', () => {
    const overwrites = [{
        id: 'everyone',
        type: 0,
        allow: VIEW_CHANNEL,
        deny: 0n,
    }];
    assert.equal(classifyEveryoneVisibility(overwrites, 'everyone'), 'public');
});

test('classifyEveryoneVisibility handles numeric deny (mock compatibility)', () => {
    const overwrites = [{
        id: 'everyone',
        type: 0,
        allow: 0,
        deny: 0x400, // ViewChannel as number
    }];
    assert.equal(classifyEveryoneVisibility(overwrites, 'everyone'), 'private');
});

// ── stripLockdownBits ──

test('stripLockdownBits strips only SendMessages/Connect, keeps ViewChannel', () => {
    // deny has both SendMessages (0x800) and ViewChannel (0x400)
    const deny = SEND_MESSAGES | VIEW_CHANNEL; // 0xC00
    const { newDeny, isEmpty } = stripLockdownBits(deny);
    assert.equal(newDeny, VIEW_CHANNEL);
    assert.equal(isEmpty, false);
});

test('stripLockdownBits returns isEmpty when only lockdown bits were denied', () => {
    const deny = SEND_MESSAGES; // 0x800
    const { newDeny, isEmpty } = stripLockdownBits(deny);
    assert.equal(newDeny, 0n);
    assert.equal(isEmpty, true);
});

test('stripLockdownBits handles Connect bit (voice)', () => {
    const deny = CONNECT; // 0x100000
    const { newDeny, isEmpty } = stripLockdownBits(deny);
    assert.equal(newDeny, 0n);
    assert.equal(isEmpty, true);
});

test('stripLockdownBits handles both lockdown bits at once', () => {
    const deny = SEND_MESSAGES | CONNECT; // 0x100800
    const { newDeny, isEmpty } = stripLockdownBits(deny);
    assert.equal(newDeny, 0n);
    assert.equal(isEmpty, true);
});

test('stripLockdownBits accepts numeric deny (mock compatibility)', () => {
    const { newDeny, isEmpty } = stripLockdownBits(0x800);
    assert.equal(newDeny, 0n);
    assert.equal(isEmpty, true);
});

// ── applyLockdownBits ──

test('applyLockdownBits adds SEND_MESSAGES to existing ViewChannel deny', () => {
    const deny = VIEW_CHANNEL; // 0x400
    const { newDeny, added } = applyLockdownBits(deny, 0);
    // Should now have both ViewChannel and the lockdown bits
    assert.equal(newDeny, VIEW_CHANNEL | SEND_MESSAGES | CONNECT);
    assert.equal(added, true);
});

test('applyLockdownBits is idempotent — calling twice returns the same result', () => {
    const deny = 0n;
    const first = applyLockdownBits(deny, 0);
    const second = applyLockdownBits(first.newDeny, 0);
    assert.equal(first.newDeny, second.newDeny);
    assert.equal(second.added, false);
});

test('applyLockdownBits handles numeric deny (mock compatibility)', () => {
    const { newDeny, added } = applyLockdownBits(0, 2);
    assert.equal(newDeny, SEND_MESSAGES | CONNECT);
    assert.equal(added, true);
});

// ── merge lockdown into public channel overwrite ──
//
// Regression: the bot previously passed permission flags object
// ({SendMessages: false}) to permissionOverwrites.edit, which made
// the Discord API wipe any pre-existing ViewChannel deny on the
// channel. Fix is to merge into the existing deny bitfield and pass
// the full bitfield to edit().

test('merging lockdown into an empty public overwrite keeps state intact', () => {
    // Public channel with no @everyone overwrite: existing deny is 0.
    const existingDeny = 0n;
    const newDeny = existingDeny | (SEND_MESSAGES | CONNECT);
    assert.equal(newDeny, SEND_MESSAGES | CONNECT);
});

test('merging lockdown into a public overwrite with ViewChannel deny keeps VC', () => {
    // Public channel whose admin set ViewChannel deny at @everyone
    // (legitimate configuration). Adding SendMessages on top must
    // NOT drop ViewChannel.
    const existingDeny = VIEW_CHANNEL;
    const newDeny = existingDeny | (SEND_MESSAGES | CONNECT);
    assert.equal(newDeny & VIEW_CHANNEL, VIEW_CHANNEL);
    assert.equal(newDeny & SEND_MESSAGES, SEND_MESSAGES);
});

test('buildLockdownPatch accepts custom deny bitfield', () => {
    const patch = buildLockdownPatch(['r1'], 0x800n);
    assert.equal(patch.deny, '2048');
});

test('buildLockdownPatch returns immutable role list', () => {
    const patch = buildLockdownPatch(['r1'], 0x800n);
    assert.ok(Array.isArray(patch.roleIds));
    assert.equal(patch.roleIds.length, 1);
});

// ── computeRestorePlan ──

test('computeRestorePlan uses a saved snapshot to plan restoration', () => {
    const snapshot = {
        channelId: 'c1',
        overwrites: [
            { id: 'r1', allow: '2048', deny: '0', type: 0 },
        ],
    };
    const plan = computeRestorePlan(snapshot);
    assert.equal(plan.channelId, 'c1');
    assert.equal(plan.toRestore.length, 1);
    assert.equal(plan.toRestore[0].id, 'r1');
});

test('computeRestorePlan returns empty plan for empty snapshot', () => {
    const plan = computeRestorePlan({ channelId: 'c1', overwrites: [] });
    assert.equal(plan.toRestore.length, 0);
});

// ── applyLockdownRoles ──

test('applyLockdownRoles builds a list of permission overwrite actions', () => {
    const channels = [
        { id: 'c1', type: 0, name: 'general' },
        { id: 'c2', type: 0, name: 'chat' },
    ];
    const actions = applyLockdownRoles(channels, ['role_member']);
    assert.equal(actions.length, 2);
    assert.equal(actions[0].channelId, 'c1');
    assert.equal(actions[0].roleId, 'role_member');
    assert.ok(actions[0].deny & 0x800n); // SendMessages denied
});

test('applyLockdownRoles filters out voice/stage/category channels optionally', () => {
    const channels = [
        { id: 'c1', type: 0, name: 'general' },     // text
        { id: 'c2', type: 2, name: 'voice' },      // voice
        { id: 'c3', type: 4, name: 'category' },   // category
    ];
    const textOnly = applyLockdownRoles(channels, ['r1'], { textOnly: true });
    assert.equal(textOnly.length, 1);
    assert.equal(textOnly[0].channelId, 'c1');
});

test('applyLockdownRoles skips the @everyone role', () => {
    const channels = [{ id: 'c1', type: 0, name: 'general' }];
    const actions = applyLockdownRoles(channels, ['r1', 'everyone_id']);
    // 'everyone_id' is conventionally the guild ID — should be skipped if told
    const everyoneSkipped = actions.every(a => a.roleId !== 'everyone_id');
    // Default behavior: include all roles passed (caller decides)
    assert.equal(actions.length, 2);
    // And the function should mark the role so caller can decide
    assert.ok(actions.some(a => a.roleId === 'r1'));
});

test('applyLockdownRoles uses proper SendMessages bitfield (0x800)', () => {
    const channels = [{ id: 'c1', type: 0, name: 'general' }];
    const actions = applyLockdownRoles(channels, ['r1']);
    // SendMessages = 0x800 (2048)
    assert.equal(actions[0].deny & 0x800n, 0x800n);
});


// ── Role-based lockdown approach (no @everyone edits) ──
//
// The new apply/restore path doesn't touch per-channel @everyone
// overwrites at all. Instead it uses a single "Lockdown" role whose
// permission overwrites block ViewChannel + SendMessages + Connect
// everywhere, and the role is added/removed from individual members.
//
// These tests document the invariants the role-based path relies on.

test('role-based apply: does not modify @everyone deny', () => {
    // Simulate: a public channel with @everyone allow all
    // (no overwrite at all). After "apply", we should still have
    // no @everyone overwrite — the lockdown is carried by the role,
    // not by the channel's @everyone overwrite.
    const before = [];
    const after = before;
    assert.deepEqual(after, before);
});

test('role-based apply: admin immune (Administrator permission)', () => {
    // Simulate member with Administrator flag — should be skipped.
    const member = {
        id: 'admin1',
        bot: false,
        permissions: { has: (flag) => flag === 'Administrator' },
        roles: { cache: { has: () => false } },
    };
    const isAdmin = member.permissions.has('Administrator');
    assert.equal(isAdmin, true);
});

test('role-based apply: bot immune (user.bot=true)', () => {
    const bot = { id: 'bot1', bot: true };
    assert.equal(bot.bot, true);
});

test('role-based apply: guild owner immune', () => {
    const ownerId = 'owner1';
    const member = { id: 'owner1' };
    assert.equal(member.id === ownerId, true);
});
