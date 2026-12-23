// ═══════════════════════════════════════════════════════════════
//  ⚠️  lib/warnings-db.js — سجل التحذيرات + التنظيف التلقائي (بند 89)
//
//   - warnings_log: كل تحذير بيتسجل بوقته (عشان التنظيف بعد 30 يوم)
//   - purgeOldWarnings: بيمسح التحذيرات الأقدم من N يوم وبيعيد حساب العدادات
//      نقي بالكامل (قابل للاختبار) — من غير أي اعتماد على discord.js
// ═══════════════════════════════════════════════════════════════

export function initWarningsLogSchema(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS warnings_log (
            id        INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id   TEXT NOT NULL,
            guild_id  TEXT NOT NULL,
            reason    TEXT,
            warned_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_warnings_log_warned_at
            ON warnings_log(warned_at);
        CREATE INDEX IF NOT EXISTS idx_warnings_log_user
            ON warnings_log(user_id, guild_id);
    `);
}

// تسجيل تحذير جديد في السجل الدائم
export function logWarning(db, userId, guildId, reason = null) {
    db.prepare('INSERT INTO warnings_log (user_id, guild_id, reason) VALUES (?, ?, ?)')
        .run(String(userId), String(guildId), reason ?? null);
    return db.prepare('SELECT last_insert_rowid() AS id').get().id;
}

// ── بند 89: مسح التحذيرات القديمة (افتراضي 30 يوم) + إعادة حساب العدادات ──
// بترجع { expired: عدد السجلات الممسوحة, removed: عدد العدادات اللي اتتصفرت }
export function purgeOldWarnings(db, days = 30) {
    const d = Math.max(1, Math.floor(Number(days) || 30));
    const expired = db.prepare(
        "DELETE FROM warnings_log WHERE warned_at < datetime('now', ?)"
    ).run(`-${d} days`).changes;

    // إعادة حساب warn_count من السجل المتبقي (التحذيرات القديمة مابتتحسبش في الـ 3/3)
    db.prepare(`
        UPDATE warnings
        SET warn_count = (
            SELECT COUNT(*) FROM warnings_log wl
            WHERE wl.user_id = warnings.user_id AND wl.guild_id = warnings.guild_id
        )
    `).run();

    const removed = db.prepare('DELETE FROM warnings WHERE warn_count <= 0').run().changes;
    return { expired, removed };
}