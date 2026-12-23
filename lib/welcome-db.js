// ════════════════════════════════════════════════
//  👋  Welcome DB Layer — persistence
//     welcome_config: إعدادات الترحيب والمغادرة
//     Pure DB functions, no Discord coupling.
// ════════════════════════════════════════════════

const SCHEMA = `
CREATE TABLE IF NOT EXISTS welcome_config (
    guild_id            TEXT PRIMARY KEY,
    enabled             INTEGER NOT NULL DEFAULT 0,
    welcome_channel_id  TEXT,
    welcome_message     TEXT,
    auto_role_ids       TEXT,
    image_enabled       INTEGER NOT NULL DEFAULT 0,
    image_url           TEXT,
    leave_channel_id    TEXT,
    leave_message       TEXT,
    updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

export function initWelcomeSchema(db) {
    db.exec(SCHEMA);
}

// ── In-memory batch cache to reduce SQLite reads ──
// ⚠️ المفتاح هو guild_id فقط — لو تعددت مقابض الـDB في نفس العملية
// (اختبارات / نسخ مساحة عمل / جداول مؤقتة) فالكاش ليه تفسير واحد فقط.
// عشان كده أي عملية كتابة بتفضّي الكاش كله — التكلفة بالسو (قراءة
// الإعدادات نادرة) وضمان عدم تغيّر View من مقبض DB قديم.
const welcomeConfigCache = new Map();
export function invalidateWelcomeConfigCache(guildId) {
    if (guildId !== undefined && guildId !== null) {
        welcomeConfigCache.delete(String(guildId));
    }
    welcomeConfigCache.clear();
}

// ── Helpers ──

function boolToInt(v) {
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v;
}

function arrayToJson(arr) {
    if (arr === null || arr === undefined) return null;
    if (Array.isArray(arr)) return JSON.stringify(arr);
    return arr;
}

// ── Config CRUD ──

export function getWelcomeConfig(db, guildId) {
    const key = String(guildId);
    const cached = welcomeConfigCache.get(key);
    if (cached) return cached;
    const row = db.prepare(
        'SELECT * FROM welcome_config WHERE guild_id = ?'
    ).get(guildId);
    if (row) welcomeConfigCache.set(key, row);
    return row ?? null;
}

export function setWelcomeConfig(db, guildId, partial) {
    const current = getWelcomeConfig(db, guildId) ?? {};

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
        enabled:            pick('enabled', 0, boolToInt),
        welcome_channel_id: pick('welcome_channel_id', null),
        welcome_message:    pick('welcome_message', null),
        auto_role_ids:      pick('auto_role_ids', null, arrayToJson),
        image_enabled:      pick('image_enabled', 0, boolToInt),
        image_url:          pick('image_url', null),
        leave_channel_id:   pick('leave_channel_id', null),
        leave_message:      pick('leave_message', null),
    };

    db.prepare(`
        INSERT INTO welcome_config
            (guild_id, enabled, welcome_channel_id, welcome_message,
             auto_role_ids, image_enabled, image_url,
             leave_channel_id, leave_message, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(guild_id) DO UPDATE SET
            enabled            = excluded.enabled,
            welcome_channel_id = excluded.welcome_channel_id,
            welcome_message    = excluded.welcome_message,
            auto_role_ids      = excluded.auto_role_ids,
            image_enabled      = excluded.image_enabled,
            image_url          = excluded.image_url,
            leave_channel_id   = excluded.leave_channel_id,
            leave_message      = excluded.leave_message,
            updated_at         = datetime('now')
    `).run(
        String(guildId),
        merged.enabled,
        merged.welcome_channel_id,
        merged.welcome_message,
        merged.auto_role_ids,
        merged.image_enabled,
        merged.image_url,
        merged.leave_channel_id,
        merged.leave_message,
    );
    welcomeConfigCache.clear();
    return getWelcomeConfig(db, guildId);
}

export function deleteWelcomeConfig(db, guildId) {
    db.prepare('DELETE FROM welcome_config WHERE guild_id = ?').run(guildId);
    welcomeConfigCache.clear();
}

export function listWelcomeConfigs(db, options = {}) {
    if (options.enabledOnly) {
        return db.prepare(
            'SELECT * FROM welcome_config WHERE enabled = 1'
        ).all();
    }
    return db.prepare('SELECT * FROM welcome_config').all();
}
