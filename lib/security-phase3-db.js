// ════════════════════════════════════════════════
//  🛡️  Phase-3 Security DB Layer
//     - security_roles:               snapshot للرتب (استرجاع عند الحذف)
//     - security_channel_snapshots:   صلاحيات القنوات المحمية
//     - security_bot_whitelist:       بوتات مستثناة من الطرد
//     - security_panic:               حالة فتح القنوات قبل وضع الطوارئ
//     - security_channel_restore:     خريطة استعادة قنوات اللوجات المحذوفة
//     Pure DB functions — no Discord coupling.
// ════════════════════════════════════════════════

import { bitsToString } from './perm-utils.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS security_roles (
    guild_id    TEXT NOT NULL,
    role_id     TEXT NOT NULL,
    name        TEXT NOT NULL,
    permissions TEXT NOT NULL,
    color       INTEGER NOT NULL DEFAULT 0,
    hoist       INTEGER NOT NULL DEFAULT 0,
    mentionable INTEGER NOT NULL DEFAULT 0,
    position    INTEGER NOT NULL DEFAULT 0,
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (guild_id, role_id)
);

CREATE INDEX IF NOT EXISTS idx_security_roles_guild
    ON security_roles(guild_id, name);

CREATE TABLE IF NOT EXISTS security_channel_snapshots (
    guild_id   TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    name       TEXT NOT NULL,
    type       INTEGER NOT NULL DEFAULT 0,
    parent_id  TEXT,
    overwrites TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (guild_id, channel_id)
);

CREATE TABLE IF NOT EXISTS security_bot_whitelist (
    guild_id   TEXT NOT NULL,
    bot_id     TEXT NOT NULL,
    added_by   TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (guild_id, bot_id)
);

CREATE TABLE IF NOT EXISTS security_panic (
    guild_id   TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    had_overwrite INTEGER NOT NULL DEFAULT 0,
    prev_allow TEXT,
    prev_deny  TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (guild_id, channel_id)
);

CREATE TABLE IF NOT EXISTS security_channel_restore (
    guild_id TEXT NOT NULL,
    old_id   TEXT NOT NULL,
    new_id   TEXT NOT NULL,
    name     TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (guild_id, old_id)
);
`;

export function initPhase3Schema(db) {
    db.exec(SCHEMA);
}

// ── Roles snapshot ──

export function saveRoleSnapshot(db, guildId, role) {
    db.prepare(`
        INSERT INTO security_roles
            (guild_id, role_id, name, permissions, color, hoist, mentionable, position, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(guild_id, role_id) DO UPDATE SET
            name = excluded.name,
            permissions = excluded.permissions,
            color = excluded.color,
            hoist = excluded.hoist,
            mentionable = excluded.mentionable,
            position = excluded.position,
            updated_at = datetime('now')
    `).run(
        String(guildId),
        String(role.id),
        String(role.name),
        String(role.permissions.bitfield ?? role.permissions ?? 0),
        Number(role.color ?? 0),
        role.hoist ? 1 : 0,
        role.mentionable ? 1 : 0,
        Number(role.position ?? 0),
    );
}

export function getRoleSnapshot(db, guildId, roleId) {
    return db.prepare(
        'SELECT * FROM security_roles WHERE guild_id = ? AND role_id = ?'
    ).get(String(guildId), String(roleId)) ?? null;
}

export function deleteRoleSnapshot(db, guildId, roleId) {
    db.prepare('DELETE FROM security_roles WHERE guild_id = ? AND role_id = ?')
        .run(String(guildId), String(roleId));
}

// ── Channel snapshots (protected channels) ──

// استخرج bitfield كنص عشري بشكل آمن (كان بيطلع "[object Object]"
// مع discord.js v14 لأن o.allow كائن PermissionsBitField مش BigInt).
export function serializeOverwrites(channel) {
    return JSON.stringify(
        [...(channel?.permissionOverwrites?.cache?.values?.() ?? [])].map((o) => ({
            id: String(o.id),
            type: o.type ?? 0,
            allow: bitsToString(o.allow),
            deny: bitsToString(o.deny),
        })),
    );
}

export function saveChannelSnapshot(db, guildId, channel) {
    const overwrites = serializeOverwrites(channel);
    db.prepare(`
        INSERT INTO security_channel_snapshots
            (guild_id, channel_id, name, type, parent_id, overwrites, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(guild_id, channel_id) DO UPDATE SET
            name = excluded.name,
            type = excluded.type,
            parent_id = excluded.parent_id,
            overwrites = excluded.overwrites,
            updated_at = datetime('now')
    `).run(
        String(guildId),
        String(channel.id),
        String(channel.name),
        Number(channel.type),
        channel.parentId ?? null,
        overwrites,
    );
}

export function getChannelSnapshot(db, guildId, channelId) {
    return db.prepare(
        'SELECT * FROM security_channel_snapshots WHERE guild_id = ? AND channel_id = ?'
    ).get(String(guildId), String(channelId)) ?? null;
}

// ── Bot whitelist ──

export function isBotWhitelisted(db, guildId, botId) {
    return !!db.prepare(
        'SELECT 1 FROM security_bot_whitelist WHERE guild_id = ? AND bot_id = ? LIMIT 1'
    ).get(String(guildId), String(botId));
}

export function addBotWhitelist(db, guildId, botId, addedBy) {
    db.prepare(`
        INSERT OR REPLACE INTO security_bot_whitelist (guild_id, bot_id, added_by)
        VALUES (?, ?, ?)
    `).run(String(guildId), String(botId), addedBy ? String(addedBy) : null);
}

export function removeBotWhitelist(db, guildId, botId) {
    db.prepare('DELETE FROM security_bot_whitelist WHERE guild_id = ? AND bot_id = ?')
        .run(String(guildId), String(botId));
}

export function listBotWhitelist(db, guildId) {
    return db.prepare(
        'SELECT bot_id, added_by, created_at FROM security_bot_whitelist WHERE guild_id = ?'
    ).all(String(guildId));
}

// ── Panic state ──

export function savePanicOverwrite(db, guildId, channelId, hadOverwrite, prevAllow, prevDeny) {
    db.prepare(`
        INSERT OR REPLACE INTO security_panic
            (guild_id, channel_id, had_overwrite, prev_allow, prev_deny)
        VALUES (?, ?, ?, ?, ?)
    `).run(String(guildId), String(channelId), hadOverwrite ? 1 : 0, prevAllow ?? null, prevDeny ?? null);
}

export function listPanicOverwrites(db, guildId) {
    return db.prepare(
        'SELECT * FROM security_panic WHERE guild_id = ?'
    ).all(String(guildId));
}

export function clearPanicOverwrites(db, guildId) {
    db.prepare('DELETE FROM security_panic WHERE guild_id = ?').run(String(guildId));
}

// ── Log-channel restore map ──

export function getRestoredChannel(db, guildId, oldId) {
    return db.prepare(
        'SELECT * FROM security_channel_restore WHERE guild_id = ? AND old_id = ?'
    ).get(String(guildId), String(oldId)) ?? null;
}

export function recordRestoredChannel(db, guildId, oldId, newId, name) {
    db.prepare(`
        INSERT OR REPLACE INTO security_channel_restore (guild_id, old_id, new_id, name)
        VALUES (?, ?, ?, ?)
    `).run(String(guildId), String(oldId), String(newId), String(name));
}

// ── Purge: حذف السجلات الأقدم من 90 يوم ──

export function purgeOldSecurityData(db, days = 90) {
    const cutoff = `datetime('now', '-${Number(days)} days')`;
    const results = {};
    const tables = ['security_events', 'security_backups', 'lockdown_snapshots', 'lockdown_overwrites'];
    for (const table of tables) {
        // نتأكد إن العمود created_at موجود عشان نعرف نمسح بيه
        const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
        if (!cols.includes('created_at')) continue;
        results[table] = db.prepare(
            `DELETE FROM ${table} WHERE datetime(created_at) < ${cutoff}`
        ).run().changes;
    }
    // security_panic مالهوش created_at حقيقي للتنظيف — نتجاهله
    return results;
}