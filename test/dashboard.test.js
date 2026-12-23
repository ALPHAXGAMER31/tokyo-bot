import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildOAuthAuthorizeUrl,
    exchangeCodeForToken,
    fetchDiscordUser,
    fetchUserGuilds,
    isGuildAdmin,
    resolveGuildAccess,
    summarizeGuildAnalytics,
    buildDashboardSnapshot,
    buildAdminConfigSnapshot,
    applyConfigPatch,
    validateConfigPatch,
    parseStateCookie,
    serializeStateCookie,
} from '../lib/dashboard.js';

// ── OAuth URL ──

test('buildOAuthAuthorizeUrl includes client_id, redirect, scope, state, prompt', () => {
    const url = buildOAuthAuthorizeUrl({
        clientId: 'cid',
        redirectUri: 'https://example.com/callback',
        state: 'xyz',
    });
    assert.match(url, /^https:\/\/discord\.com\/api\/oauth2\/authorize\?/);
    assert.match(url, /client_id=cid/);
    assert.match(url, /redirect_uri=https%3A%2F%2Fexample\.com%2Fcallback/);
    assert.match(url, /state=xyz/);
    assert.match(url, /scope=identify\+guilds/);
    assert.match(url, /prompt=consent/);
});

// ── exchangeCodeForToken ──

test('exchangeCodeForToken POSTs to /oauth2/token and returns access_token', async () => {
    let captured = null;
    const fakeFetch = async (url, init) => {
        captured = { url, init };
        return {
            ok: true,
            status: 200,
            json: async () => ({ access_token: 'tok', token_type: 'Bearer', expires_in: 604800, scope: 'identify guilds' }),
        };
    };
    const r = await exchangeCodeForToken({
        clientId: 'cid', clientSecret: 'sec', code: 'abc', redirectUri: 'https://x/cb',
        fetchImpl: fakeFetch,
    });
    assert.equal(r.access_token, 'tok');
    assert.match(captured.url, /oauth2\/token$/);
    assert.match(captured.init.body, /grant_type=authorization_code/);
    assert.match(captured.init.body, /code=abc/);
});

test('exchangeCodeForToken throws on non-2xx', async () => {
    const fakeFetch = async () => ({ ok: false, status: 400, text: async () => 'bad' });
    await assert.rejects(
        () => exchangeCodeForToken({
            clientId: 'c', clientSecret: 's', code: 'x', redirectUri: 'https://x/cb',
            fetchImpl: fakeFetch,
        }),
        /oauth|400|bad/i,
    );
});

// ── fetchDiscordUser / fetchUserGuilds ──

test('fetchDiscordUser returns the parsed body on 2xx', async () => {
    const fakeFetch = async () => ({ ok: true, status: 200, json: async () => ({ id: 'u1', username: 'a' }) });
    const u = await fetchDiscordUser('tok', { fetchImpl: fakeFetch });
    assert.equal(u.id, 'u1');
    assert.equal(u.username, 'a');
});

test('fetchUserGuilds filters bots and normalizes shape', async () => {
    const fakeFetch = async () => ({
        ok: true, status: 200,
        json: async () => [
            { id: 'g1', name: 'A', icon: 'i', owner: true,  permissions: '0', permissions_new: '8'  },
            { id: 'g2', name: 'B', icon: null, owner: false, permissions: '0', permissions_new: '8'  },
            { id: 'g3', name: 'C', icon: 'x', owner: false, permissions: '0', permissions_new: '8', bot: true },
        ],
    });
    const list = await fetchUserGuilds('tok', { fetchImpl: fakeFetch });
    // bot entry filtered, owner kept.
    assert.equal(list.length, 2);
    const a = list.find(g => g.id === 'g1');
    assert.equal(a.owner, true);
    // Permissions is normalized from string bitfield to Number.
    const b = list.find(g => g.id === 'g2');
    assert.equal(b.permissions, 8);
    assert.equal(b.owner, false);
});

// ── isGuildAdmin ──

test('isGuildAdmin is true for owner regardless of bitfield', () => {
    assert.equal(isGuildAdmin({ id: 'g1', owner: true,  permissions: 0 }), true);
});

test('isGuildAdmin is true for Administrator bit (0x8)', () => {
    assert.equal(isGuildAdmin({ id: 'g1', owner: false, permissions: 0x8  }), true);
    assert.equal(isGuildAdmin({ id: 'g1', owner: false, permissions: 0x20 }), false);
});

// ── resolveGuildAccess ──

test('resolveGuildAccess picks the guild by id and tags access level', () => {
    const guilds = [
        { id: 'g1', owner: true,  permissions: 0 },
        { id: 'g2', owner: false, permissions: 0x8 },
        { id: 'g3', owner: false, permissions: 0 },
    ];
    const r = resolveGuildAccess(guilds, 'g2');
    assert.equal(r.guild.id, 'g2');
    assert.equal(r.access, 'admin');
    assert.equal(r.reason, 'admin_perm');
});

test('resolveGuildAccess returns none for unknown guild', () => {
    const r = resolveGuildAccess([], 'g-unknown');
    assert.equal(r.access, 'none');
    assert.equal(r.guild, null);
});

// ── summarizeGuildAnalytics ──

test('summarizeGuildAnalytics builds counts from injected deps', () => {
    const s = summarizeGuildAnalytics({
        memberCount: 50, botCount: 5,
        textChannels: 12, voiceChannels: 8, roles: 6, emojis: 4,
        openTickets: 2, closedTickets: 9,
        events30d: 17, mutes30d: 3,
    });
    assert.equal(s.humans, 45);
    assert.equal(s.totalChannels, 20);
    assert.equal(s.tickets.open, 2);
    assert.equal(s.tickets.closed, 9);
    assert.equal(s.activity.events30d, 17);
});

// ── buildDashboardSnapshot ──

test('buildDashboardSnapshot returns title, description, sections', () => {
    const snap = buildDashboardSnapshot({
        guild: { id: 'g1', name: '𝐓𝐨𝐤𝐲𝐨' },
        user:  { id: 'u1', username: 'owner', displayName: 'Owner' },
        analytics: {
            humans: 45, totalChannels: 20, tickets: { open: 2, closed: 9 },
            activity: { events30d: 17, mutes30d: 3 },
        },
        bot: { guilds: 12, ping: 30, uptimeSec: 7200 },
    });
    assert.equal(snap.guildId, 'g1');
    assert.equal(snap.title, '𝐓𝐨𝐤𝐲𝐨');
    assert.ok(Array.isArray(snap.sections));
    assert.ok(snap.sections.length >= 3);
    assert.equal(snap.bot.uptimeSec, 7200);
});

// ── applyConfigPatch / validateConfigPatch ──

test('validateConfigPatch rejects unknown keys', () => {
    const r = validateConfigPatch({ welcome_channel: '1234567890123', bogus: 1 });
    assert.equal(r.ok, false);
    assert.match(r.error, /unknown/i);
});

test('validateConfigPatch accepts known keys with sensible values', () => {
    const r = validateConfigPatch({
        welcome_channel: '123456789012345678',
        welcome_message: 'hi',
        ticket_category: '999000111222333444',
        ticket_staff_role: '555000111222333444',
        ticket_max_active: 3,
    });
    assert.equal(r.ok, true);
    assert.equal(r.cleaned.ticket_max_active, 3);
});

test('applyConfigPatch merges and returns the merged config', () => {
    const cur = {
        welcome_channel: '111000111000111000',
        welcome_message: 'old',
        ticket_category: '222000222000222000',
        ticket_staff_role: '333000333000333000',
        ticket_max_active: 1,
    };
    const patch = { welcome_message: 'new', ticket_max_active: 5 };
    const next = applyConfigPatch(cur, patch);
    assert.equal(next.welcome_channel, '111000111000111000');
    assert.equal(next.welcome_message, 'new');
    assert.equal(next.ticket_max_active, 5);
    // Source config is not mutated.
    assert.equal(cur.welcome_message, 'old');
});

test('applyConfigPatch returns null for invalid patch', () => {
    const next = applyConfigPatch({ welcome_channel: '1' }, { bogus: 1 });
    assert.equal(next, null);
});

// ── buildAdminConfigSnapshot ──

test('buildAdminConfigSnapshot returns the four feature sections', () => {
    const s = buildAdminConfigSnapshot({
        welcome: { welcome_channel: '1', welcome_message: 'x' },
        tickets: { ticket_category: '2', ticket_staff_role: '3', ticket_max_active: 1 },
        security: { lockdown_enabled: 0, anti_nuke_enabled: 1 },
        suggestions: { suggestions_channel: '4', suggestions_archive: '5' },
    });
    assert.ok(s.welcome);
    assert.ok(s.tickets);
    assert.ok(s.security);
    assert.ok(s.suggestions);
    assert.equal(s.welcome.welcome_message, 'x');
    assert.equal(s.tickets.ticket_max_active, 1);
});

// ── state cookie helpers ──

test('state cookie serialize/parse round-trips', () => {
    const cookie = serializeStateCookie({ state: 'abc', ts: 1_700_000_000 });
    const out = parseStateCookie(cookie);
    assert.equal(out.state, 'abc');
    assert.equal(out.ts, 1_700_000_000);
});

test('parseStateCookie returns null for malformed input', () => {
    assert.equal(parseStateCookie('not-a-cookie'), null);
    assert.equal(parseStateCookie(''), null);
});
