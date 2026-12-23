// ═══════════════════════════════════════════════════════════════
//  🧠 AI memory tests — lib/ai-memory.js
// ═══════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
    initAiMemorySchema,
    getHistory,
    appendMessage,
    clearHistory,
    converseWithMemory,
    AI_MEMORY_MAX_AGE_MS,
    AI_MEMORY_DEFAULT_LIMIT,
} from '../lib/ai-memory.js';
import { HUB_ACTIONS, buildPanelMessage } from '../lib/hub.js';

function freshDb() {
    const db = new Database(':memory:');
    initAiMemorySchema(db);
    return db;
}

const idsOf = (payload) => payload.components
    .flatMap(row => row.toJSON().components.map(b => b.custom_id));

test('initAiMemorySchema creates the ai_memory table', () => {
    const db = freshDb();
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(t => t.name);
    assert.ok(tables.includes('ai_memory'));
    db.close();
});

test('getHistory returns empty for unknown user', () => {
    const db = freshDb();
    assert.deepEqual(getHistory(db, 'g1', 'u1'), []);
    db.close();
});

test('appendMessage + getHistory keep chronological order and scope per guild/user', () => {
    const db = freshDb();
    const t0 = 1_700_000_000_000;
    appendMessage(db, { guildId: 'g1', userId: 'u1', role: 'user', content: 'مرحبا', nowMs: t0 });
    appendMessage(db, { guildId: 'g1', userId: 'u1', role: 'assistant', content: 'أهلاً بيك', nowMs: t0 + 1000 });
    appendMessage(db, { guildId: 'g1', userId: 'u2', role: 'user', content: 'سؤال تاني', nowMs: t0 + 2000 });
    appendMessage(db, { guildId: 'g2', userId: 'u1', role: 'user', content: 'سيرفر تاني', nowMs: t0 + 3000 });

    const h = getHistory(db, 'g1', 'u1', { nowMs: t0 + 5000 });
    assert.deepEqual(h, [
        { role: 'user', content: 'مرحبا' },
        { role: 'assistant', content: 'أهلاً بيك' },
    ]);
    assert.equal(getHistory(db, 'g1', 'u2', { nowMs: t0 + 5000 }).length, 1);
    db.close();
});

test('getHistory respects limit and max age window', () => {
    const db = freshDb();
    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 10; i++) {
        appendMessage(db, { guildId: 'g1', userId: 'u1', role: i % 2 ? 'assistant' : 'user', content: 'm' + i, nowMs: t0 + i });
    }
    const limited = getHistory(db, 'g1', 'u1', { nowMs: t0 + 100, limit: AI_MEMORY_DEFAULT_LIMIT });
    assert.equal(limited.length, AI_MEMORY_DEFAULT_LIMIT);
    assert.equal(limited[limited.length - 1].content, 'm9');
    assert.equal(limited[0].content, 'm4');

    // بعد انتهاء نافذة السياق → فاضي
    const stale = getHistory(db, 'g1', 'u1', { nowMs: t0 + AI_MEMORY_MAX_AGE_MS + 10_000 });
    assert.deepEqual(stale, []);
    db.close();
});

test('appendMessage prunes old rows (keeps newest only) and rejects invalid input', () => {
    const db = freshDb();
    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 30; i++) {
        appendMessage(db, { guildId: 'g1', userId: 'u1', role: 'user', content: 'x' + i, nowMs: t0 + i, keep: 5 });
    }
    assert.equal(getHistory(db, 'g1', 'u1', { limit: 100, nowMs: t0 + 50 }).length, 5);

    assert.equal(appendMessage(db, { guildId: 'g1', userId: 'u1', role: 'system', content: 'no' }), false);
    assert.equal(appendMessage(db, { guildId: 'g1', userId: 'u1', role: 'user', content: '   ' }), false);
    assert.equal(appendMessage(db, { guildId: '', userId: 'u1', role: 'user', content: 'x' }), false);
    db.close();
});

test('clearHistory removes only that user conversation', () => {
    const db = freshDb();
    const t0 = 1_700_000_000_000;
    appendMessage(db, { guildId: 'g1', userId: 'u1', role: 'user', content: 'a', nowMs: t0 });
    appendMessage(db, { guildId: 'g1', userId: 'u2', role: 'user', content: 'b', nowMs: t0 });

    assert.equal(clearHistory(db, 'g1', 'u1'), 1);
    assert.deepEqual(getHistory(db, 'g1', 'u1', { nowMs: t0 + 1 }), []);
    assert.equal(getHistory(db, 'g1', 'u2', { nowMs: t0 + 1 }).length, 1);
    db.close();
});

test('converseWithMemory sends history to ask() and stores both turns', async () => {
    const db = freshDb();
    const t0 = 1_700_000_000_000;
    const seen = [];
    const ask = async (question, username, opts) => {
        seen.push({ question, username, history: opts.history });
        return 'رد على: ' + question;
    };

    const a1 = await converseWithMemory(db, {
        guildId: 'g1', userId: 'u1', question: 'اسمي أحمد', username: 'ahmed', ask, nowMs: t0,
    });
    assert.equal(a1, 'رد على: اسمي أحمد');
    assert.deepEqual(seen[0].history, []);

    const a2 = await converseWithMemory(db, {
        guildId: 'g1', userId: 'u1', question: 'اسمي إيه؟', username: 'ahmed', ask, nowMs: t0 + 1000,
    });
    assert.equal(a2, 'رد على: اسمي إيه؟');
    assert.deepEqual(seen[1].history, [
        { role: 'user', content: 'اسمي أحمد' },
        { role: 'assistant', content: 'رد على: اسمي أحمد' },
    ]);
    db.close();
});

test('converseWithMemory stores nothing when ask() returns null', async () => {
    const db = freshDb();
    const answer = await converseWithMemory(db, {
        guildId: 'g1', userId: 'u1', question: 'سؤال', username: 'u', ask: async () => null,
    });
    assert.equal(answer, null);
    assert.deepEqual(getHistory(db, 'g1', 'u1'), []);
    db.close();
});

test('hub exposes the AI reset button next to the ask button', () => {
    assert.ok(HUB_ACTIONS['ai-reset']);
    assert.equal(HUB_ACTIONS['ai-reset'].kind, 'cmd');
    assert.equal(HUB_ACTIONS['ai-reset'].target, 'ai-reset');
    const payload = buildPanelMessage('public_home', { mediaEnabled: false });
    const ids = idsOf(payload);
    assert.ok(ids.includes('at:public:ai'));
    assert.ok(ids.includes('at:public:ai-reset'));
});
