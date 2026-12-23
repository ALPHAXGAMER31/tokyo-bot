// ════════════════════════════════════════════════
//  👑  Owner Log — persistence for owner actions
//     table: owner_actions
//     Pure DB functions, no Discord coupling.
// ════════════════════════════════════════════════

const SCHEMA = `
CREATE TABLE IF NOT EXISTS owner_actions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id    TEXT NOT NULL,
    action      TEXT NOT NULL,
    guild_id    TEXT,
    details     TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_owner_actions_owner
    ON owner_actions(owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_owner_actions_action
    ON owner_actions(action, created_at DESC);
`;

export function initOwnerLogSchema(db) {
    db.exec(SCHEMA);
}

// ── Logging ──

export function logOwnerAction(db, action) {
    const {
        owner_id, action: actionName,
        guild_id = null, details = null,
    } = action;
    db.prepare(`
        INSERT INTO owner_actions (owner_id, action, guild_id, details)
        VALUES (?, ?, ?, ?)
    `).run(
        String(owner_id),
        String(actionName),
        guild_id === null ? null : String(guild_id),
        details,
    );
}

// ── Listing ──

export function listOwnerActions(db, limit = 20) {
    return db.prepare(`
        SELECT * FROM owner_actions
        ORDER BY datetime(created_at) DESC, id DESC
        LIMIT ?
    `).all(limit);
}

export function countOwnerActions(db, filters = {}) {
    const conditions = [];
    const params = [];
    if (filters.owner_id) {
        conditions.push('owner_id = ?');
        params.push(String(filters.owner_id));
    }
    if (filters.action) {
        conditions.push('action = ?');
        params.push(String(filters.action));
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    return db.prepare(`SELECT COUNT(*) as c FROM owner_actions ${where}`).get(...params).c;
}

export function getRecentOwnerActionsForUser(db, ownerId, limit = 20) {
    return db.prepare(`
        SELECT * FROM owner_actions
        WHERE owner_id = ?
        ORDER BY datetime(created_at) DESC, id DESC
        LIMIT ?
    `).all(String(ownerId), limit);
}
