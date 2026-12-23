import test from 'node:test';
import assert from 'node:assert/strict';
import {
    normalizeSqlDate,
    buildWeeklySummary,
    diffPermissionOverwrites,
    classifyDelayedTickets,
} from '../lib/reports.js';

test('normalizeSqlDate parses SQLite UTC datetime', () => {
    assert.equal(normalizeSqlDate('2026-10-01 12:00:00'), Date.parse('2026-10-01T12:00:00Z'));
    assert.equal(normalizeSqlDate('2026-10-01T12:00:00Z'), Date.parse('2026-10-01T12:00:00Z'));
    assert.equal(normalizeSqlDate(null), null);
    assert.equal(normalizeSqlDate(undefined), null);
    assert.equal(normalizeSqlDate(''), null);
});

test('buildWeeklySummary renders totals and top categories', () => {
    const txt = buildWeeklySummary({
        total: 10,
        open: 3,
        closed: 7,
        byCategory: [{ category: 'دعم', count: 6 }, { category: 'شكوى', count: 3 }],
        avgMsgsPerTicket: 4.5,
    });
    assert.ok(txt.includes('إجمالي التذاكر'));
    assert.ok(txt.includes('10'));
    assert.ok(txt.includes('مفتوحة'));
    assert.ok(txt.includes('🥇'));
    assert.ok(txt.includes('دعم'));
    assert.ok(txt.includes('4.5'));
});

test('buildWeeklySummary handles empty data', () => {
    const txt = buildWeeklySummary({ total: 0, byCategory: [], avgMsgsPerTicket: 0 });
    assert.ok(txt.includes('0'));
    assert.ok(!txt.includes('🥇'));
});

test('diffPermissionOverwrites detects added / removed / changed overwrites', () => {
    const current = new Map([
        ['r1', { type: 'role', allow: 1n << 8n, deny: 0n }],  // اتغير: رؤية القناة اتضافت
        ['r2', { type: 'role', allow: 1n << 10n, deny: 0n }], // جديد
    ]);
    const previous = new Map([
        ['r1', { type: 'role', allow: 0n, deny: 0n }],
        ['r3', { type: 'role', allow: 1n << 22n, deny: 0n }], // اتشال
    ]);
    const changes = diffPermissionOverwrites(current, previous);
    const byId = Object.fromEntries(changes.map((c) => [c.id, c]));
    assert.ok(byId.r1, 'r1 change');
    assert.ok(byId.r1.added.some((p) => p.bit === 'رؤية القناة'));
    assert.ok(byId.r2, 'r2 added overwrite');
    assert.ok(byId.r3, 'r3 removed overwrite');
    assert.ok(byId.r3.removed.some((p) => p.bit === 'دخول الصوت'));
});

test('diffPermissionOverwrites supports custom labelFor', () => {
    const current = new Map([['r1', { type: 'role', allow: 1n << 8n, deny: 0n }]]);
    const previous = new Map([['r1', { type: 'role', allow: 0n, deny: 0n }]]);
    const changes = diffPermissionOverwrites(current, previous, { labelFor: () => 'اسم الرتبة' });
    assert.equal(changes[0].label, 'اسم الرتبة');
});

test('diffPermissionOverwrites ignores an overwrite id', () => {
    const current = new Map([['r1', { type: 'role', allow: 1n << 8n, deny: 0n }]]);
    const previous = new Map([['r1', { type: 'role', allow: 0n, deny: 0n }]]);
    const changes = diffPermissionOverwrites(current, previous, { ignoreRoleId: 'r1' });
    assert.equal(changes.length, 0);
});

test('classifyDelayedTickets returns only tickets past the SLA', () => {
    const now = Date.parse('2026-10-01T12:00:00Z');
    const tickets = [
        { channel_id: 'c1', number: 1 },
        { channel_id: 'c2', number: 2 },
        { channel_id: 'c3', number: 3 },
    ];
    const lastActivity = new Map([
        ['c1', now - 20 * 3600_000], // متأخر 20 ساعة
        ['c2', now - 2 * 3600_000],  // جديد
        ['c3', now - 13 * 3600_000], // متأخر 13 ساعة (فوق 12)
    ]);
    const delayed = classifyDelayedTickets(tickets, lastActivity, now, 12);
    assert.equal(delayed.length, 2);
    assert.deepEqual(delayed.map((d) => d.number).sort(), [1, 3]);
});

test('classifyDelayedTickets skips tickets without activity data', () => {
    const now = Date.parse('2026-10-01T12:00:00Z');
    const tickets = [{ channel_id: 'c1', number: 1 }];
    const delayed = classifyDelayedTickets(tickets, new Map(), now, 12);
    assert.equal(delayed.length, 0);
});