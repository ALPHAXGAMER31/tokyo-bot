// ════════════════════════════════════════════════
//  🔒  Verification DB Layer — persistence
//     - verification_config: إعدادات السيرفر
//     - verification_attempts: سجل محاولات التحقق
//     Pure DB functions, no Discord coupling.
// ════════════════════════════════════════════════

const SCHEMA = `
CREATE TABLE IF NOT EXISTS verification_config (
    guild_id         TEXT PRIMARY KEY,
    enabled          INTEGER NOT NULL DEFAULT 0,
    role_id          TEXT,
    age_limit_days   INTEGER NOT NULL DEFAULT 0,
    captcha_enabled  INTEGER NOT NULL DEFAULT 0,
    log_channel_id   TEXT,
    welcome_message  TEXT,
    updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS verification_attempts (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id          TEXT NOT NULL,
    user_id           TEXT NOT NULL,
    success           INTEGER NOT NULL,
    reason            TEXT,
    captcha_question  TEXT,
    account_age_days  INTEGER,
    created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_verification_attempts_guild
    ON verification_attempts(guild_id, created_at DESC);
`;

export function initVerificationSchema(db) {
    db.exec(SCHEMA);
}

// ── Config CRUD ──

export function getVerificationConfig(db, guildId) {
    const row = db.prepare(
        'SELECT * FROM verification_config WHERE guild_id = ?'
    ).get(guildId);
    return row ?? null;
}

export function setVerificationConfig(db, guildId, partial) {
    const current = getVerificationConfig(db, guildId) ?? {};

    function pick(key, defaultVal) {
        let v;
        if (partial && Object.prototype.hasOwnProperty.call(partial, key)) {
            v = partial[key];
            if (v === undefined) v = defaultVal;
        } else {
            v = current[key];
            if (v === undefined) v = defaultVal;
        }
        // SQLite only accepts numbers, strings, bigints, buffers, null.
        // Convert booleans to 0/1 to match column types.
        if (typeof v === 'boolean') return v ? 1 : 0;
        return v;
    }

    const merged = {
        enabled:         pick('enabled', 0),
        role_id:         pick('role_id', null),
        age_limit_days:  pick('age_limit_days', 0),
        captcha_enabled: pick('captcha_enabled', 0),
        log_channel_id:  pick('log_channel_id', null),
        welcome_message: pick('welcome_message', null),
    };

    db.prepare(`
        INSERT INTO verification_config
            (guild_id, enabled, role_id, age_limit_days, captcha_enabled, log_channel_id, welcome_message, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(guild_id) DO UPDATE SET
            enabled         = excluded.enabled,
            role_id         = excluded.role_id,
            age_limit_days  = excluded.age_limit_days,
            captcha_enabled = excluded.captcha_enabled,
            log_channel_id  = excluded.log_channel_id,
            welcome_message = excluded.welcome_message,
            updated_at      = datetime('now')
    `).run(
        String(guildId),
        merged.enabled,
        merged.role_id,
        merged.age_limit_days,
        merged.captcha_enabled,
        merged.log_channel_id,
        merged.welcome_message,
    );
    return getVerificationConfig(db, guildId);
}

export function deleteVerificationConfig(db, guildId) {
    db.prepare('DELETE FROM verification_config WHERE guild_id = ?').run(guildId);
}

// ── Verification Attempts Log ──

export function logVerificationAttempt(db, attempt) {
    const {
        guild_id, user_id, success, reason = null,
        captcha_question = null, account_age_days = null,
    } = attempt;
    db.prepare(`
        INSERT INTO verification_attempts
            (guild_id, user_id, success, reason, captcha_question, account_age_days)
        VALUES (?, ?, ?, ?, ?, ?)
    `).run(guild_id, user_id, success ? 1 : 0, reason, captcha_question, account_age_days);
}

export function countVerificationAttempts(db, guildId) {
    return db.prepare(
        'SELECT COUNT(*) as c FROM verification_attempts WHERE guild_id = ?'
    ).get(guildId).c;
}

export function getRecentVerificationAttempts(db, guildId, limit = 20) {
    return db.prepare(`
        SELECT * FROM verification_attempts
        WHERE guild_id = ?
        ORDER BY datetime(created_at) DESC, id DESC
        LIMIT ?
    `).all(guildId, limit);
}
