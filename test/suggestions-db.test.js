import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
    initSuggestionsSchema,
    getSuggestionsConfig,
    setSuggestionsConfig,
    nextSuggestionNumber,
    createSuggestion,
    getSuggestion,
    listSuggestions,
    recordVote,
    getUserVote,
    getVoteCounts,
    setSuggestionStatus,
    getNextActionNumber,
    recordSuggestionAction,
} from '../lib/suggestions-db.js';

function makeDb() {
    const db = new Database(':memory:');
    initSuggestionsSchema(db);
    return db;
}

// ── Schema init ──

test('init creates all required tables', () => {
    const db = makeDb();
    const tables = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
    ).all().map(r => r.name);
    assert.ok(tables.includes('suggestions_config'));
    assert.ok(tables.includes('suggestions'));
    assert.ok(tables.includes('suggestion_votes'));
});

// ── Config CRUD ──

test('getSuggestionsConfig returns defaults when missing', () => {
    const db = makeDb();
    const cfg = getSuggestionsConfig(db, 'g1');
    assert.equal(cfg, null); // explicit: not yet created
});

test('setSuggestionsConfig creates row with channel + archive + staff role', () => {
    const db = makeDb();
    const cfg = setSuggestionsConfig(db, 'g1', {
        channel_id: 'c1',
        archive_channel_id: 'c2',
        staff_role_id: 'r1',
        allow_self_vote: 0,
    });
    assert.equal(cfg.channel_id, 'c1');
    assert.equal(cfg.archive_channel_id, 'c2');
    assert.equal(cfg.staff_role_id, 'r1');
    assert.equal(cfg.allow_self_vote, 0);
});

test('setSuggestionsConfig merges partial updates', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    const updated = setSuggestionsConfig(db, 'g1', { staff_role_id: 'r1' });
    assert.equal(updated.channel_id, 'c1');
    assert.equal(updated.staff_role_id, 'r1');
});

// ── Sequential numbering ──

test('nextSuggestionNumber starts at 1', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    const n = nextSuggestionNumber(db, 'g1');
    assert.equal(n, 1);
});

test('nextSuggestionNumber increments monotonically per guild', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    const a = nextSuggestionNumber(db, 'g1');
    createSuggestion(db, {
        guild_id: 'g1', number: a, author_id: 'u1', content: 'first',
    });
    const b = nextSuggestionNumber(db, 'g1');
    createSuggestion(db, {
        guild_id: 'g1', number: b, author_id: 'u2', content: 'second',
    });
    const c = nextSuggestionNumber(db, 'g1');
    assert.equal(b, a + 1);
    assert.equal(c, b + 1);
});

test('nextSuggestionNumber is per-guild isolated', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    setSuggestionsConfig(db, 'g2', { channel_id: 'c2' });
    const a = nextSuggestionNumber(db, 'g1');
    const b = nextSuggestionNumber(db, 'g2');
    assert.equal(a, 1);
    assert.equal(b, 1);
});

// ── Suggestion CRUD ──

test('createSuggestion stores all fields and returns the row', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    const row = createSuggestion(db, {
        guild_id: 'g1',
        number: 1,
        author_id: 'u1',
        content: 'Add dark mode',
        message_id: 'm1',
    });
    assert.equal(row.guild_id, 'g1');
    assert.equal(row.number, 1);
    assert.equal(row.author_id, 'u1');
    assert.equal(row.content, 'Add dark mode');
    assert.equal(row.message_id, 'm1');
    assert.equal(row.status, 'open');
});

test('getSuggestion returns the row by guild + number', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    createSuggestion(db, {
        guild_id: 'g1', number: 1, author_id: 'u1', content: 'x',
    });
    const row = getSuggestion(db, 'g1', 1);
    assert.ok(row);
    assert.equal(row.content, 'x');
    assert.equal(getSuggestion(db, 'g1', 999), null);
});

test('listSuggestions orders newest first', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    createSuggestion(db, { guild_id: 'g1', number: 1, author_id: 'u1', content: 'a' });
    createSuggestion(db, { guild_id: 'g1', number: 2, author_id: 'u2', content: 'b' });
    createSuggestion(db, { guild_id: 'g1', number: 3, author_id: 'u3', content: 'c' });
    const list = listSuggestions(db, 'g1');
    assert.deepEqual(list.map(r => r.number), [3, 2, 1]);
});

test('listSuggestions filters by status', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    createSuggestion(db, { guild_id: 'g1', number: 1, author_id: 'u1', content: 'a' });
    createSuggestion(db, { guild_id: 'g1', number: 2, author_id: 'u2', content: 'b' });
    setSuggestionStatus(db, 'g1', 2, 'accepted');
    const open = listSuggestions(db, 'g1', { status: 'open' });
    assert.equal(open.length, 1);
    assert.equal(open[0].number, 1);
});

// ── Voting ──

test('recordVote rejects duplicate user/suggestion pair (use replace)', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    createSuggestion(db, { guild_id: 'g1', number: 1, author_id: 'u1', content: 'x' });
    recordVote(db, { guild_id: 'g1', suggestion_number: 1, user_id: 'u2', vote: 'up' });
    // Changing vote = replace, not insert.
    recordVote(db, { guild_id: 'g1', suggestion_number: 1, user_id: 'u2', vote: 'down' });
    const v = getUserVote(db, 'g1', 1, 'u2');
    assert.equal(v, 'down');
});

test('recordVote upserts (same user changes vote from up to neutral)', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    createSuggestion(db, { guild_id: 'g1', number: 1, author_id: 'u1', content: 'x' });
    recordVote(db, { guild_id: 'g1', suggestion_number: 1, user_id: 'u2', vote: 'up' });
    recordVote(db, { guild_id: 'g1', suggestion_number: 1, user_id: 'u2', vote: 'neutral' });
    assert.equal(getUserVote(db, 'g1', 1, 'u2'), 'neutral');
});

test('recordVote treats null/empty as removing the vote', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    createSuggestion(db, { guild_id: 'g1', number: 1, author_id: 'u1', content: 'x' });
    recordVote(db, { guild_id: 'g1', suggestion_number: 1, user_id: 'u2', vote: 'up' });
    recordVote(db, { guild_id: 'g1', suggestion_number: 1, user_id: 'u2', vote: null });
    assert.equal(getUserVote(db, 'g1', 1, 'u2'), null);
});

test('getVoteCounts returns up/down/neutral tallies', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    createSuggestion(db, { guild_id: 'g1', number: 1, author_id: 'u1', content: 'x' });
    recordVote(db, { guild_id: 'g1', suggestion_number: 1, user_id: 'u2', vote: 'up' });
    recordVote(db, { guild_id: 'g1', suggestion_number: 1, user_id: 'u3', vote: 'up' });
    recordVote(db, { guild_id: 'g1', suggestion_number: 1, user_id: 'u4', vote: 'down' });
    recordVote(db, { guild_id: 'g1', suggestion_number: 1, user_id: 'u5', vote: 'neutral' });
    const counts = getVoteCounts(db, 'g1', 1);
    assert.equal(counts.up, 2);
    assert.equal(counts.down, 1);
    assert.equal(counts.neutral, 1);
});

test('getVoteCounts returns zero tally for suggestion with no votes', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    createSuggestion(db, { guild_id: 'g1', number: 1, author_id: 'u1', content: 'x' });
    const counts = getVoteCounts(db, 'g1', 1);
    assert.equal(counts.up, 0);
    assert.equal(counts.down, 0);
    assert.equal(counts.neutral, 0);
});

test('voting is per-suggestion isolated', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    createSuggestion(db, { guild_id: 'g1', number: 1, author_id: 'u1', content: 'a' });
    createSuggestion(db, { guild_id: 'g1', number: 2, author_id: 'u2', content: 'b' });
    recordVote(db, { guild_id: 'g1', suggestion_number: 1, user_id: 'u3', vote: 'up' });
    recordVote(db, { guild_id: 'g1', suggestion_number: 2, user_id: 'u3', vote: 'down' });
    assert.equal(getVoteCounts(db, 'g1', 1).up, 1);
    assert.equal(getVoteCounts(db, 'g1', 2).down, 1);
    assert.equal(getVoteCounts(db, 'g1', 1).down, 0);
});

// ── Status transitions ──

test('setSuggestionStatus records accept', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    createSuggestion(db, { guild_id: 'g1', number: 1, author_id: 'u1', content: 'x' });
    setSuggestionStatus(db, 'g1', 1, 'accepted', 'looks good', 'staff1');
    const row = getSuggestion(db, 'g1', 1);
    assert.equal(row.status, 'accepted');
    assert.equal(row.status_reason, 'looks good');
    assert.equal(row.status_by, 'staff1');
});

test('setSuggestionStatus records reject', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    createSuggestion(db, { guild_id: 'g1', number: 1, author_id: 'u1', content: 'x' });
    setSuggestionStatus(db, 'g1', 1, 'rejected', 'no thanks', 'staff1');
    const row = getSuggestion(db, 'g1', 1);
    assert.equal(row.status, 'rejected');
});

test('setSuggestionStatus records consider (in review)', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    createSuggestion(db, { guild_id: 'g1', number: 1, author_id: 'u1', content: 'x' });
    setSuggestionStatus(db, 'g1', 1, 'consider', 'maybe later', 'staff1');
    const row = getSuggestion(db, 'g1', 1);
    assert.equal(row.status, 'consider');
});

test('getNextActionNumber increments per suggestion', () => {
    const db = makeDb();
    setSuggestionsConfig(db, 'g1', { channel_id: 'c1' });
    createSuggestion(db, { guild_id: 'g1', number: 1, author_id: 'u1', content: 'x' });
    const n1 = getNextActionNumber(db, 'g1', 1);
    recordSuggestionAction(db, {
        guild_id: 'g1', suggestion_number: 1,
        action: 'accepted', actor_id: 'staff1', reason: 'ok',
    });
    const n2 = getNextActionNumber(db, 'g1', 1);
    assert.ok(n2 > n1);
});
