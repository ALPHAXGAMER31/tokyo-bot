import test from 'node:test';
import assert from 'node:assert/strict';
import { sortLeaderboardWithOwners } from '../lib/leaderboard-sort.js';

const OWNER_USER_IDS = ['owner1', 'owner2'];

test('owners are pinned to the top regardless of XP', () => {
    const board = [
        { user_id: 'user_a', total_xp: 9999, level: 99 },
        { user_id: 'owner1', total_xp: 0,    level: 0 },
        { user_id: 'user_b', total_xp: 500,  level: 5 },
    ];
    const sorted = sortLeaderboardWithOwners(board, OWNER_USER_IDS);
    assert.equal(sorted[0].user_id, 'owner1');
});

test('owners maintain their relative order (owner1 before owner2)', () => {
    const board = [
        { user_id: 'owner2', total_xp: 100, level: 1 },
        { user_id: 'owner1', total_xp: 200, level: 2 },
        { user_id: 'user_a', total_xp: 9999, level: 99 },
    ];
    const sorted = sortLeaderboardWithOwners(board, OWNER_USER_IDS);
    assert.equal(sorted[0].user_id, 'owner1');
    assert.equal(sorted[1].user_id, 'owner2');
});

test('non-owner users are sorted by total_xp DESC after owners', () => {
    const board = [
        { user_id: 'user_a', total_xp: 100, level: 1 },
        { user_id: 'owner1', total_xp: 0,   level: 0 },
        { user_id: 'user_b', total_xp: 500, level: 5 },
        { user_id: 'user_c', total_xp: 300, level: 3 },
    ];
    const sorted = sortLeaderboardWithOwners(board, OWNER_USER_IDS);
    assert.equal(sorted[0].user_id, 'owner1');
    assert.equal(sorted[1].user_id, 'user_b'); // 500
    assert.equal(sorted[2].user_id, 'user_c'); // 300
    assert.equal(sorted[3].user_id, 'user_a'); // 100
});

test('owner2 is also pinned to position 2', () => {
    const board = [
        { user_id: 'user_a', total_xp: 9999, level: 99 },
        { user_id: 'owner2', total_xp: 0, level: 0 },
        { user_id: 'user_b', total_xp: 500, level: 5 },
        { user_id: 'owner1', total_xp: 0, level: 0 },
    ];
    const sorted = sortLeaderboardWithOwners(board, OWNER_USER_IDS);
    assert.equal(sorted[0].user_id, 'owner1');
    assert.equal(sorted[1].user_id, 'owner2');
});

test('owners missing from the board do not affect the sort', () => {
    const board = [
        { user_id: 'user_a', total_xp: 500, level: 5 },
        { user_id: 'user_b', total_xp: 300, level: 3 },
    ];
    const sorted = sortLeaderboardWithOwners(board, OWNER_USER_IDS);
    assert.equal(sorted[0].user_id, 'user_a');
    assert.equal(sorted[1].user_id, 'user_b');
});

test('ranks are sequential starting from 1', () => {
    const board = [
        { user_id: 'owner1', total_xp: 0, level: 0 },
        { user_id: 'user_a', total_xp: 500, level: 5 },
        { user_id: 'user_b', total_xp: 300, level: 3 },
    ];
    const sorted = sortLeaderboardWithOwners(board, OWNER_USER_IDS);
    assert.equal(sorted[0]._rank, 1);
    assert.equal(sorted[1]._rank, 2);
    assert.equal(sorted[2]._rank, 3);
});

test('handle empty board', () => {
    const sorted = sortLeaderboardWithOwners([], OWNER_USER_IDS);
    assert.deepEqual(sorted, []);
});

test('handle empty owner list (regular sort by xp DESC)', () => {
    const board = [
        { user_id: 'user_a', total_xp: 100, level: 1 },
        { user_id: 'user_b', total_xp: 500, level: 5 },
    ];
    const sorted = sortLeaderboardWithOwners(board, []);
    assert.equal(sorted[0].user_id, 'user_b'); // 500
    assert.equal(sorted[1].user_id, 'user_a'); // 100
    assert.equal(sorted[0]._rank, 1);
    assert.equal(sorted[1]._rank, 2);
});

test('does not mutate input array', () => {
    const board = [
        { user_id: 'user_a', total_xp: 100, level: 1 },
        { user_id: 'owner1', total_xp: 0, level: 0 },
    ];
    const original = [...board];
    sortLeaderboardWithOwners(board, OWNER_USER_IDS);
    assert.deepEqual(board, original);
});

// أنت في المركز 1 (1343208964971692042)، الأونر التاني في المركز 2 (1342862461161705583)
const REAL_OWNER_IDS = ['1343208964971692042', '1342862461161705583'];

test('real owners: أنت في المركز 1 والأونر التاني في المركز 2', () => {
    const board = [
        { user_id: '1342862461161705583', total_xp: 100, level: 1 },
        { user_id: '1343208964971692042', total_xp: 50,  level: 1 },
        { user_id: 'user_a',              total_xp: 9999, level: 99 },
    ];
    const sorted = sortLeaderboardWithOwners(board, REAL_OWNER_IDS);
    assert.equal(sorted[0].user_id, '1343208964971692042'); // أنت #1
    assert.equal(sorted[1].user_id, '1342862461161705583'); // الأونر التاني #2
    assert.equal(sorted[2].user_id, 'user_a');              // العضو العادي #3
    assert.equal(sorted[0]._rank, 1);
    assert.equal(sorted[1]._rank, 2);
    assert.equal(sorted[2]._rank, 3);
});
