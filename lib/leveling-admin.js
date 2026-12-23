// ════════════════════════════════════════════════
//  🛠️  Leveling Admin Operations
//     Pure functions used by Admin-only slash
//     commands: /set-level, /add-xp, /remove-xp
// ════════════════════════════════════════════════

import {
    levelFromXp,
    xpForLevel,
    applyXpGain,
} from './leveling.js';
import {
    createUserRecord,
    getUserRecord,
} from './leveling-db.js';

const MAX_LEVEL = 100;
const MAX_GAIN = 1_000_000;        // per single call, normal users
const NO_CAP_GAIN = Number.MAX_SAFE_INTEGER; // owners: no cap

// ── Clamp/normalize a gain value (positive, finite, capped) ──
// options.noCap: if true, allow arbitrarily large gains (for owner users)
export function normalizeXpGain(value, options = {}) {
    if (!Number.isFinite(value)) return 0;
    const n = Math.floor(value);
    if (n <= 0) return 0;
    const cap = options.noCap ? NO_CAP_GAIN : MAX_GAIN;
    return Math.min(n, cap);
}

// ── Debug stats for /level-debug ──
// Returns aggregate info to help diagnose empty leaderboard issues
export function getDebugStats(db, guildId) {
    const userCount = db.prepare(
        'SELECT COUNT(*) as n FROM leveling_users WHERE guild_id = ?'
    ).get(guildId).n;

    const totalXpInGuild = db.prepare(
        'SELECT COALESCE(SUM(total_xp), 0) as s FROM leveling_users WHERE guild_id = ?'
    ).get(guildId).s;

    const recentUsers = db.prepare(`
        SELECT user_id, total_xp, level, updated_at
        FROM leveling_users
        WHERE guild_id = ?
        ORDER BY total_xp DESC
        LIMIT 5
    `).all(guildId);

    return {
        userCount,
        totalXpInGuild,
        recentUsers,
    };
}
export function setUserLevel(db, guildId, userId, targetLevel) {
    if (!Number.isInteger(targetLevel)) return { ok: false, error: 'invalid_level' };
    if (targetLevel < 1 || targetLevel > MAX_LEVEL) return { ok: false, error: 'level_out_of_range' };

    createUserRecord(db, guildId, userId);

    // Set xp = target level minimum, so levelFromXp returns exactly targetLevel
    // We use xpForLevel(level) which gives the start of that level
    const newXp = xpForLevel(targetLevel);
    const newLevel = levelFromXp(newXp);
    if (newLevel !== targetLevel) return { ok: false, error: 'level_roundtrip_mismatch' };

    db.prepare(`
        UPDATE leveling_users
        SET xp = ?, total_xp = ?, level = ?, updated_at = datetime('now')
        WHERE guild_id = ? AND user_id = ?
    `).run(newXp, newXp, newLevel, guildId, userId);

    return { ok: true, record: getUserRecord(db, guildId, userId) };
}

// ── Add XP to a user (positive). Updates level automatically. ──
// options.noCap: skip per-call cap (used for owner users)
export function addUserXp(db, guildId, userId, amount, options = {}) {
    const gain = normalizeXpGain(amount, options);
    if (gain === 0) return { ok: true, gained: 0, record: getUserRecord(db, guildId, userId) };

    createUserRecord(db, guildId, userId);

    const tx = db.transaction(() => {
        const user = getUserRecord(db, guildId, userId);
        const newTotal = user.total_xp + gain;
        const newLevel = levelFromXp(newTotal);
        db.prepare(`
            UPDATE leveling_users
            SET xp = ?, total_xp = ?, level = ?, updated_at = datetime('now')
            WHERE guild_id = ? AND user_id = ?
        `).run(newTotal, newTotal, newLevel, guildId, userId);
        return { newTotal, newLevel, prevLevel: user.level };
    });
    const result = tx();

    return {
        ok: true,
        gained: gain,
        leveled_up: result.newLevel > result.prevLevel,
        new_level: result.newLevel,
        prev_level: result.prevLevel,
        record: getUserRecord(db, guildId, userId),
    };
}

// ── Remove XP from a user. Clamped to 0. Updates level automatically. ──
export function removeUserXp(db, guildId, userId, amount) {
    const loss = normalizeXpGain(amount);
    createUserRecord(db, guildId, userId);

    const tx = db.transaction(() => {
        const user = getUserRecord(db, guildId, userId);
        const newTotal = Math.max(0, user.total_xp - loss);
        const newLevel = levelFromXp(newTotal);
        db.prepare(`
            UPDATE leveling_users
            SET xp = ?, total_xp = ?, level = ?, updated_at = datetime('now')
            WHERE guild_id = ? AND user_id = ?
        `).run(newTotal, newTotal, newLevel, guildId, userId);
        return { newTotal, newLevel, prevLevel: user.level };
    });
    const result = tx();

    return {
        ok: true,
        removed: loss,
        leveled_down: result.newLevel < result.prevLevel,
        new_level: result.newLevel,
        prev_level: result.prevLevel,
        record: getUserRecord(db, guildId, userId),
    };
}
