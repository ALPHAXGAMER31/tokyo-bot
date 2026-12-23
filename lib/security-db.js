// ════════════════════════════════════════════════
//  🛡️  Security DB Layer — persistence
//     - security_config: إعدادات الحماية
//     - security_events: سجل العمليات الحساسة
//     - security_backups: النسخ الاحتياطية لهيكل السيرفر
//     Pure DB functions, no Discord coupling.
// ════════════════════════════════════════════════

const SCHEMA = `
CREATE TABLE IF NOT EXISTS security_config (
    guild_id          TEXT PRIMARY KEY,
    enabled           INTEGER NOT NULL DEFAULT 0,
    rate_limit        INTEGER NOT NULL DEFAULT 3,
    time_window       INTEGER NOT NULL DEFAULT 10000,
    action            TEXT NOT NULL DEFAULT 'strip_roles',
    log_channel_id    TEXT,
    lockdown          INTEGER NOT NULL DEFAULT 0,
    lockdown_reason   TEXT,
    lockdown_by       TEXT,
    lockdown_at       TEXT,
    updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS security_events (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id    TEXT NOT NULL,
    actor_id    TEXT NOT NULL,
    action_type TEXT NOT NULL,
    target_id   TEXT,
    triggered   INTEGER NOT NULL DEFAULT 0,
    details     TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_security_events_guild
    ON security_events(guild_id, created_at DESC);

CREATE TABLE IF NOT EXISTS security_backups (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id    TEXT NOT NULL,
    name        TEXT NOT NULL,
    data        TEXT NOT NULL,
    created_by  TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_security_backups_guild
    ON security_backups(guild_id, created_at DESC);

CREATE TABLE IF NOT EXISTS lockdown_snapshots (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id    TEXT NOT NULL,
    data        TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_lockdown_snapshots_guild
    ON lockdown_snapshots(guild_id, created_at DESC);

CREATE TABLE IF NOT EXISTS lockdown_overwrites (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id    TEXT NOT NULL,
    channel_id  TEXT NOT NULL,
    role_id     TEXT NOT NULL,
    mode        TEXT NOT NULL DEFAULT 'replace',
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_lockdown_overwrites_guild
    ON lockdown_overwrites(guild_id, created_at DESC);

CREATE TABLE IF NOT EXISTS lockdown_excluded (
    guild_id    TEXT NOT NULL,
    channel_id  TEXT NOT NULL,
    reason      TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (guild_id, channel_id)
);

CREATE TABLE IF NOT EXISTS lockdown_meta (
    guild_id    TEXT PRIMARY KEY,
    role_id     TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

export function initSecuritySchema(db) {
    db.exec(SCHEMA);
}

// ── Helpers ──

function boolToInt(v) {
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v;
}

// ── Config CRUD ──

export function getSecurityConfig(db, guildId) {
    return db.prepare(
        'SELECT * FROM security_config WHERE guild_id = ?'
    ).get(guildId) ?? null;
}

export function setSecurityConfig(db, guildId, partial) {
    const current = getSecurityConfig(db, guildId) ?? {};

    function pick(key, defaultVal, transform) {
        let v;
        if (partial && Object.prototype.hasOwnProperty.call(partial, key)) {
            v = partial[key];
            if (v === undefined) v = defaultVal;
        } else {
            v = current[key];
            if (v === undefined) v = defaultVal;
        }
        return transform ? transform(v) : v;
    }

    const merged = {
        enabled:        pick('enabled', 0, boolToInt),
        rate_limit:     pick('rate_limit', 3),
        time_window:    pick('time_window', 10000),
        action:         pick('action', 'strip_roles'),
        log_channel_id: pick('log_channel_id', null),
        lockdown:       pick('lockdown', 0, boolToInt),
        lockdown_reason: pick('lockdown_reason', null),
        lockdown_by:    pick('lockdown_by', null),
        lockdown_at:    pick('lockdown_at', null),
    };

    db.prepare(`
        INSERT INTO security_config
            (guild_id, enabled, rate_limit, time_window, action,
             log_channel_id, lockdown, lockdown_reason, lockdown_by, lockdown_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(guild_id) DO UPDATE SET
            enabled          = excluded.enabled,
            rate_limit       = excluded.rate_limit,
            time_window      = excluded.time_window,
            action           = excluded.action,
            log_channel_id   = excluded.log_channel_id,
            lockdown         = excluded.lockdown,
            lockdown_reason  = excluded.lockdown_reason,
            lockdown_by      = excluded.lockdown_by,
            lockdown_at      = excluded.lockdown_at,
            updated_at       = datetime('now')
    `).run(
        String(guildId),
        merged.enabled,
        merged.rate_limit,
        merged.time_window,
        merged.action,
        merged.log_channel_id,
        merged.lockdown,
        merged.lockdown_reason,
        merged.lockdown_by,
        merged.lockdown_at,
    );
    return getSecurityConfig(db, guildId);
}

// ── Security events log ──

export function recordSecurityEvent(db, event) {
    const {
        guild_id, actor_id, action_type,
        target_id = null, triggered = false, details = null,
    } = event;
    db.prepare(`
        INSERT INTO security_events
            (guild_id, actor_id, action_type, target_id, triggered, details)
        VALUES (?, ?, ?, ?, ?, ?)
    `).run(
        String(guild_id),
        String(actor_id),
        String(action_type),
        target_id === null ? null : String(target_id),
        triggered ? 1 : 0,
        details,
    );
}

export function listSecurityEvents(db, guildId, limit = 20) {
    return db.prepare(`
        SELECT * FROM security_events
        WHERE guild_id = ?
        ORDER BY datetime(created_at) DESC, id DESC
        LIMIT ?
    `).all(String(guildId), limit);
}

export function getRecentSecurityEvents(db, guildId, limit = 20, options = {}) {
    if (options.triggeredOnly) {
        return db.prepare(`
            SELECT * FROM security_events
            WHERE guild_id = ? AND triggered = 1
            ORDER BY datetime(created_at) DESC, id DESC
            LIMIT ?
        `).all(String(guildId), limit);
    }
    return listSecurityEvents(db, guildId, limit);
}

export function countSecurityEvents(db, guildId) {
    return db.prepare(
        'SELECT COUNT(*) as c FROM security_events WHERE guild_id = ?'
    ).get(String(guildId)).c;
}

// ── Lockdown state ──

export function isLockdownEnabled(db, guildId) {
    const row = db.prepare(
        'SELECT lockdown FROM security_config WHERE guild_id = ?'
    ).get(String(guildId));
    return row ? row.lockdown === 1 : false;
}

export function setLockdown(db, guildId, reason, byUserId) {
    setSecurityConfig(db, guildId, {
        lockdown: true,
        lockdown_reason: reason ?? null,
        lockdown_by: byUserId ?? null,
        lockdown_at: new Date().toISOString(),
    });
}

export function clearLockdown(db, guildId) {
    setSecurityConfig(db, guildId, {
        lockdown: false,
        lockdown_reason: null,
        lockdown_by: null,
        lockdown_at: null,
    });
}

// ── Backups ──

export function saveBackup(db, backup) {
    const { guild_id, name, data, created_by = null } = backup;
    const json = typeof data === 'string' ? data : JSON.stringify(data);
    const result = db.prepare(`
        INSERT INTO security_backups (guild_id, name, data, created_by)
        VALUES (?, ?, ?, ?)
    `).run(String(guild_id), String(name), json, created_by);
    return Number(result.lastInsertRowid);
}

export function getBackup(db, id) {
    return db.prepare(
        'SELECT * FROM security_backups WHERE id = ?'
    ).get(Number(id)) ?? null;
}

export function listBackups(db, guildId, limit = 20) {
    return db.prepare(`
        SELECT * FROM security_backups
        WHERE guild_id = ?
        ORDER BY datetime(created_at) DESC, id DESC
        LIMIT ?
    `).all(String(guildId), limit);
}

export function deleteBackup(db, id) {
    db.prepare('DELETE FROM security_backups WHERE id = ?').run(Number(id));
}

export function countBackupsForGuild(db, guildId) {
    return db.prepare(
        'SELECT COUNT(*) as c FROM security_backups WHERE guild_id = ?'
    ).get(String(guildId)).c;
}

// ── Lockdown snapshots ──

export function saveLockdownSnapshot(db, guildId, snapshotData) {
    const json = typeof snapshotData === 'string' ? snapshotData : JSON.stringify(snapshotData);
    const result = db.prepare(`
        INSERT INTO lockdown_snapshots (guild_id, data)
        VALUES (?, ?)
    `).run(String(guildId), json);
    return Number(result.lastInsertRowid);
}

export function getLatestLockdownSnapshot(db, guildId) {
    return db.prepare(`
        SELECT * FROM lockdown_snapshots
        WHERE guild_id = ?
        ORDER BY datetime(created_at) DESC, id DESC
        LIMIT 1
    `).get(String(guildId)) ?? null;
}

export function clearLockdownSnapshots(db, guildId) {
    db.prepare('DELETE FROM lockdown_snapshots WHERE guild_id = ?')
        .run(String(guildId));
}

// ── Lockdown overwrite tracking (so disable can surgically undo only
//    what we added) ──

export function recordLockdownOverwrite(db, guildId, channelId, roleId, mode = 'replace') {
    db.prepare(`
        INSERT INTO lockdown_overwrites (guild_id, channel_id, role_id, mode)
        VALUES (?, ?, ?, ?)
    `).run(String(guildId), String(channelId), String(roleId), mode);
}

export function getLockdownOverwrites(db, guildId) {
    return db.prepare(`
        SELECT * FROM lockdown_overwrites WHERE guild_id = ?
        ORDER BY id ASC
    `).all(String(guildId));
}

export function clearLockdownOverwrites(db, guildId) {
    db.prepare('DELETE FROM lockdown_overwrites WHERE guild_id = ?')
        .run(String(guildId));
}

// ── Lockdown excluded channels ──
//
// Channels that were private before lockdown and therefore must not
// be touched by the bot at all. Stored at the moment of enable so
// disable can verify them and so the bot never accidentally edits
// an admin-configured private channel.

export function recordLockdownExcluded(db, guildId, channelId, reason) {
    db.prepare(`
        INSERT OR REPLACE INTO lockdown_excluded (guild_id, channel_id, reason)
        VALUES (?, ?, ?)
    `).run(String(guildId), String(channelId), reason);
}

export function listLockdownExcluded(db, guildId) {
    return db.prepare(`
        SELECT * FROM lockdown_excluded WHERE guild_id = ?
        ORDER BY channel_id ASC
    `).all(String(guildId));
}

export function isLockdownExcluded(db, guildId, channelId) {
    return !!db.prepare(`
        SELECT 1 FROM lockdown_excluded
        WHERE guild_id = ? AND channel_id = ?
        LIMIT 1
    `).get(String(guildId), String(channelId));
}

export function clearLockdownExcluded(db, guildId) {
    db.prepare('DELETE FROM lockdown_excluded WHERE guild_id = ?')
        .run(String(guildId));
}
