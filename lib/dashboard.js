// ═══════════════════════════════════════════════════════════════
//  🌐  Dashboard backend helpers
//
//   - buildOAuthAuthorizeUrl / exchangeCodeForToken
//   - fetchDiscordUser / fetchUserGuilds
//   - isGuildAdmin / resolveGuildAccess
//   - summarizeGuildAnalytics / buildDashboardSnapshot
//   - validateConfigPatch / applyConfigPatch / buildAdminConfigSnapshot
//   - parseStateCookie / serializeStateCookie
//
//   Everything here is dependency-injected: the OAuth HTTP layer
//   takes a `fetchImpl` so the tests can run without any network.
// ═══════════════════════════════════════════════════════════════

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const DISCORD_API = 'https://discord.com/api';
const OAUTH_AUTHORIZE = `${DISCORD_API}/oauth2/authorize`;
const OAUTH_TOKEN = `${DISCORD_API}/oauth2/token`;
const USER_ME = `${DISCORD_API}/users/@me`;
const USER_GUILDS = `${DISCORD_API}/users/@me/guilds`;

const PERM_ADMIN = 1n << 3n; // 0x8 — Administrator

// ── OAuth URL ──

export function buildOAuthAuthorizeUrl({ clientId, redirectUri, state, scope = 'identify guilds', prompt = 'consent' } = {}) {
    if (!clientId)    throw new Error('buildOAuthAuthorizeUrl: clientId is required');
    if (!redirectUri) throw new Error('buildOAuthAuthorizeUrl: redirectUri is required');
    if (!state)       throw new Error('buildOAuthAuthorizeUrl: state is required');
    const qs = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope,
        state,
        prompt,
    });
    return `${OAUTH_AUTHORIZE}?${qs.toString()}`;
}

// ── exchangeCodeForToken ──

export async function exchangeCodeForToken({ clientId, clientSecret, code, redirectUri, fetchImpl = globalThis.fetch }) {
    if (!clientId || !clientSecret || !code || !redirectUri) {
        throw new Error('exchangeCodeForToken: missing required argument');
    }
    const body = new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
    });
    const res = await fetchImpl(OAUTH_TOKEN, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
    });
    if (!res.ok) {
        const txt = await res.text().catch(() => '');
        const e = new Error(`oauth token exchange failed: ${res.status} ${txt}`);
        e.status = res.status;
        throw e;
    }
    return res.json();
}

// ── fetchDiscordUser ──

export async function fetchDiscordUser(accessToken, { fetchImpl = globalThis.fetch } = {}) {
    const res = await fetchImpl(USER_ME, {
        headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
        throw new Error(`fetchDiscordUser: ${res.status}`);
    }
    return res.json();
}

// ── fetchUserGuilds ──
//
// Discord's /users/@me/guilds returns `permissions` as a string
// bitfield for non-owners. We normalise to a BigInt and filter
// out bot entries so the dashboard only shows real user guilds.

export async function fetchUserGuilds(accessToken, { fetchImpl = globalThis.fetch } = {}) {
    const res = await fetchImpl(USER_GUILDS, {
        headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
        throw new Error(`fetchUserGuilds: ${res.status}`);
    }
    const list = await res.json();
    return list
        .filter((g) => !g.bot)
        .map((g) => {
            // Discord may return either `permissions` or `permissions_new`
            // depending on version; prefer the latter.
            const raw = g.permissions_new ?? g.permissions ?? 0;
            return {
                id: g.id,
                name: g.name,
                icon: g.icon,
                owner: Boolean(g.owner),
                permissions: typeof raw === 'string'
                    ? Number(BigInt(raw))
                    : Number(raw ?? 0),
            };
        });
}

// ── isGuildAdmin ──
//
// "Admin" here = either the guild owner OR has the Administrator
// permission (0x8). This is the check the dashboard uses to decide
// whether to show config UI for a given guild.

export function isGuildAdmin(guild) {
    if (!guild) return false;
    if (guild.owner) return true;
    return (Number(guild.permissions ?? 0) & Number(PERM_ADMIN)) !== 0;
}

// ── resolveGuildAccess ──

export function resolveGuildAccess(guilds, guildId) {
    const guild = guilds.find((g) => g.id === guildId) ?? null;
    if (!guild) {
        return { guild: null, access: 'none', reason: 'not_in_guild' };
    }
    if (guild.owner) {
        return { guild, access: 'owner', reason: 'guild_owner' };
    }
    if (isGuildAdmin(guild)) {
        return { guild, access: 'admin', reason: 'admin_perm' };
    }
    return { guild, access: 'member', reason: 'no_admin_perm' };
}

// ── summarizeGuildAnalytics ──

export function summarizeGuildAnalytics(deps) {
    const {
        memberCount = 0, botCount = 0,
        textChannels = 0, voiceChannels = 0, roles = 0, emojis = 0,
        openTickets = 0, closedTickets = 0,
        events30d = 0, mutes30d = 0,
    } = deps;
    return {
        humans: Math.max(0, memberCount - botCount),
        bots: botCount,
        members: memberCount,
        totalChannels: textChannels + voiceChannels,
        textChannels,
        voiceChannels,
        roles,
        emojis,
        tickets: { open: openTickets, closed: closedTickets },
        activity: { events30d, mutes30d },
    };
}

// ── buildDashboardSnapshot ──
//
// Plain-data view of the dashboard's main page. The HTTP handler
// renders this into HTML; tests can assert on the shape directly.

export function buildDashboardSnapshot({ guild, user, analytics, bot }) {
    return {
        guildId: guild.id,
        title: guild.name,
        user: {
            id: user.id,
            username: user.username,
            displayName: user.global_name ?? user.username,
            avatar: user.avatar,
        },
        analytics,
        bot,
        sections: [
            { id: 'overview',  title: 'نظرة عامة' },
            { id: 'welcome',   title: 'إعدادات الترحيب' },
            { id: 'tickets',   title: 'إعدادات التذاكر' },
            { id: 'security',  title: 'إعدادات الحماية' },
            { id: 'suggest',   title: 'إعدادات الاقتراحات' },
        ],
        generatedAt: new Date().toISOString(),
    };
}

// ── Config patch validation / application ──

const ALLOWED_KEYS = new Set([
    'welcome_channel', 'welcome_message',
    'ticket_category', 'ticket_staff_role', 'ticket_log_channel', 'ticket_max_active',
    'suggestions_channel', 'suggestions_archive', 'suggestions_staff_role',
    'security_anti_nuke_enabled', 'security_lockdown_enabled',
]);

function asPositiveInt(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 1) return null;
    return Math.floor(n);
}

// Toggles (0/1) must accept 0 — otherwise the dashboard can only ever turn
// anti-nuke ON and never OFF.
function asToggleInt(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 1) return null;
    return Math.floor(n);
}

function asSnowflake(v) {
    return typeof v === 'string' && /^[0-9]{6,30}$/.test(v) ? v : null;
}

export function validateConfigPatch(patch) {
    if (!patch || typeof patch !== 'object') {
        return { ok: false, error: 'patch must be an object' };
    }
    const cleaned = {};
    for (const [k, v] of Object.entries(patch)) {
        if (!ALLOWED_KEYS.has(k)) {
            return { ok: false, error: `unknown key: ${k}` };
        }
        if (k === 'welcome_message') {
            // Free-form text up to 1k chars.
            if (typeof v !== 'string' || v.length > 1000) {
                return { ok: false, error: 'welcome_message must be a string ≤1000 chars' };
            }
            cleaned[k] = v;
            continue;
        }
        if (k === 'ticket_max_active') {
            const n = asPositiveInt(v);
            if (n === null) return { ok: false, error: `${k} must be a positive integer` };
            cleaned[k] = n;
            continue;
        }
        if (k === 'security_anti_nuke_enabled' || k === 'security_lockdown_enabled') {
            const n = asToggleInt(v);
            if (n === null) return { ok: false, error: `${k} must be 0 or 1` };
            cleaned[k] = n;
            continue;
        }
        // Snowflake-shaped strings (channel/role IDs).
        const sf = asSnowflake(String(v));
        if (!sf) return { ok: false, error: `${k} must be a snowflake id` };
        cleaned[k] = sf;
    }
    return { ok: true, cleaned };
}

// ── Dashboard form field → DB mapping ──
//
// The dashboard form posts readable keys (e.g. `ticket_category`) while the
// feature DB layers read/write the real column names (e.g. `category_id`).
// Without this translation every setter silently ignores the incoming keys:
// the POST answers `{ ok: true }` while nothing is ever written, and the form
// re-renders blank because the column names don't match either.

const DASHBOARD_SECTIONS = ['welcome', 'tickets', 'security', 'suggestions'];

// [formKey, section, dbColumn]
const DASHBOARD_FIELDS = [
    ['welcome_channel',            'welcome',     'welcome_channel_id'],
    ['welcome_message',            'welcome',     'welcome_message'],
    ['ticket_category',            'tickets',     'category_id'],
    ['ticket_staff_role',          'tickets',     'staff_role_id'],
    ['ticket_log_channel',         'tickets',     'log_channel_id'],
    ['ticket_max_active',          'tickets',     'max_active_per_user'],
    ['security_anti_nuke_enabled', 'security',    'enabled'],
    ['security_lockdown_enabled',  'security',    'lockdown'],
    ['suggestions_channel',        'suggestions', 'channel_id'],
    ['suggestions_archive',        'suggestions', 'archive_channel_id'],
    ['suggestions_staff_role',     'suggestions', 'staff_role_id'],
];

const FORM_TO_DB = new Map(DASHBOARD_FIELDS.map(([formKey, section, column]) => [
    formKey, { section, column },
]));

const NUMBER_FIELDS = new Set([
    'ticket_max_active',
    'security_anti_nuke_enabled',
    'security_lockdown_enabled',
]);

const SNAPSHOT_DEFAULTS = {
    welcome:     { welcome_channel: '', welcome_message: '' },
    tickets:     {
        ticket_category: '', ticket_staff_role: '', ticket_log_channel: '',
        ticket_max_active: 1,
    },
    security:    { security_anti_nuke_enabled: 0, security_lockdown_enabled: 0 },
    suggestions: { suggestions_channel: '', suggestions_archive: '', suggestions_staff_role: '' },
};

function isNestedSnapshot(current) {
    return !!current && typeof current === 'object'
        && DASHBOARD_SECTIONS.some((s) => current[s] && typeof current[s] === 'object');
}

export function applyConfigPatch(current, patch) {
    const v = validateConfigPatch(patch);
    if (!v.ok) return null;

    // Flat shape (plain merges): the keys are already in the caller's own
    // vocabulary, so merge straight through.
    if (!isNestedSnapshot(current)) {
        return { ...current, ...v.cleaned };
    }

    // Snapshot shape (the dashboard's real path): rewrite the snapshot into
    // the DB column names the setters expect, then lay the validated patch
    // on top of the matching section.
    const next = {};
    for (const section of DASHBOARD_SECTIONS) next[section] = {};

    for (const [formKey, section, column] of DASHBOARD_FIELDS) {
        const value = current[section]?.[formKey];
        if (value === undefined || value === null) continue;
        next[section][column] = value;
    }
    for (const [formKey, value] of Object.entries(v.cleaned)) {
        const field = FORM_TO_DB.get(formKey);
        if (field) next[field.section][field.column] = value;
    }
    return next;
}

// ── buildAdminConfigSnapshot ──
//
// Reads the four feature configs from the DB and bundles them
// into one structure the dashboard can render as 4 forms.
// DB column names are mapped back to the dashboard form keys.

export function buildAdminConfigSnapshot(configs) {
    const out = {};
    for (const section of DASHBOARD_SECTIONS) {
        out[section] = { ...SNAPSHOT_DEFAULTS[section] };
    }

    for (const [formKey, section, column] of DASHBOARD_FIELDS) {
        const raw = configs?.[section]?.[column];
        if (raw === undefined || raw === null) continue;
        out[section][formKey] = NUMBER_FIELDS.has(formKey) ? Number(raw) : String(raw);
    }

    return out;
}

// ── State cookie (CSRF) ──
//
// Signed, base64url JSON. `secret` should come from process.env.
// If DASHBOARD_SECRET is not set we mint a random per-process secret
// instead of a fixed literal, so a forged cookie can never be crafted
// offline (the state cookie only needs to survive within one run).

let ephemeralSecret = null;
function resolveSecret(secret) {
    if (secret) return secret;
    if (process.env.DASHBOARD_SECRET) return process.env.DASHBOARD_SECRET;
    ephemeralSecret ??= randomBytes(32).toString('base64url');
    return ephemeralSecret;
}

function safeEqual(a, b) {
    const ab = Buffer.from(String(a));
    const bb = Buffer.from(String(b));
    if (ab.length !== bb.length) return false;
    return timingSafeEqual(ab, bb);
}

export function serializeStateCookie({ state, ts }, secret) {
    if (!state) throw new Error('serializeStateCookie: state is required');
    const payload = Buffer.from(JSON.stringify({ state, ts: ts ?? Date.now() })).toString('base64url');
    const sig = createHmac('sha256', resolveSecret(secret)).update(payload).digest('base64url');
    return `${payload}.${sig}`;
}

export function parseStateCookie(cookie, secret) {
    if (!cookie || typeof cookie !== 'string') return null;
    const [payload, sig] = cookie.split('.');
    if (!payload || !sig) return null;
    const expected = createHmac('sha256', resolveSecret(secret)).update(payload).digest('base64url');
    if (!safeEqual(sig, expected)) return null;
    try {
        const obj = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        if (!obj || typeof obj !== 'object' || typeof obj.state !== 'string') return null;
        return obj;
    } catch {
        return null;
    }
}

// ── misc ──

export function newState() {
    return randomBytes(24).toString('base64url');
}

// ── Webhook signature verification (HMAC-SHA256) ──
export function verifyWebhookSignature(payload, signature, secret, options = {}) {
    if (!secret) return false;
    const buf = Buffer.isBuffer(payload)
        ? payload
        : Buffer.from(String(payload ?? ''), 'utf8');
    const prefix = options.prefix ?? 'sha256=';
    let sig = String(signature ?? '').trim();
    if (prefix && sig.startsWith(prefix)) sig = sig.slice(prefix.length);
    let expected;
    try { expected = createHmac('sha256', secret).update(buf).digest('hex'); }
    catch { return false; }
    if (!/^[a-f0-9]+$/i.test(sig)) return false;
    const a = Buffer.from(sig, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length || a.length === 0) return false;
    return timingSafeEqual(a, b);
}

export const verifyHmacSignature = verifyWebhookSignature;
export const verifyHmac = verifyWebhookSignature;
