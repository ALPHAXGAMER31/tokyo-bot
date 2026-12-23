import test from 'node:test';
import assert from 'node:assert/strict';
import {
    canUserOpenTicket,
    canClaimTicket,
    isTicketStaff,
    buildPanelEmbed,
    buildPanelSelectMenu,
    buildTicketControlRow,
    formatTranscriptAsText,
    formatTranscriptAsHtml,
    escapeHtml,
    renderPanelOptions,
} from '../lib/tickets.js';

// ── canUserOpenTicket ──

test('canUserOpenTicket: under limit allows opening', () => {
    assert.equal(canUserOpenTicket(0, 1), true);
    assert.equal(canUserOpenTicket(0, 5), true);
});

test('canUserOpenTicket: at limit blocks opening', () => {
    assert.equal(canUserOpenTicket(1, 1), false);
    assert.equal(canUserOpenTicket(5, 5), false);
});

test('canUserOpenTicket: above limit blocks', () => {
    assert.equal(canUserOpenTicket(3, 1), false);
});

// ── canClaimTicket ──

test('canClaimTicket: open + unclaimed → claimable', () => {
    const t = { status: 'open', claimed_by: null };
    assert.equal(canClaimTicket(t, 'staff1'), true);
});

test('canClaimTicket: open + claimed by same staff → still ok (idempotent)', () => {
    const t = { status: 'open', claimed_by: 'staff1' };
    assert.equal(canClaimTicket(t, 'staff1'), true);
});

test('canClaimTicket: open + claimed by other staff → not claimable', () => {
    const t = { status: 'open', claimed_by: 'staff2' };
    assert.equal(canClaimTicket(t, 'staff1'), false);
});

test('canClaimTicket: closed → not claimable', () => {
    const t = { status: 'closed', claimed_by: null };
    assert.equal(canClaimTicket(t, 'staff1'), false);
});

// ── isTicketStaff ──

test('isTicketStaff: admin always counts', () => {
    assert.equal(isTicketStaff({ isAdmin: true, hasStaffRole: false }, 'staff1'), true);
});

test('isTicketStaff: with staff role counts', () => {
    assert.equal(isTicketStaff({ isAdmin: false, hasStaffRole: true }, 'staff1'), true);
});

test('isTicketStaff: nobody → false', () => {
    assert.equal(isTicketStaff({ isAdmin: false, hasStaffRole: false }, 'staff1'), false);
});

test('isTicketStaff: guild owner always counts', () => {
    assert.equal(isTicketStaff({ isAdmin: false, hasStaffRole: false, isOwner: true }, 'staff1'), true);
});

// ── buildPanelEmbed ──

test('buildPanelEmbed includes title, description, footer', () => {
    const embed = buildPanelEmbed({
        guildName: '𝐓𝐨𝐤𝐲𝐨',
        categories: ['support', 'billing', 'report'],
    });
    assert.match(embed.data.title, /نظام التذاكر/);
    assert.ok(embed.data.description);
    assert.ok(embed.data.footer);
});

test('buildPanelEmbed lists all categories', () => {
    const embed = buildPanelEmbed({
        guildName: '𝐓𝐨𝐤𝐲𝐨',
        categories: ['support', 'billing'],
    });
    assert.match(embed.data.description, /support/);
    assert.match(embed.data.description, /billing/);
});

// ── buildPanelSelectMenu ──

test('buildPanelSelectMenu returns one option per category', () => {
    const menu = buildPanelSelectMenu(['support', 'billing']);
    const opts = menu.options ?? menu.data?.options ?? [];
    assert.equal(opts.length, 2);
    assert.equal(opts[0].data?.value ?? opts[0].value, 'support');
    assert.equal(opts[1].data?.value ?? opts[1].value, 'billing');
});

test('buildPanelSelectMenu caps options at 25', () => {
    const many = Array.from({ length: 30 }, (_, i) => `cat${i}`);
    const menu = buildPanelSelectMenu(many);
    const opts = menu.options ?? menu.data?.options ?? [];
    assert.equal(opts.length, 25);
});

// ── renderPanelOptions ──
//
// renderPanelOptions maps a friendly list into the {label, value, description}
// shape the select menu needs. Also validates input.

test('renderPanelOptions handles default categories', () => {
    const opts = renderPanelOptions();
    assert.ok(opts.length >= 3);
    assert.ok(opts.every(o => o.label && o.value));
});

test('renderPanelOptions keeps custom categories', () => {
    const opts = renderPanelOptions(['custom1', 'custom2']);
    assert.deepEqual(opts.map(o => o.value), ['custom1', 'custom2']);
});

// ── buildTicketControlRow ──

test('buildTicketControlRow returns 2 rows: controls + transfer', () => {
    const rows = buildTicketControlRow();
    assert.equal(rows.length, 2);
    assert.equal(rows[0].components.length, 4);
    assert.equal(rows[1].components.length, 1);
    const ids0 = rows[0].components.map(c => c.data.custom_id);
    const ids1 = rows[1].components.map(c => c.data.custom_id);
    assert.ok(ids0.some(id => id.includes('close')));
    assert.ok(ids0.some(id => id.includes('claim')));
    assert.ok(ids0.some(id => id.includes('transcript')));
    assert.ok(ids1.some(id => id.includes('transfer')));
});

test('buildTicketControlRow: claimed button shows neutral label', () => {
    const rows = buildTicketControlRow({ claimed_by: 'staff1' });
    const claim = rows[0].components.find(c => c.data.custom_id.includes('claim'));
    assert.equal(claim.data.label, '✅ تم الاستلام');
    assert.equal(claim.data.disabled, true);
    assert.ok(!/بانتظار/.test(claim.data.label), 'label must stay neutral');
});

// ── Transcript formatting ──

test('escapeHtml escapes <, >, &, ", and single quote', () => {
    assert.equal(escapeHtml('<b>hi</b>'), '&lt;b&gt;hi&lt;/b&gt;');
    assert.equal(escapeHtml('a & b'), 'a &amp; b');
    assert.equal(escapeHtml('"x"'), '&quot;x&quot;');
    assert.equal(escapeHtml("it's"), 'it&#39;s');
    assert.equal(escapeHtml('a > b'), 'a &gt; b');
});

test('formatTranscriptAsText returns plain text with headers', () => {
    const ticket = {
        number: 1,
        user_id: 'u1',
        subject: 'Help with dark mode',
        category: 'support',
    };
    const messages = [
        { author: 'u1', content: 'hello', created_at: '2026-01-01 12:00:00' },
        { author: 'staff1', content: 'how can I help?', created_at: '2026-01-01 12:01:00' },
    ];
    const out = formatTranscriptAsText(ticket, messages);
    assert.match(out, /Ticket #1/);
    assert.match(out, /Help with dark mode/);
    assert.match(out, /u1/);
    assert.match(out, /hello/);
    assert.match(out, /how can I help/);
});

test('formatTranscriptAsHtml returns valid HTML with escaped content', () => {
    const ticket = { number: 1, user_id: 'u1', subject: '<script>', category: 'support' };
    const messages = [
        { author: 'u1', content: '<b>bold</b>', created_at: '2026-01-01 12:00:00' },
    ];
    const out = formatTranscriptAsHtml(ticket, messages);
    assert.match(out, /<!DOCTYPE html>/);
    assert.match(out, /&lt;script&gt;/);
    assert.match(out, /&lt;b&gt;bold&lt;\/b&gt;/);
    assert.ok(out.includes('</html>'));
});

test('formatTranscriptAsText handles empty messages', () => {
    const out = formatTranscriptAsText({ number: 5, subject: 'x', user_id: 'u' }, []);
    assert.match(out, /Ticket #5/);
});

test('formatTranscriptAsHtml handles empty messages', () => {
    const out = formatTranscriptAsHtml({ number: 5, subject: 'x', user_id: 'u' }, []);
    assert.match(out, /<!DOCTYPE html>/);
    assert.match(out, /No messages/);
});
