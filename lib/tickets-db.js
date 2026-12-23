// ═══════════════════════════════════════════════════════════════
//  🎫  Tickets DB Layer — persistence + pure helpers
//
//   - tickets_config: per-guild panel/log/category/staff_role
//   - tickets: each ticket (numbered #1, #2, … per guild)
//   - ticket_messages: every message in the ticket for transcripts
//   - ticket_participants: members added to a ticket beyond opener
//
//     Pure DB functions, no Discord coupling.
// ═══════════════════════════════════════════════════════════════

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tickets_config (
    guild_id           TEXT PRIMARY KEY,
    panel_channel_id   TEXT,
    log_channel_id     TEXT,
    category_id        TEXT,
    staff_role_id      TEXT,
    max_active_per_user INTEGER NOT NULL DEFAULT 1,
    updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tickets (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id        TEXT NOT NULL,
    number          INTEGER NOT NULL,
    channel_id      TEXT NOT NULL UNIQUE,
    user_id         TEXT NOT NULL,
    subject         TEXT,
    category        TEXT NOT NULL DEFAULT 'general',
    status          TEXT NOT NULL DEFAULT 'open',
    claimed_by      TEXT,
    close_reason    TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    closed_at       TEXT,
    UNIQUE(guild_id, number)
);

CREATE INDEX IF NOT EXISTS idx_tickets_guild_status
    ON tickets(guild_id, status);

CREATE INDEX IF NOT EXISTS idx_tickets_user
    ON tickets(guild_id, user_id, status);

CREATE TABLE IF NOT EXISTS ticket_messages (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id        TEXT NOT NULL,
    author            TEXT NOT NULL,
    author_display    TEXT,
    content           TEXT NOT NULL,
    attachment_url    TEXT,
    created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ticket_messages_channel
    ON ticket_messages(channel_id, id);

CREATE TABLE IF NOT EXISTS ticket_participants (
    channel_id  TEXT NOT NULL,
    user_id     TEXT NOT NULL,
    role        TEXT NOT NULL DEFAULT 'added',
    added_at    TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (channel_id, user_id)
);
`;

export function initTicketsSchema(db) {
    db.exec(SCHEMA);
}

// ── helpers ──

// ── Config CRUD ──

export function getTicketsConfig(db, guildId) {
    return db.prepare(
        'SELECT * FROM tickets_config WHERE guild_id = ?'
    ).get(String(guildId)) ?? null;
}

export function setTicketsConfig(db, guildId, partial) {
    const current = getTicketsConfig(db, guildId) ?? {};

    function pick(key, defaultVal) {
        let v;
        if (partial && Object.prototype.hasOwnProperty.call(partial, key)) {
            v = partial[key];
            if (v === undefined) v = defaultVal;
        } else {
            v = current[key];
            if (v === undefined) v = defaultVal;
        }
        return v;
    }

    const merged = {
        panel_channel_id:   pick('panel_channel_id', null),
        log_channel_id:     pick('log_channel_id', null),
        category_id:        pick('category_id', null),
        staff_role_id:      pick('staff_role_id', null),
        max_active_per_user: pick('max_active_per_user', 1),
    };

    db.prepare(`
        INSERT INTO tickets_config
            (guild_id, panel_channel_id, log_channel_id, category_id, staff_role_id, max_active_per_user, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(guild_id) DO UPDATE SET
            panel_channel_id   = excluded.panel_channel_id,
            log_channel_id     = excluded.log_channel_id,
            category_id        = excluded.category_id,
            staff_role_id      = excluded.staff_role_id,
            max_active_per_user = excluded.max_active_per_user,
            updated_at         = datetime('now')
    `).run(
        String(guildId),
        merged.panel_channel_id,
        merged.log_channel_id,
        merged.category_id,
        merged.staff_role_id,
        merged.max_active_per_user,
    );
    return getTicketsConfig(db, guildId);
}

// ── Sequential numbering ──

const TICKET_BASE = 0;

export function nextTicketNumber(db, guildId) {
    const row = db.prepare(`
        SELECT COALESCE(MAX(number), ?) AS max_number
        FROM tickets
        WHERE guild_id = ?
    `).get(TICKET_BASE, String(guildId));
    return (row?.max_number ?? TICKET_BASE) + 1;
}

// ── Atomic reservation (TOCTOU-safe) ──
//
// Reading MAX(number)+1 and then creating the Discord channel are separate
// steps, so two concurrent opens could pick the same number and only fail
// at INSERT time. reserveTicketNumber() performs the read + insert in one
// IMMEDIATE transaction, using a `pending:` placeholder for channel_id;
// the real channel is bound later by finalizeTicketChannel().

const PENDING_CHANNEL_PREFIX = 'pending:';

export function reserveTicketNumber(db, { guild_id, user_id, subject = null, category = 'general' }) {
    const gid = String(guild_id);
    const reserve = db.transaction(() => {
        const row = db.prepare(`
            SELECT COALESCE(MAX(number), ?) AS max_number
            FROM tickets
            WHERE guild_id = ?
        `).get(TICKET_BASE, gid);
        const number = (row?.max_number ?? TICKET_BASE) + 1;
        const channel_id = `${PENDING_CHANNEL_PREFIX}${gid}:${number}`;
        db.prepare(`
            INSERT INTO tickets
                (guild_id, number, channel_id, user_id, subject, category, status)
            VALUES (?, ?, ?, ?, ?, ?, 'open')
        `).run(gid, number, channel_id, String(user_id), subject, String(category));
        return { number, channel_id };
    });
    return reserve.immediate();
}

export function finalizeTicketChannel(db, guildId, number, channelId) {
    const gid = String(guildId);
    const num = Number(number);
    const row = getTicketByNumber(db, gid, num);
    if (!row) return null;
    db.prepare(`
        UPDATE tickets SET channel_id = ?
        WHERE guild_id = ? AND number = ?
    `).run(String(channelId), gid, num);
    // Opener is an automatic participant.
    addTicketParticipant(db, channelId, row.user_id, 'opener');
    return getTicketByChannel(db, channelId);
}

export function releaseTicketNumber(db, guildId, number) {
    db.prepare(`
        DELETE FROM tickets
        WHERE guild_id = ? AND number = ? AND channel_id LIKE ?
    `).run(String(guildId), Number(number), `${PENDING_CHANNEL_PREFIX}%`);
}

// ── Ticket CRUD ──

export function openTicket(db, data) {
    const {
        guild_id, number, channel_id, user_id,
        subject = null, category = 'general',
    } = data;

    db.prepare(`
        INSERT INTO tickets
            (guild_id, number, channel_id, user_id, subject, category, status)
        VALUES (?, ?, ?, ?, ?, ?, 'open')
    `).run(
        String(guild_id),
        Number(number),
        String(channel_id),
        String(user_id),
        subject,
        String(category),
    );
    // Opener is an automatic participant.
    addTicketParticipant(db, channel_id, user_id, 'opener');
    return getTicketByChannel(db, channel_id);
}

export function getTicketByChannel(db, channelId) {
    return db.prepare(
        'SELECT * FROM tickets WHERE channel_id = ?'
    ).get(String(channelId)) ?? null;
}

export function getTicketByNumber(db, guildId, number) {
    return db.prepare(`
        SELECT * FROM tickets
        WHERE guild_id = ? AND number = ?
    `).get(String(guildId), Number(number)) ?? null;
}

export function listTicketsForUser(db, guildId, userId) {
    return db.prepare(`
        SELECT * FROM tickets
        WHERE guild_id = ? AND user_id = ?
        ORDER BY number DESC
    `).all(String(guildId), String(userId));
}

export function listOpenTicketsForUser(db, guildId, userId) {
    return db.prepare(`
        SELECT * FROM tickets
        WHERE guild_id = ? AND user_id = ? AND status = 'open'
        ORDER BY number DESC
    `).all(String(guildId), String(userId));
}

// قائمة قنوات التذاكر المفتوحة (للكاش في الذاكرة) — مستثنياً الحجوزات المعلقة
export function listOpenTicketChannels(db) {
    return db.prepare(`
        SELECT channel_id FROM tickets
        WHERE status = 'open' AND channel_id NOT LIKE ?
    `).all(`${PENDING_CHANNEL_PREFIX}%`).map((row) => row.channel_id);
}

export function closeTicket(db, guildId, number, reason = null) {
    db.prepare(`
        UPDATE tickets
        SET status = 'closed',
            close_reason = ?,
            closed_at = datetime('now')
        WHERE guild_id = ? AND number = ?
    `).run(reason, String(guildId), Number(number));
    return getTicketByNumber(db, guildId, number);
}

export function setTicketClaimed(db, guildId, number, staffId) {
    db.prepare(`
        UPDATE tickets
        SET claimed_by = ?
        WHERE guild_id = ? AND number = ?
    `).run(staffId, String(guildId), Number(number));
    return getTicketByNumber(db, guildId, number);
}

// نقل الاستلام لمشرف تاني (بدون لمس الـ roles أو الرسائل)
export function transferTicketClaim(db, guildId, number, newStaffId) {
    db.prepare(`
        UPDATE tickets
        SET claimed_by = ?
        WHERE guild_id = ? AND number = ?
    `).run(String(newStaffId), String(guildId), Number(number));
    return getTicketByNumber(db, guildId, number);
}

// إعادة فتح تذكرة اتقفلت (خلال نافذة الـ 5 دقايق) ومسح بيانات الإغلاق
export function reopenTicket(db, guildId, number) {
    db.prepare(`
        UPDATE tickets
        SET status = 'open',
            close_reason = NULL,
            closed_at = NULL,
            claimed_by = NULL
        WHERE guild_id = ? AND number = ?
    `).run(String(guildId), Number(number));
    return getTicketByNumber(db, guildId, number);
}

// ── Messages (transcript) ──

export function nextTicketMessageNumber(db, channelId) {
    const row = db.prepare(`
        SELECT COALESCE(MAX(id), 0) AS max_id
        FROM ticket_messages
        WHERE channel_id = ?
    `).get(String(channelId));
    return (row?.max_id ?? 0) + 1;
}

export function recordTicketMessage(db, data) {
    const {
        channel_id, author, content,
        author_display = null,
        attachment_url = null,
    } = data;
    db.prepare(`
        INSERT INTO ticket_messages
            (channel_id, author, author_display, content, attachment_url)
        VALUES (?, ?, ?, ?, ?)
    `).run(
        String(channel_id),
        String(author),
        author_display,
        String(content),
        attachment_url,
    );
}

export function listTicketMessages(db, channelId) {
    return db.prepare(`
        SELECT * FROM ticket_messages
        WHERE channel_id = ?
        ORDER BY id ASC
    `).all(String(channelId));
}

// ── Participants ──

export function addTicketParticipant(db, channelId, userId, role = 'added') {
    db.prepare(`
        INSERT INTO ticket_participants (channel_id, user_id, role)
        VALUES (?, ?, ?)
        ON CONFLICT(channel_id, user_id) DO UPDATE SET
            role = excluded.role
    `).run(String(channelId), String(userId), String(role));
}

export function removeTicketParticipant(db, channelId, userId) {
    db.prepare(`
        DELETE FROM ticket_participants
        WHERE channel_id = ? AND user_id = ?
    `).run(String(channelId), String(userId));
}

export function listTicketParticipants(db, channelId) {
    return db.prepare(`
        SELECT * FROM ticket_participants
        WHERE channel_id = ?
        ORDER BY added_at ASC
    `).all(String(channelId));
}

export function isTicketParticipant(db, channelId, userId) {
    return !!db.prepare(`
        SELECT 1 FROM ticket_participants
        WHERE channel_id = ? AND user_id = ?
        LIMIT 1
    `).get(String(channelId), String(userId));
}
