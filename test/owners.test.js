// ═══════════════════════════════════════════════════════════════
//  👑 RED Tests — lib/owners.js (fix/owner-infinite Task A)
//
//   المصدر الواحد للأونرز: guild.ownerId أولًا، ثم OWNER_IDS من
//   الـenv — بدون تكرار وبدون أي id ثابت في cogs/ أو lib/.
// ═══════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveOwnerIds, isOwnerUser } from '../lib/owners.js';
import { sortLeaderboardWithOwners, pinOwnersToBoard } from '../lib/leaderboard-sort.js';

// ── helper: env مؤقت لكل اختبار (بيترجع زي ما كان بعده) ──
const ENV_KEY = 'OWNER_IDS';
function withEnv(value, fn) {
    const prev = process.env[ENV_KEY];
    if (value === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = value;
    try {
        fn();
    } finally {
        if (prev === undefined) delete process.env[ENV_KEY];
        else process.env[ENV_KEY] = prev;
    }
}

test('resolveOwnerIds: guild.ownerId first, then env OWNER_IDS, deduplicated', () => {
    withEnv('111,222', () => {
        const guild = { ownerId: '999' };
        assert.deepEqual(resolveOwnerIds(null, guild), ['999', '111', '222']);
    });
});

test('resolveOwnerIds: dedup keeps first occurrence (guild owner also in env)', () => {
    withEnv('999,111', () => {
        const guild = { ownerId: '999' };
        assert.deepEqual(resolveOwnerIds(null, guild), ['999', '111']);
    });
});

test('resolveOwnerIds: no guild → env only (trimmed, blanks dropped)', () => {
    withEnv(' 111 , 222, ,333 ', () => {
        assert.deepEqual(resolveOwnerIds(null, null), ['111', '222', '333']);
    });
});

test('resolveOwnerIds: no env → guild only', () => {
    withEnv(undefined, () => {
        assert.deepEqual(resolveOwnerIds(null, { ownerId: '777' }), ['777']);
    });
});

test('resolveOwnerIds: neither guild nor env → empty array', () => {
    withEnv(undefined, () => {
        assert.deepEqual(resolveOwnerIds(null, null), []);
    });
});

test('resolveOwnerIds: client.ownerIds merged before env, no duplicates', () => {
    withEnv('222,333', () => {
        const client = { ownerIds: new Set(['111', '222']) };
        assert.deepEqual(resolveOwnerIds(client, null), ['111', '222', '333']);
    });
});

test('resolveOwnerIds: everything is a string (numbers coerced)', () => {
    withEnv('222', () => {
        const out = resolveOwnerIds({ ownerIds: new Set([111]) }, { ownerId: 999 });
        assert.deepEqual(out, ['999', '111', '222']);
        for (const id of out) assert.equal(typeof id, 'string');
    });
});

test('resolveOwnerIds: empty/whitespace ownerId is skipped', () => {
    withEnv('111', () => {
        assert.deepEqual(resolveOwnerIds(null, { ownerId: '' }), ['111']);
        assert.deepEqual(resolveOwnerIds(null, {}), ['111']);
        assert.deepEqual(resolveOwnerIds(null, null), ['111']);
    });
});

test('isOwnerUser: true for guild owner / env owner, false for others', () => {
    withEnv('111,222', () => {
        const guild = { ownerId: '999' };
        assert.equal(isOwnerUser('999', null, guild), true);
        assert.equal(isOwnerUser('111', null, guild), true);
        assert.equal(isOwnerUser('333', null, guild), false);
        // من غير guild: guild.ownerId مش متاح
        assert.equal(isOwnerUser('999', null, null), false);
    });
});

test('isOwnerUser: safe on empty/null ids', () => {
    withEnv('111', () => {
        assert.equal(isOwnerUser('', null, null), false);
        assert.equal(isOwnerUser(null, null, null), false);
        assert.equal(isOwnerUser(undefined, null, null), false);
    });
});

// ── ترتيب لوحة المتصدرين مع الأونرز (fix/owner-infinite Task C) ──

test('guild owner pinned #1 even when env OWNER_IDS lists someone else first', () => {
    withEnv('222', () => {
        const guild = { ownerId: '999' };
        const owners = resolveOwnerIds(null, guild); // ['999', '222']
        assert.deepEqual(owners, ['999', '222']);

        const board = [
            { user_id: '222', total_xp: 500_000 },
            { user_id: '999', total_xp: 10 },
        ];
        const sorted = sortLeaderboardWithOwners(board, owners);
        assert.equal(sorted[0].user_id, '999');
        assert.equal(sorted[0]._rank, 1);
        assert.equal(sorted[1].user_id, '222');
        assert.equal(sorted[1]._rank, 2);
    });
});

test('two configured owners keep their env order after the guild owner', () => {
    withEnv('222,111', () => {
        const guild = { ownerId: '999' };
        const owners = resolveOwnerIds(null, guild); // ['999', '222', '111']
        const board = [
            { user_id: '111', total_xp: 900 },
            { user_id: '222', total_xp: 700 },
            { user_id: '999', total_xp: 5 },
        ];
        const sorted = sortLeaderboardWithOwners(board, owners);
        assert.deepEqual(
            sorted.map(r => r.user_id),
            ['999', '222', '111'],
        );
        assert.deepEqual(sorted.map(r => r._rank), [1, 2, 3]);
    });
});

test('non-owner with huge XP stays below all owners', () => {
    withEnv('111,222', () => {
        const guild = { ownerId: '999' };
        const owners = resolveOwnerIds(null, guild);
        const board = [
            { user_id: 'huge', total_xp: 10_000_000 },
            { user_id: '111', total_xp: 1 },
            { user_id: '222', total_xp: 1 },
        ];
        const sorted = pinOwnersToBoard(board, owners);
        assert.equal(sorted[0].user_id, '999');  // guild owner — المركز ١
        assert.equal(sorted[1].user_id, '111');
        assert.equal(sorted[2].user_id, '222');
        assert.equal(sorted[3].user_id, 'huge'); // مهما كان الـXP
        assert.equal(sorted[3]._rank, 4);
    });
});

test('owner without any DB row still appears (injected with 0 XP)', () => {
    withEnv('111', () => {
        const guild = { ownerId: '999' };
        const owners = resolveOwnerIds(null, guild);
        const board = [
            { user_id: 'someone', total_xp: 50 },
            { user_id: '111', total_xp: 30 },
        ];
        const sorted = pinOwnersToBoard(board, owners);
        assert.equal(sorted.length, 3);
        assert.equal(sorted[0].user_id, '999');
        assert.equal(sorted[0].total_xp, 0);   // صف محقون
        assert.equal(sorted[0]._rank, 1);
        // ونفس الصفحة للترتيب: ordinalFor بيبني على نفس pinOwnersToBoard
        const board2 = pinOwnersToBoard(board, owners);
        const idx = board2.findIndex(r => String(r.user_id) === '999');
        assert.equal(idx + 1, 1);
    });
});
