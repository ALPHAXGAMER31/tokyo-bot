// ═══════════════════════════════════════════════════════════════
//  🌐  Dashboard DB bridge
//
//   Thin wrapper that grabs the bot's shared `db` instance (the
//   same one all the other cogs use) and re-exports the existing
//   get*/set* helpers with the right binding, so the dashboard
//   router can call them without juggling the db handle.
//
//   The actual SQL is owned by the feature DB modules
//   (lib/welcome-db.js, lib/tickets-db.js, ...). This file is just
//   a facade so the server layer doesn't need to know the db
//   layout.
// ═══════════════════════════════════════════════════════════════

import { openDb } from './db-common.js';
import { DATA_DIR } from './data-dir.js';
import path from 'node:path';
import fs from 'node:fs';

import { initWelcomeSchema } from './welcome-db.js';
import { initTicketsSchema } from './tickets-db.js';
import { initSecuritySchema } from './security-db.js';
import { initSuggestionsSchema } from './suggestions-db.js';

import {
    getWelcomeConfig as _getWelcome,
    setWelcomeConfig as _setWelcome,
} from './welcome-db.js';
import {
    getTicketsConfig as _getTickets,
    setTicketsConfig as _setTickets,
} from './tickets-db.js';
import {
    getSecurityConfig as _getSecurity,
    setSecurityConfig as _setSecurity,
} from './security-db.js';
import {
    getSuggestionsConfig as _getSuggestions,
    setSuggestionsConfig as _setSuggestions,
} from './suggestions-db.js';

const _dbs = new Map();

function dataDir() {
    return DATA_DIR;
}

// Not every feature DB is named `<name>.db`: tickets and suggestions are
// stored in `.sqlite` files (see cogs/tickets.js and cogs/suggestions.js).
// Resolve the file the bot actually uses, otherwise the dashboard edits an
// empty, disconnected database the bot never reads.
const DB_FILES = {
    welcome:     ['welcome.db'],
    tickets:     ['tickets.sqlite', 'tickets.db'],
    security:    ['security.db'],
    suggestions: ['suggestions.sqlite', 'suggestions.db'],
};

function dbFileFor(name) {
    const candidates = DB_FILES[name] ?? [`${name}.db`];
    const existing = candidates.find((f) => fs.existsSync(path.join(dataDir(), f)));
    return existing ?? candidates[0];
}

function dbFor(name) {
    if (_dbs.has(name)) return _dbs.get(name);
    const file = path.join(dataDir(), dbFileFor(name));
    if (!fs.existsSync(file)) {
        // Create the file + schema immediately so reads/writes work.
        fs.mkdirSync(path.dirname(file), { recursive: true });
    }
    const db = openDb(file);
    db.pragma('journal_mode = WAL');
    // Run the matching init schema (idempotent CREATE IF NOT EXISTS).
    switch (name) {
        case 'welcome':     initWelcomeSchema(db);     break;
        case 'tickets':     initTicketsSchema(db);     break;
        case 'security':    initSecuritySchema(db);    break;
        case 'suggestions': initSuggestionsSchema(db); break;
    }
    _dbs.set(name, db);
    return db;
}

function getWelcomeDb() { return dbFor('welcome'); }
function getTicketsDb() { return dbFor('tickets'); }
function getSecurityDb() { return dbFor('security'); }
function getSuggestionsDb() { return dbFor('suggestions'); }

// ── Welcome ──

export async function getWelcomeConfig(guildId) {
    try { return _getWelcome(getWelcomeDb(), guildId); } catch { return null; }
}
export async function setWelcomeConfig(guildId, partial) {
    return _setWelcome(getWelcomeDb(), guildId, partial);
}

// ── Tickets ──

export async function getTicketsConfig(guildId) {
    try { return _getTickets(getTicketsDb(), guildId); } catch { return null; }
}
export async function setTicketsConfig(guildId, partial) {
    return _setTickets(getTicketsDb(), guildId, partial);
}
export async function countTickets(guildId) {
    const db = getTicketsDb();
    try {
        const row = db.prepare(`
            SELECT
                SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_count,
                SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) AS closed_count
            FROM tickets
            WHERE guild_id = ?
        `).get(guildId);
        return {
            open_count: Number(row?.open_count ?? 0),
            closed_count: Number(row?.closed_count ?? 0),
        };
    } catch {
        return { open_count: 0, closed_count: 0 };
    }
}

// ── Security ──

export async function getSecurityConfig(guildId) {
    try { return _getSecurity(getSecurityDb(), guildId); } catch { return null; }
}
export async function setSecurityConfig(guildId, partial) {
    return _setSecurity(getSecurityDb(), guildId, partial);
}
export async function countSecurityEvents30d(guildId) {
    const db = getSecurityDb();
    try {
        const row = db.prepare(`
            SELECT COUNT(*) AS c
            FROM security_events
            WHERE guild_id = ?
              AND created_at >= datetime('now', '-30 days')
        `).get(guildId);
        return Number(row?.c ?? 0);
    } catch {
        return 0;
    }
}

// ── Suggestions ──

export async function getSuggestionsConfig(guildId) {
    try { return _getSuggestions(getSuggestionsDb(), guildId); } catch { return null; }
}
export async function setSuggestionsConfig(guildId, partial) {
    return _setSuggestions(getSuggestionsDb(), guildId, partial);
}
