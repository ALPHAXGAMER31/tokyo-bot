// ═══════════════════════════════════════════════════════════════
//  💡 Suggestions DB Layer — persistence + pure helpers
//     - suggestions_config: per-guild config
//     - suggestions: each proposal (numbered #101, #102, …)
//     - suggestion_votes: per-user vote (one row per user/suggestion)
//     Pure DB functions, no Discord coupling.
// ═══════════════════════════════════════════════════════════════

const SCHEMA = `
CREATE TABLE IF NOT EXISTS suggestions_config (
    guild_id           TEXT PRIMARY KEY,
    channel_id         TEXT,
    archive_channel_id TEXT,
    staff_role_id      TEXT,
    allow_self_vote    INTEGER NOT NULL DEFAULT 0,
    updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS suggestions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id        TEXT NOT NULL,
    number          INTEGER NOT NULL,
    author_id       TEXT NOT NULL,
    content         TEXT NOT NULL,
    message_id      TEXT,
    status          TEXT NOT NULL DEFAULT 'open',
    status_reason   TEXT,
    status_by       TEXT,
    status_at       TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(guild_id, number)
);

CREATE INDEX IF NOT EXISTS idx_suggestions_guild
    ON suggestions(guild_id, number DESC);

CREATE TABLE IF NOT EXISTS suggestion_votes (
    guild_id           TEXT NOT NULL,
    suggestion_number  INTEGER NOT NULL,
    user_id            TEXT NOT NULL,
    vote               TEXT NOT NULL,
    voted_at           TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (guild_id, suggestion_number, user_id)
);

CREATE INDEX IF NOT EXISTS idx_suggestion_votes_lookup
    ON suggestion_votes(guild_id, suggestion_number);

CREATE TABLE IF NOT EXISTS suggestion_actions (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id          TEXT NOT NULL,
    suggestion_number INTEGER NOT NULL,
    action_num        INTEGER NOT NULL,
    action            TEXT NOT NULL,
    actor_id          TEXT NOT NULL,
    reason            TEXT,
    created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_suggestion_actions_lookup
    ON suggestion_actions(guild_id, suggestion_number, action_num);
`;

export function initSuggestionsSchema(db) {
    db.exec(SCHEMA);
}

// ── helpers ──

function boolToInt(v) {
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v;
}

// ── Config CRUD ──

export function getSuggestionsConfig(db, guildId) {
    const row = db.prepare(
        'SELECT * FROM suggestions_config WHERE guild_id = ?'
    ).get(String(guildId));
    return row ?? null;
}

export function setSuggestionsConfig(db, guildId, partial) {
    const current = getSuggestionsConfig(db, guildId) ?? {};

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
        channel_id:         pick('channel_id', null),
        archive_channel_id: pick('archive_channel_id', null),
        staff_role_id:      pick('staff_role_id', null),
        allow_self_vote:    pick('allow_self_vote', 0, boolToInt),
    };

    db.prepare(`
        INSERT INTO suggestions_config
            (guild_id, channel_id, archive_channel_id, staff_role_id, allow_self_vote, updated_at)
        VALUES (?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(guild_id) DO UPDATE SET
            channel_id         = excluded.channel_id,
            archive_channel_id = excluded.archive_channel_id,
            staff_role_id      = excluded.staff_role_id,
            allow_self_vote    = excluded.allow_self_vote,
            updated_at         = datetime('now')
    `).run(
        String(guildId),
        merged.channel_id,
        merged.archive_channel_id,
        merged.staff_role_id,
        merged.allow_self_vote,
    );
    return getSuggestionsConfig(db, guildId);
}

// ── Sequential numbering (per guild) ──
//
// Suggestions are addressed publicly by a short readable number
// that restarts at 1 per guild. The next number is derived from
// the highest existing number + 1 (defaulting to 0 so the first
// call returns 1).

const SUGGESTION_START = 1;
const SUGGESTION_BASE  = 0;

export function nextSuggestionNumber(db, guildId) {
    const row = db.prepare(`
        SELECT COALESCE(MAX(number), ?) AS max_number
        FROM suggestions
        WHERE guild_id = ?
    `).get(SUGGESTION_BASE, String(guildId));
    return (row?.max_number ?? SUGGESTION_BASE) + 1;
}

// ── Suggestion CRUD ──

export function createSuggestion(db, data) {
    const {
        guild_id, number, author_id, content,
        message_id = null,
    } = data;

    const info = db.prepare(`
        INSERT INTO suggestions
            (guild_id, number, author_id, content, message_id, status)
        VALUES (?, ?, ?, ?, ?, 'open')
    `).run(
        String(guild_id),
        Number(number),
        String(author_id),
        String(content),
        message_id ? String(message_id) : null,
    );

    return getSuggestionById(db, info.lastInsertRowid);
}

function getSuggestionById(db, id) {
    return db.prepare(
        'SELECT * FROM suggestions WHERE id = ?'
    ).get(id) ?? null;
}

export function getSuggestion(db, guildId, number) {
    return db.prepare(`
        SELECT * FROM suggestions
        WHERE guild_id = ? AND number = ?
    `).get(String(guildId), Number(number)) ?? null;
}

export function listSuggestions(db, guildId, opts = {}) {
    if (opts.status) {
        return db.prepare(`
            SELECT * FROM suggestions
            WHERE guild_id = ? AND status = ?
            ORDER BY number DESC
        `).all(String(guildId), String(opts.status));
    }
    return db.prepare(`
        SELECT * FROM suggestions
        WHERE guild_id = ?
        ORDER BY number DESC
    `).all(String(guildId));
}

export function setSuggestionMessageId(db, guildId, number, messageId) {
    db.prepare(`
        UPDATE suggestions
        SET message_id = ?
        WHERE guild_id = ? AND number = ?
    `).run(String(messageId), String(guildId), Number(number));
}

// ── Voting ──
//
// One row per (guild, suggestion, user). Pressing a different vote
// button replaces the existing row, not inserts a new one. Passing
// a falsy vote removes the row (toggle off).

export function recordVote(db, data) {
    const { guild_id, suggestion_number, user_id, vote } = data;
    const guild = String(guild_id);
    const num   = Number(suggestion_number);
    const user  = String(user_id);

    if (!vote) {
        db.prepare(`
            DELETE FROM suggestion_votes
            WHERE guild_id = ? AND suggestion_number = ? AND user_id = ?
        `).run(guild, num, user);
        return;
    }

    db.prepare(`
        INSERT INTO suggestion_votes (guild_id, suggestion_number, user_id, vote)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(guild_id, suggestion_number, user_id) DO UPDATE SET
            vote     = excluded.vote,
            voted_at = datetime('now')
    `).run(guild, num, user, String(vote));
}

export function getUserVote(db, guildId, number, userId) {
    const row = db.prepare(`
        SELECT vote FROM suggestion_votes
        WHERE guild_id = ? AND suggestion_number = ? AND user_id = ?
    `).get(String(guildId), Number(number), String(userId));
    return row?.vote ?? null;
}

export function getVoteCounts(db, guildId, number) {
    const rows = db.prepare(`
        SELECT vote, COUNT(*) AS c
        FROM suggestion_votes
        WHERE guild_id = ? AND suggestion_number = ?
        GROUP BY vote
    `).all(String(guildId), Number(number));

    const counts = { up: 0, down: 0, neutral: 0 };
    for (const r of rows) {
        if (r.vote in counts) counts[r.vote] = r.c;
    }
    return counts;
}

// ── Status transitions ──
//
// accept → 'accepted', reject → 'rejected', consider → 'consider'
// Stored verbatim. Embed coloring is derived in the cog from the
// stored status string.

const VALID_STATUSES = new Set(['accepted', 'rejected', 'consider', 'inprogress']);

export function setSuggestionStatus(db, guildId, number, status, reason = null, byUserId = null) {
    if (!VALID_STATUSES.has(status)) {
        throw new Error(`Invalid status: ${status}`);
    }
    db.prepare(`
        UPDATE suggestions
        SET status        = ?,
            status_reason = ?,
            status_by     = ?,
            status_at     = datetime('now')
        WHERE guild_id = ? AND number = ?
    `).run(status, reason, byUserId, String(guildId), Number(number));
    return getSuggestion(db, guildId, number);
}

// ── Audit-log helper ──
//
// Returns the next available audit-log row number for a suggestion.
// Kept here so tests can pin the contract; not used by the cog yet.

export function getNextActionNumber(db, guildId, number) {
    const row = db.prepare(`
        SELECT COALESCE(MAX(action_num), 0) AS max_num
        FROM suggestion_actions
        WHERE guild_id = ? AND suggestion_number = ?
    `).get(String(guildId), Number(number));
    return (row?.max_num ?? 0) + 1;
}

export function recordSuggestionAction(db, data) {
    const { guild_id, suggestion_number, action, actor_id, reason = null } = data;
    const action_num = getNextActionNumber(db, guild_id, suggestion_number);
    db.prepare(`
        INSERT INTO suggestion_actions
            (guild_id, suggestion_number, action_num, action, actor_id, reason)
        VALUES (?, ?, ?, ?, ?, ?)
    `).run(
        String(guild_id),
        Number(suggestion_number),
        action_num,
        String(action),
        String(actor_id),
        reason,
    );
    return action_num;
}
