import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { getMemberCount, getWelcomeMemberNumber } from '../lib/welcome-utils.js';

test('gets the fresh member count from the guild fetch result', async () => {
    const guild = {
        memberCount: 41,
        async fetch() { return { memberCount: 42 }; },
    };
    assert.equal(await getMemberCount(guild), 42);
});

test('falls back to the cached count when fetching fails', async () => {
    const guild = {
        memberCount: 41,
        async fetch() { throw new Error('network'); },
    };
    assert.equal(await getMemberCount(guild), 41);
});

test('assigns a new number when a member rejoins', () => {
    const db = new Database(':memory:');
    assert.equal(getWelcomeMemberNumber(db, 'guild-1', 'user-a', 44), 45);
    assert.equal(getWelcomeMemberNumber(db, 'guild-1', 'user-b', 45), 46);
    assert.equal(getWelcomeMemberNumber(db, 'guild-1', 'user-a', 45), 47);
    db.close();
});
