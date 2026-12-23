import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
    initTicketsSchema,
    getTicketsConfig,
    setTicketsConfig,
    nextTicketNumber,
    openTicket,
    getTicketByChannel,
    getTicketByNumber,
    listTicketsForUser,
    listOpenTicketsForUser,
    closeTicket,
    setTicketClaimed,
    recordTicketMessage,
    listTicketMessages,
    nextTicketMessageNumber,
    addTicketParticipant,
    removeTicketParticipant,
    listTicketParticipants,
    isTicketParticipant,
} from '../lib/tickets-db.js';

function makeDb() {
    const db = new Database(':memory:');
    initTicketsSchema(db);
    return db;
}

// ── Schema init ──

test('init creates all required tables', () => {
    const db = makeDb();
    const names = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
    ).all().map(r => r.name);
    for (const t of [
        'tickets_config',
        'tickets',
        'ticket_messages',
        'ticket_participants',
    ]) {
        assert.ok(names.includes(t), `missing table ${t}`);
    }
});

// ── Config CRUD ──

test('getTicketsConfig returns defaults when missing', () => {
    const db = makeDb();
    assert.equal(getTicketsConfig(db, 'g1'), null);
});

test('setTicketsConfig sets panel, log, category, staff role', () => {
    const db = makeDb();
    const cfg = setTicketsConfig(db, 'g1', {
        panel_channel_id: 'p1',
        log_channel_id:   'l1',
        category_id:      'cat1',
        staff_role_id:    'r1',
        max_active_per_user: 2,
    });
    assert.equal(cfg.panel_channel_id, 'p1');
    assert.equal(cfg.log_channel_id, 'l1');
    assert.equal(cfg.category_id, 'cat1');
    assert.equal(cfg.staff_role_id, 'r1');
    assert.equal(cfg.max_active_per_user, 2);
});

test('setTicketsConfig merges partial updates', () => {
    const db = makeDb();
    setTicketsConfig(db, 'g1', { panel_channel_id: 'p1' });
    const updated = setTicketsConfig(db, 'g1', { staff_role_id: 'r1' });
    assert.equal(updated.panel_channel_id, 'p1');
    assert.equal(updated.staff_role_id, 'r1');
});

// ── Sequential numbering ──

test('nextTicketNumber starts at 1 per guild', () => {
    const db = makeDb();
    assert.equal(nextTicketNumber(db, 'g1'), 1);
});

test('nextTicketNumber is per-guild isolated', () => {
    const db = makeDb();
    assert.equal(nextTicketNumber(db, 'g1'), 1);
    assert.equal(nextTicketNumber(db, 'g2'), 1);
});

test('nextTicketNumber increments only after openTicket', () => {
    const db = makeDb();
    const a = nextTicketNumber(db, 'g1');
    openTicket(db, { guild_id: 'g1', number: a, channel_id: 'c1', user_id: 'u1', subject: 'x' });
    const b = nextTicketNumber(db, 'g1');
    openTicket(db, { guild_id: 'g1', number: b, channel_id: 'c2', user_id: 'u2', subject: 'y' });
    const c = nextTicketNumber(db, 'g1');
    assert.equal(a, 1);
    assert.equal(b, 2);
    assert.equal(c, 3);
});

// ── openTicket / getTicket ──

test('openTicket stores all fields with default status=open', () => {
    const db = makeDb();
    const row = openTicket(db, {
        guild_id:   'g1',
        number:     1,
        channel_id: 'c1',
        user_id:    'u1',
        subject:    'Help with dark mode',
        category:   'support',
    });
    assert.equal(row.status, 'open');
    assert.equal(row.category, 'support');
    assert.equal(row.subject, 'Help with dark mode');
    assert.equal(row.user_id, 'u1');
});

test('openTicket rejects duplicate channel_id', () => {
    const db = makeDb();
    openTicket(db, { guild_id: 'g1', number: 1, channel_id: 'c1', user_id: 'u1', subject: 'x' });
    assert.throws(() => {
        openTicket(db, { guild_id: 'g1', number: 2, channel_id: 'c1', user_id: 'u2', subject: 'y' });
    });
});

test('getTicketByChannel returns the row', () => {
    const db = makeDb();
    openTicket(db, { guild_id: 'g1', number: 1, channel_id: 'c1', user_id: 'u1', subject: 'x' });
    const t = getTicketByChannel(db, 'c1');
    assert.ok(t);
    assert.equal(t.number, 1);
    assert.equal(getTicketByChannel(db, 'nope'), null);
});

test('getTicketByNumber returns the row scoped to guild', () => {
    const db = makeDb();
    openTicket(db, { guild_id: 'g1', number: 1, channel_id: 'c1', user_id: 'u1', subject: 'x' });
    openTicket(db, { guild_id: 'g2', number: 1, channel_id: 'c2', user_id: 'u2', subject: 'y' });
    assert.equal(getTicketByNumber(db, 'g1', 1).channel_id, 'c1');
    assert.equal(getTicketByNumber(db, 'g2', 1).channel_id, 'c2');
});

// ── List tickets for user ──

test('listTicketsForUser returns all of the user tickets', () => {
    const db = makeDb();
    openTicket(db, { guild_id: 'g1', number: 1, channel_id: 'c1', user_id: 'u1', subject: 'a' });
    openTicket(db, { guild_id: 'g1', number: 2, channel_id: 'c2', user_id: 'u1', subject: 'b' });
    openTicket(db, { guild_id: 'g1', number: 3, channel_id: 'c3', user_id: 'u2', subject: 'c' });
    const list = listTicketsForUser(db, 'g1', 'u1');
    assert.equal(list.length, 2);
    assert.deepEqual(list.map(r => r.number), [2, 1]);
});

test('listOpenTicketsForUser only returns status=open', () => {
    const db = makeDb();
    openTicket(db, { guild_id: 'g1', number: 1, channel_id: 'c1', user_id: 'u1', subject: 'a' });
    openTicket(db, { guild_id: 'g1', number: 2, channel_id: 'c2', user_id: 'u1', subject: 'b' });
    closeTicket(db, 'g1', 1, 'done');
    const open = listOpenTicketsForUser(db, 'g1', 'u1');
    assert.equal(open.length, 1);
    assert.equal(open[0].number, 2);
});

// ── closeTicket ──

test('closeTicket sets status=closed and stores reason', () => {
    const db = makeDb();
    openTicket(db, { guild_id: 'g1', number: 1, channel_id: 'c1', user_id: 'u1', subject: 'x' });
    closeTicket(db, 'g1', 1, 'resolved');
    const t = getTicketByNumber(db, 'g1', 1);
    assert.equal(t.status, 'closed');
    assert.equal(t.close_reason, 'resolved');
    assert.ok(t.closed_at);
});

// ── Claim ──

test('setTicketClaimed records the staff member', () => {
    const db = makeDb();
    openTicket(db, { guild_id: 'g1', number: 1, channel_id: 'c1', user_id: 'u1', subject: 'x' });
    setTicketClaimed(db, 'g1', 1, 'staff1');
    const t = getTicketByNumber(db, 'g1', 1);
    assert.equal(t.claimed_by, 'staff1');
});

test('setTicketClaimed with null clears the claim', () => {
    const db = makeDb();
    openTicket(db, { guild_id: 'g1', number: 1, channel_id: 'c1', user_id: 'u1', subject: 'x' });
    setTicketClaimed(db, 'g1', 1, 'staff1');
    setTicketClaimed(db, 'g1', 1, null);
    const t = getTicketByNumber(db, 'g1', 1);
    assert.equal(t.claimed_by, null);
});

// ── Messages ──

test('recordTicketMessage stores messages in order', () => {
    const db = makeDb();
    openTicket(db, { guild_id: 'g1', number: 1, channel_id: 'c1', user_id: 'u1', subject: 'x' });
    recordTicketMessage(db, { channel_id: 'c1', author: 'u1', content: 'hello' });
    recordTicketMessage(db, { channel_id: 'c1', author: 'staff1', content: 'hi there' });
    const msgs = listTicketMessages(db, 'c1');
    assert.equal(msgs.length, 2);
    assert.equal(msgs[0].content, 'hello');
    assert.equal(msgs[1].content, 'hi there');
});

test('recordTicketMessage is scoped to channel', () => {
    const db = makeDb();
    recordTicketMessage(db, { channel_id: 'c1', author: 'u1', content: 'in c1' });
    recordTicketMessage(db, { channel_id: 'c2', author: 'u2', content: 'in c2' });
    assert.equal(listTicketMessages(db, 'c1').length, 1);
    assert.equal(listTicketMessages(db, 'c2').length, 1);
});

test('nextTicketMessageNumber is per-channel monotonic', () => {
    const db = makeDb();
    const a = nextTicketMessageNumber(db, 'c1');
    recordTicketMessage(db, { channel_id: 'c1', author: 'u1', content: 'x' });
    const b = nextTicketMessageNumber(db, 'c1');
    assert.equal(b, a + 1);
});

// ── Participants (add/remove members from a ticket) ──

test('addTicketParticipant stores user; isTicketParticipant returns true', () => {
    const db = makeDb();
    addTicketParticipant(db, 'c1', 'u1', 'opener');
    assert.equal(isTicketParticipant(db, 'c1', 'u1'), true);
    assert.equal(isTicketParticipant(db, 'c1', 'u2'), false);
});

test('removeTicketParticipant deletes the row', () => {
    const db = makeDb();
    addTicketParticipant(db, 'c1', 'u1', 'opener');
    removeTicketParticipant(db, 'c1', 'u1');
    assert.equal(isTicketParticipant(db, 'c1', 'u1'), false);
});

test('addTicketParticipant replaces existing role for the same user', () => {
    const db = makeDb();
    addTicketParticipant(db, 'c1', 'u1', 'opener');
    addTicketParticipant(db, 'c1', 'u1', 'added');
    const list = listTicketParticipants(db, 'c1');
    assert.equal(list.length, 1);
    assert.equal(list[0].role, 'added');
});

test('listTicketParticipants returns all members of a ticket', () => {
    const db = makeDb();
    addTicketParticipant(db, 'c1', 'u1', 'opener');
    addTicketParticipant(db, 'c1', 'u2', 'added');
    addTicketParticipant(db, 'c2', 'u3', 'opener');
    const c1 = listTicketParticipants(db, 'c1');
    assert.equal(c1.length, 2);
    assert.deepEqual(c1.map(p => p.user_id), ['u1', 'u2']);
});
