// ════════════════════════════════════════════════
//  🏆  Leveling DB Layer — persistence for the
//     leveling system using better-sqlite3.
//     Pure DB functions, no Discord coupling.
// ════════════════════════════════════════════════

import {
    levelFromXp,
    applyXpGain,
} from './leveling.js';

const COOLDOWN_MS = (Number(process.env.LEVELING_COOLDOWN_SECONDS) > 0
    ? Number(process.env.LEVELING_COOLDOWN_SECONDS) * 1000
    : 15_000); // 🛡️ Anti-spam: المهلة بين الرسائل (قابلة للتعديل)

// ── Schema ──
export function initLevelingSchema(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS leveling_users (
            guild_id   TEXT NOT NULL,
            user_id    TEXT NOT NULL,
            xp         INTEGER NOT NULL DEFAULT 0,
            total_xp   INTEGER NOT NULL DEFAULT 0,
            level      INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (guild_id, user_id)
        );

        CREATE TABLE IF NOT EXISTS leveling_cooldowns (
            key        TEXT PRIMARY KEY,
            expires_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS leveling_auto_roles (
            guild_id TEXT NOT NULL,
            level    INTEGER NOT NULL,
            role_id  TEXT NOT NULL,
            PRIMARY KEY (guild_id, level)
        );

        CREATE TABLE IF NOT EXISTS leveling_xp_boosts (
            guild_id   TEXT NOT NULL,
            role_id    TEXT NOT NULL,
            multiplier REAL NOT NULL DEFAULT 1.0,
            PRIMARY KEY (guild_id, role_id)
        );
    `);
}

// ── User record ──
export function createUserRecord(db, guildId, userId) {
    db.prepare(`
        INSERT INTO leveling_users (guild_id, user_id, xp, total_xp, level)
        VALUES (?, ?, 0, 0, 0)
        ON CONFLICT(guild_id, user_id) DO NOTHING
    `).run(guildId, userId);
    return getUserRecord(db, guildId, userId);
}

export function getUserRecord(db, guildId, userId) {
    const row = db.prepare(`
        SELECT guild_id, user_id, xp, total_xp, level, updated_at
        FROM leveling_users
        WHERE guild_id = ? AND user_id = ?
    `).get(guildId, userId);
    if (row) return row;
    return { guild_id: guildId, user_id: userId, xp: 0, total_xp: 0, level: 0, updated_at: null };
}

// ── Cooldown helpers ──
function cooldownKey(guildId, userId, channelId) {
    return `${guildId}:${userId}:${channelId}`;
}

export function cooldownAllows(db, key, nowMs) {
    const row = db.prepare('SELECT expires_at FROM leveling_cooldowns WHERE key = ?').get(key);
    if (!row) return true;
    return nowMs >= row.expires_at;
}

export function markCooldown(db, key, nowMs) {
    db.prepare(`
        INSERT INTO leveling_cooldowns (key, expires_at) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET expires_at = excluded.expires_at
    `).run(key, nowMs + COOLDOWN_MS);
}

export function shouldAwardXpFromCooldown(db, key, nowMs) {
    if (!cooldownAllows(db, key, nowMs)) return false;
    markCooldown(db, key, nowMs);
    return true;
}

// ── Award XP from a message ──
export function addMessageXp(db, guildId, userId, gain, channelId = null, nowMs = Date.now()) {
    if (gain <= 0) return { gained: 0, total_xp: 0, leveled_up: false, new_level: 0 };

    let actualGain = gain;
    if (channelId) {
        const key = cooldownKey(guildId, userId, channelId);
        const globalKey = `${guildId}:${userId}:global`;
        // 🛡️ منع سبام النقاط (بند 86): مهلة عامة لكل عضو أولاً (يمنع القفز بين القنوات)،
        // ثم مهلة القناة — والـ cooldown بيتعملش مارك إلا لو النقاط اتاحت فعلًا
        if (!shouldAwardXpFromCooldown(db, globalKey, nowMs)) {
            actualGain = 0;
        } else if (!shouldAwardXpFromCooldown(db, key, nowMs)) {
            actualGain = 0;
        }
    }

    if (actualGain === 0) {
        const user = getUserRecord(db, guildId, userId);
        return { gained: 0, total_xp: user.total_xp, leveled_up: false, new_level: user.level };
    }

    // Atomic: ensure user row, then update
    createUserRecord(db, guildId, userId);

    const tx = db.transaction(() => {
        const user = getUserRecord(db, guildId, userId);
        const newXp = applyXpGain(user.xp, actualGain);
        const newTotal = user.total_xp + actualGain;
        const newLevel = levelFromXp(newTotal);
        db.prepare(`
            UPDATE leveling_users
            SET xp = ?, total_xp = ?, level = ?, updated_at = datetime('now')
            WHERE guild_id = ? AND user_id = ?
        `).run(newXp, newTotal, newLevel, guildId, userId);
        return { newXp, newTotal, newLevel, prevLevel: user.level };
    });
    const result = tx();

    return {
        gained: actualGain,
        total_xp: result.newTotal,
        leveled_up: result.newLevel > result.prevLevel,
        new_level: result.newLevel,
        prev_level: result.prevLevel,
    };
}

// ── Award XP from voice (no cooldown, uses minutes × xp_per_min) ──
export function addVoiceXp(db, guildId, userId, minutes, xpPerMinute = 5) {
    if (minutes <= 0) return { gained: 0, total_xp: 0, leveled_up: false, new_level: 0 };

    const gain = Math.floor(minutes * xpPerMinute);
    createUserRecord(db, guildId, userId);

    const tx = db.transaction(() => {
        const user = getUserRecord(db, guildId, userId);
        const newXp = applyXpGain(user.xp, gain);
        const newTotal = user.total_xp + gain;
        const newLevel = levelFromXp(newTotal);
        db.prepare(`
            UPDATE leveling_users
            SET xp = ?, total_xp = ?, level = ?, updated_at = datetime('now')
            WHERE guild_id = ? AND user_id = ?
        `).run(newXp, newTotal, newLevel, guildId, userId);
        return { newXp, newTotal, newLevel, prevLevel: user.level };
    });
    const result = tx();

    return {
        gained: gain,
        total_xp: result.newTotal,
        leveled_up: result.newLevel > result.prevLevel,
        new_level: result.newLevel,
        prev_level: result.prevLevel,
    };
}

// ── Leaderboard ──
export function getLeaderboard(db, guildId, limit = 10) {
    return db.prepare(`
        SELECT user_id, xp, total_xp, level, updated_at
        FROM leveling_users
        WHERE guild_id = ?
        ORDER BY total_xp DESC
        LIMIT ?
    `).all(guildId, limit);
}

export function countUsersInGuild(db, guildId) {
    return db.prepare('SELECT COUNT(*) AS c FROM leveling_users WHERE guild_id = ?').get(guildId).c;
}

// ── Auto-role thresholds ──
export function setAutoRoleThreshold(db, guildId, level, roleId) {
    db.prepare(`
        INSERT INTO leveling_auto_roles (guild_id, level, role_id) VALUES (?, ?, ?)
        ON CONFLICT(guild_id, level) DO UPDATE SET role_id = excluded.role_id
    `).run(guildId, level, roleId);
}

export function removeAutoRoleThreshold(db, guildId, level) {
    db.prepare('DELETE FROM leveling_auto_roles WHERE guild_id = ? AND level = ?').run(guildId, level);
}

export function listAutoRoleThresholds(db, guildId) {
    return db.prepare(`
        SELECT level, role_id FROM leveling_auto_roles
        WHERE guild_id = ? ORDER BY level ASC
    `).all(guildId);
}

// ── Roles crossed during a level-up ──
export function rolesToAddForLevelUp(db, guildId, prevLevel, newLevel) {
    if (newLevel <= prevLevel) return [];
    return db.prepare(`
        SELECT level, role_id FROM leveling_auto_roles
        WHERE guild_id = ? AND level > ? AND level <= ?
        ORDER BY level ASC
    `).all(guildId, prevLevel, newLevel);
}

// ── 🎖️ XP bonus by role (بند 87) ──
export function setXpBoost(db, guildId, roleId, multiplier) {
    const m = Number(multiplier);
    if (!Number.isFinite(m) || m < 1) throw new Error('multiplier لازم يكون رقم ≥ 1');
    db.prepare(`
        INSERT INTO leveling_xp_boosts (guild_id, role_id, multiplier) VALUES (?, ?, ?)
        ON CONFLICT(guild_id, role_id) DO UPDATE SET multiplier = excluded.multiplier
    `).run(String(guildId), String(roleId), m);
}

export function removeXpBoost(db, guildId, roleId) {
    db.prepare('DELETE FROM leveling_xp_boosts WHERE guild_id = ? AND role_id = ?')
        .run(String(guildId), String(roleId));
}

export function listXpBoosts(db, guildId) {
    return db.prepare(`
        SELECT role_id, multiplier FROM leveling_xp_boosts
        WHERE guild_id = ? ORDER BY multiplier DESC
    `).all(String(guildId));
}

export function hasAnyXpBoost(db, guildId) {
    return listXpBoosts(db, guildId).length > 0;
}

// أعلى مضاعف بين رتب العضو (1 = بدون بونص)
export function maxBoostForRoles(db, guildId, roleIds) {
    if (!roleIds || !roleIds.length) return 1;
    const placeholders = roleIds.map(() => '?').join(',');
    const row = db.prepare(`
        SELECT MAX(multiplier) AS m FROM leveling_xp_boosts
        WHERE guild_id = ? AND role_id IN (${placeholders})
    `).get(String(guildId), ...roleIds.map((r) => String(r)));
    const m = Number(row?.m ?? 0);
    return m >= 1 ? m : 1;
}
