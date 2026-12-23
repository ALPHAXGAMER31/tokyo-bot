// ═══════════════════════════════════════════════════════════════
//  🧠  lib/ai-memory.js — ذاكرة محادثات المساعد الذكي
//
//   بتحفظ آخر الرسائل بين كل عضو والبوت (لكل سيرفر) عشان
//   البوت يفتكر سياق المحادثة ويجاوب على الأسئلة المتابعة.
//
//   التخزين: SQLite (ai_memory.db في مجلد البيانات).
//   الدوال بتاخد db كمعامل (سهلة الاختبار بـ :memory:).
// ═══════════════════════════════════════════════════════════════

import { openDb } from './db-common.js';
import { dataFile } from './data-dir.js';

export const AI_MEMORY_DEFAULT_LIMIT = 6;               // آخر 6 رسائل (3 تبادلات)
export const AI_MEMORY_MAX_AGE_MS = 2 * 60 * 60 * 1000; // السياق ينتهي بعد ساعتين سكون
export const AI_MEMORY_KEEP = 12;                       // أقصى عدد رسائل محفوظة لكل عضو

export function initAiMemorySchema(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS ai_memory (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            guild_id   TEXT NOT NULL,
            user_id    TEXT NOT NULL,
            role       TEXT NOT NULL,
            content    TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ai_memory_user ON ai_memory (guild_id, user_id, id);
    `);
}

// ── مقبض مفرد (lazy) بيستخدمه الـcog و index.js ──
let _db = null;
export function getAiMemoryDb() {
    if (_db) return _db;
    _db = openDb(dataFile('ai_memory.db'));
    initAiMemorySchema(_db);
    return _db;
}

// آخر رسائل العضو (بالترتيب القديم → الجديد) اللي لسه في نافذة السياق
export function getHistory(db, guildId, userId, {
    limit = AI_MEMORY_DEFAULT_LIMIT,
    nowMs = Date.now(),
    maxAgeMs = AI_MEMORY_MAX_AGE_MS,
} = {}) {
    if (!db || !guildId || !userId) return [];
    const rows = db.prepare(`
        SELECT role, content, created_at FROM ai_memory
        WHERE guild_id = ? AND user_id = ?
        ORDER BY id DESC LIMIT ?
    `).all(guildId, userId, Math.max(1, Math.trunc(limit)));
    return rows
        .filter((r) => nowMs - r.created_at <= maxAgeMs)
        .reverse()
        .map((r) => ({ role: r.role, content: r.content }));
}

// إضافة رسالة + تقليم القديم (أحدث AI_MEMORY_KEEP بس)
export function appendMessage(db, { guildId, userId, role, content, nowMs = Date.now(), keep = AI_MEMORY_KEEP } = {}) {
    if (!db || !guildId || !userId) return false;
    if (role !== 'user' && role !== 'assistant') return false;
    const text = String(content ?? '').trim();
    if (!text) return false;

    db.prepare(`
        INSERT INTO ai_memory (guild_id, user_id, role, content, created_at)
        VALUES (?, ?, ?, ?, ?)
    `).run(guildId, userId, role, text.slice(0, 4000), nowMs);

    db.prepare(`
        DELETE FROM ai_memory
        WHERE guild_id = ? AND user_id = ? AND id NOT IN (
            SELECT id FROM ai_memory WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT ?
        )
    `).run(guildId, userId, guildId, userId, Math.max(1, Math.trunc(keep)));
    return true;
}

export function clearHistory(db, guildId, userId) {
    if (!db || !guildId || !userId) return 0;
    return db.prepare('DELETE FROM ai_memory WHERE guild_id = ? AND user_id = ?').run(guildId, userId).changes;
}

// محادثة كاملة بذاكرة: يجيب السياق → يسأل → يحفظ السؤال والرد
// `ask(question, username, { history })` هي دالة askAI (محقونة للاختبار)
export async function converseWithMemory(db, {
    guildId,
    userId,
    question,
    username = 'عضو',
    ask,
    nowMs = Date.now(),
} = {}) {
    if (typeof ask !== 'function') return null;
    const history = getHistory(db, guildId, userId, { nowMs });
    const answer = await ask(question, username, { history });
    if (answer) {
        appendMessage(db, { guildId, userId, role: 'user', content: question, nowMs });
        appendMessage(db, { guildId, userId, role: 'assistant', content: answer, nowMs });
    }
    return answer;
}
