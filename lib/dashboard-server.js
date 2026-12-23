// ═══════════════════════════════════════════════════════════════
//  🌐  Dashboard HTTP layer
//
//   Mounts the dashboard onto an existing Express app:
//     app.use('/dashboard', createDashboardRouter({ client }))
//
//   Routes:
//     GET  /dashboard/                    — landing / login
//     GET  /dashboard/login               — redirect to Discord OAuth
//     GET  /dashboard/callback            — OAuth callback
//     GET  /dashboard/guilds              — list user's admin guilds
//     GET  /dashboard/guild/:id           — analytics + config
//     POST /dashboard/guild/:id/config    — JSON patch
//     GET  /dashboard/static/*            — UI assets
// ═══════════════════════════════════════════════════════════════

import { Router, urlencoded, json as jsonParser, raw } from 'express';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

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
    newState,
} from '../lib/dashboard.js';
import {
    getTicketsConfig,
    setTicketsConfig,
    getWelcomeConfig,
    setWelcomeConfig,
    getSecurityConfig,
    setSecurityConfig,
    getSuggestionsConfig,
    setSuggestionsConfig,
    countTickets,
    countSecurityEvents30d,
} from '../lib/dashboard-db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Session: in-memory map of `sid → { accessToken, user, guilds, fetchedAt, createdAt }`.
//    Entries expire after SESSION_TTL_MS (matching the dash_sid cookie Max-Age)
//    and are swept on lookup / on every login.

const sessions = new Map();
const SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour, same as the cookie

function newSessionId() {
    return randomBytes(32).toString('base64url');
}

function liveSession(sid) {
    if (!sid) return null;
    const session = sessions.get(sid);
    if (!session) return null;
    if (Date.now() - (session.createdAt ?? 0) > SESSION_TTL_MS) {
        sessions.delete(sid);
        return null;
    }
    return session;
}

function sweepSessions() {
    const now = Date.now();
    for (const [sid, session] of sessions) {
        if (now - (session.createdAt ?? 0) > SESSION_TTL_MS) sessions.delete(sid);
    }
}

// Used by the outer app-level password guard: a *valid* session cookie
// bypasses it — a mere `dash_sid=` (any value) must not.
export function hasValidSessionCookie(cookieHeader) {
    const match = String(cookieHeader || '').match(/(?:^|;\s*)dash_sid=([^;]+)/);
    if (!match) return false;
    let sid = match[1];
    try { sid = decodeURIComponent(sid); } catch { /* keep raw */ }
    return liveSession(sid) !== null;
}

function getSession(req) {
    const sid = req.cookies?.dash_sid ?? req.headers.cookie?.match(/dash_sid=([^;]+)/)?.[1];
    return liveSession(sid);
}

function parseCookies(header) {
    const out = {};
    if (!header) return out;
    for (const part of header.split(';')) {
        const [k, ...rest] = part.trim().split('=');
        if (!k) continue;
        out[k] = decodeURIComponent(rest.join('='));
    }
    return out;
}

function attachCookieHelpers(app) {
    app.use((req, _res, next) => {
        req.cookies = parseCookies(req.headers.cookie || '');
        next();
    });
}

// ── HTML helpers (server-rendered, no client framework) ──

function escapeHtml(s) {
    return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function pageShell({ title, body, user = null, guild = null }) {
    return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(title)} · 𝐓𝐨𝐤𝐲𝐨 Dashboard</title>
    <link rel="stylesheet" href="/dashboard/static/style.css">
</head>
<body>
    <header class="topbar">
        <div class="brand">🛡️ 𝐓𝐨𝐤𝐲𝐨 Dashboard</div>
        <nav class="nav">
            ${user ? `<span class="user">${escapeHtml(user.displayName ?? user.username)}</span>` : ''}
            ${user ? '<a href="/dashboard/logout" class="link">تسجيل خروج</a>' : '<a href="/dashboard/login" class="link primary">تسجيل دخول بـ Discord</a>'}
        </nav>
    </header>
    <main class="content">
        ${body}
    </main>
    <footer class="footer">
        𝐓𝐨𝐤𝐲𝐨 Dashboard · Powered by Hermes Agent
    </footer>
    <script src="/dashboard/static/app.js"></script>
</body>
</html>`;
}

function landingPage(user) {
    if (!user) {
        return pageShell({
            title: 'الصفحة الرئيسية',
            body: `
                <section class="card hero">
                    <h1>🛡️ 𝐓𝐨𝐤𝐲𝐨 Dashboard</h1>
                    <p>لوحة تحكم البوت لإدارة السيرفرات، الترحيب، التذاكر، الحماية، والاقتراحات من مكان واحد.</p>
                    <a class="btn primary" href="/dashboard/login">سجّل دخول بحساب Discord</a>
                </section>
                <section class="card">
                    <h2>الميزات</h2>
                    <ul>
                        <li>📊 إحصائيات لحظية للسيرفرات</li>
                        <li>⚙️ تعديل إعدادات البوت بدون أوامر</li>
                        <li>🛡️ إدارة الـ Anti-Nuke و Lockdown</li>
                        <li>🎫 متابعة التذاكر المفتوحة والمغلقة</li>
                        <li>💡 إدارة الاقتراحات وقناة الأرشيف</li>
                    </ul>
                </section>
            `,
        });
    }
    return pageShell({
        title: 'السيرفرات',
        user,
        body: `
            <section class="card">
                <h1>سيرفراتك</h1>
                <p class="muted">بتقدر تدير أي سيرفر أنت فيه Owner أو Admin.</p>
                <div id="guilds">⏳ جاري التحميل…</div>
            </section>
        `,
    });
}

// ── main router factory ──

function createDashboardRouter({ client }) {
    const router = Router();
    router.use(urlencoded({ extended: true, limit: '64kb' }));
    router.use(jsonParser({ limit: '64kb' }));

    const redirectUri = () => `${process.env.DASHBOARD_PUBLIC_URL || 'http://localhost:3000'}/dashboard/callback`;

    // ── static ──
    router.get('/static/style.css', (_req, res) => {
        res.type('text/css').send(DASHBOARD_CSS);
    });
    router.get('/static/app.js', (_req, res) => {
        res.type('application/javascript').send(DASHBOARD_JS);
    });

    // ── landing ──
    router.get('/', (req, res) => {
        const session = getSession(req);
        res.type('html').send(landingPage(session?.user ?? null));
    });

    // ── login (redirect to Discord) ──
    router.get('/login', (req, res) => {
        const state = newState();
        const cookie = serializeStateCookie({ state, ts: Date.now() });
        res.setHeader('Set-Cookie', `dash_state=${cookie}; Path=/dashboard; HttpOnly; SameSite=Lax; Max-Age=600`);
        const url = buildOAuthAuthorizeUrl({
            clientId: process.env.DISCORD_CLIENT_ID,
            redirectUri: redirectUri(),
            state,
        });
        res.redirect(url);
    });

    // ── callback ──
    router.get('/callback', async (req, res) => {
        const { code, state, error } = req.query;
        if (error) return res.status(400).send(`OAuth error: ${error}`);
        if (!code || !state) return res.status(400).send('missing code or state');

        // Verify CSRF state.
        const cookieHeader = req.headers.cookie?.match(/dash_state=([^;]+)/)?.[1];
        const parsed = parseStateCookie(cookieHeader);
        if (!parsed || parsed.state !== state) {
            return res.status(400).send('invalid state');
        }

        try {
            const token = await exchangeCodeForToken({
                clientId: process.env.DISCORD_CLIENT_ID,
                clientSecret: process.env.DISCORD_CLIENT_SECRET,
                code: String(code),
                redirectUri: redirectUri(),
            });
            const user = await fetchDiscordUser(token.access_token);
            const guilds = await fetchUserGuilds(token.access_token);
            const sid = newSessionId();
            sweepSessions();
            sessions.set(sid, {
                accessToken: token.access_token,
                user,
                guilds,
                fetchedAt: Date.now(),
                createdAt: Date.now(),
            });
            // `Set-Cookie` must be a single header carrying both cookies —
            // two separate setHeader() calls would overwrite each other.
            res.setHeader('Set-Cookie', [
                `dash_sid=${sid}; Path=/dashboard; HttpOnly; SameSite=Lax; Max-Age=3600`,
                `dash_state=; Path=/dashboard; Max-Age=0`,
            ]);
            res.redirect('/dashboard/');
        } catch (err) {
            res.status(500).send(`OAuth failed: ${escapeHtml(err.message)}`);
        }
    });

    // ── logout ──
    router.get('/logout', (req, res) => {
        const sid = req.cookies?.dash_sid;
        if (sid) sessions.delete(sid);
        res.setHeader('Set-Cookie', `dash_sid=; Path=/dashboard; Max-Age=0`);
        res.redirect('/dashboard/');
    });

    // ── guilds list (json + html) ──
    router.get('/guilds', async (req, res) => {
        const session = getSession(req);
        if (!session) return res.status(401).json({ error: 'not_authenticated' });

        // Filter to only guilds where the user is owner/admin.
        const adminGuilds = session.guilds.filter((g) => isGuildAdmin(g));
        res.json({
            guilds: adminGuilds.map((g) => ({
                id: g.id,
                name: g.name,
                icon: g.icon,
                access: g.owner ? 'owner' : 'admin',
            })),
        });
    });

    // ── guild detail ──
    router.get('/guild/:id', async (req, res) => {
        const session = getSession(req);
        if (!session) return res.status(401).send('not authenticated');
        const access = resolveGuildAccess(session.guilds, req.params.id);
        if (access.access === 'none' || access.access === 'member') {
            return res.status(403).send('insufficient permissions');
        }

        const cfg = await readAllConfigs(req.params.id);
        const config = buildAdminConfigSnapshot(cfg);
        const counts = await safeGet(countTickets, req.params.id);
        const events30d = await safeGet(countSecurityEvents30d, req.params.id);
        const discordGuild = client.guilds.cache.get(req.params.id);
        const analytics = summarizeGuildAnalytics(discordGuild ? {
            memberCount: discordGuild.memberCount,
            botCount: discordGuild.members.cache.filter(m => m.user.bot).size,
            textChannels: discordGuild.channels.cache.filter(c => c.type === 0).size,
            voiceChannels: discordGuild.channels.cache.filter(c => c.type === 2).size,
            roles: discordGuild.roles.cache.size,
            emojis: discordGuild.emojis.cache.size,
            openTickets: counts.open_count,
            closedTickets: counts.closed_count,
            events30d,
            mutes30d: 0,
        } : {});
        const snap = buildDashboardSnapshot({
            guild: { id: req.params.id, name: access.guild.name },
            user: session.user,
            analytics,
            bot: {
                guilds: client.guilds.cache.size,
                ping: client.ws?.ping ?? 0,
                uptimeSec: Math.floor(process.uptime()),
            },
        });

        const body = `
            <section class="card">
                <h1>${escapeHtml(access.guild.name)}</h1>
                <p class="muted">وصول: <strong>${access.access}</strong></p>
            </section>
            <section class="card">
                <h2>📊 إحصائيات</h2>
                <ul class="kvs">
                    <li><span>أعضاء (بشري)</span><b>${analytics.humans}</b></li>
                    <li><span>قنوات</span><b>${analytics.totalChannels}</b></li>
                    <li><span>تذاكر مفتوحة</span><b>${analytics.tickets.open}</b></li>
                    <li><span>تذاكر مغلقة</span><b>${analytics.tickets.closed}</b></li>
                    <li><span>أحداث (30 يوم)</span><b>${analytics.activity.events30d}</b></li>
                </ul>
            </section>
            <section class="card">
                <h2>⚙️ الإعدادات</h2>
                <form id="cfg-form" data-guild-id="${escapeHtml(req.params.id)}">
                    <fieldset>
                        <legend>👋 الترحيب</legend>
                        <label>القناة <input name="welcome_channel" value="${escapeHtml(config.welcome.welcome_channel)}" placeholder="snowflake id"></label>
                        <label>الرسالة <textarea name="welcome_message" rows="3" placeholder="نص الترحيب">${escapeHtml(config.welcome.welcome_message)}</textarea></label>
                    </fieldset>
                    <fieldset>
                        <legend>🎫 التذاكر</legend>
                        <label>Category <input name="ticket_category" value="${escapeHtml(config.tickets.ticket_category)}" placeholder="snowflake id"></label>
                        <label>Staff role <input name="ticket_staff_role" value="${escapeHtml(config.tickets.ticket_staff_role)}" placeholder="snowflake id"></label>
                        <label>Log channel <input name="ticket_log_channel" value="${escapeHtml(config.tickets.ticket_log_channel)}" placeholder="snowflake id"></label>
                        <label>Max active <input name="ticket_max_active" type="number" min="1" max="10" value="${config.tickets.ticket_max_active}"></label>
                    </fieldset>
                    <fieldset>
                        <legend>🛡️ الحماية</legend>
                        <label>Anti-Nuke <input name="security_anti_nuke_enabled" type="number" min="0" max="1" value="${config.security.security_anti_nuke_enabled}"></label>
                        <label>Lockdown <input name="security_lockdown_enabled" type="number" min="0" max="1" value="${config.security.security_lockdown_enabled}"></label>
                    </fieldset>
                    <fieldset>
                        <legend>💡 الاقتراحات</legend>
                        <label>القناة <input name="suggestions_channel" value="${escapeHtml(config.suggestions.suggestions_channel)}" placeholder="snowflake id"></label>
                        <label>الأرشيف <input name="suggestions_archive" value="${escapeHtml(config.suggestions.suggestions_archive)}" placeholder="snowflake id"></label>
                        <label>Staff role <input name="suggestions_staff_role" value="${escapeHtml(config.suggestions.suggestions_staff_role)}" placeholder="snowflake id"></label>
                    </fieldset>
                    <button type="submit" class="btn primary">💾 حفظ</button>
                    <span id="status" class="muted"></span>
                </form>
            </section>
            <section class="card">
                <h2>♻️ استعادة كاملة للسيرفر</h2>
                <p class="muted">ارفع snapshot (.abs) → استعادة + إعادة تشغيل.</p>
                <input type="file" id="restore-file" accept=".abs">
                <button id="restore-btn" class="btn primary" data-guild-id="${escapeHtml(req.params.id)}">♻️ استعادة</button>
                <span id="restore-status" class="muted"></span>
            </section>
        `;
        res.type('html').send(pageShell({
            title: access.guild.name,
            body,
            user: session.user,
            guild: access.guild,
        }));
    });

    // ── guild config update (POST) ──
    router.post('/guild/:id/config', async (req, res) => {
        const session = getSession(req);
        if (!session) return res.status(401).json({ error: 'not_authenticated' });
        const access = resolveGuildAccess(session.guilds, req.params.id);
        if (access.access === 'none' || access.access === 'member') {
            return res.status(403).json({ error: 'forbidden' });
        }
        const patch = req.body || {};
        const cur = await readAllConfigs(req.params.id);
        const next = applyConfigPatch(buildAdminConfigSnapshot(cur), patch);
        if (!next) {
            const v = validateConfigPatch(patch);
            return res.status(400).json({ error: v.error || 'invalid patch' });
        }
        await writeAllConfigs(req.params.id, next);
        res.json({ ok: true });
    });

    // ── full server restore (upload snapshot) ──
    router.post('/guild/:id/restore', raw({ type: '*/*', limit: '50mb' }), async (req, res) => {
        const session = getSession(req);
        if (!session) return res.status(401).json({ error: 'not_authenticated' });
        const access = resolveGuildAccess(session.guilds, req.params.id);
        if (access.access !== 'owner') return res.status(403).json({ error: 'owner_only' });
        try {
            const { restoreSnapshotBuffer } = await import('../cogs/backup.js');
            const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || []);
            const n = restoreSnapshotBuffer(buf);
            res.json({ ok: true, files: n });
            setTimeout(() => process.exit(0), 2000);
        } catch (err) {
            res.status(400).json({ error: err?.message || 'restore_failed' });
        }
    });

    return router;
}

// ── DB read/write helpers (per-guild config) ──

async function readAllConfigs(guildId) {
    const [welcome, tickets, security, suggestions] = await Promise.all([
        safeGet(getWelcomeConfig, guildId),
        safeGet(getTicketsConfig, guildId),
        safeGet(getSecurityConfig, guildId),
        safeGet(getSuggestionsConfig, guildId),
    ]);
    return { welcome, tickets, security, suggestions };
}

async function writeAllConfigs(guildId, snapshot) {
    if (snapshot.welcome)   await safeSet(setWelcomeConfig,     guildId, snapshot.welcome);
    if (snapshot.tickets)   await safeSet(setTicketsConfig,     guildId, snapshot.tickets);
    if (snapshot.security)  await safeSet(setSecurityConfig,    guildId, snapshot.security);
    if (snapshot.suggestions) await safeSet(setSuggestionsConfig, guildId, snapshot.suggestions);
}

async function safeGet(fn, guildId) {
    try { return await fn(guildId); } catch { return null; }
}
async function safeSet(fn, guildId, payload) {
    try { return await fn(guildId, payload); } catch (err) { console.error('[dashboard] setConfig failed:', err.message); }
}

// ── Static assets (inline so the dashboard has zero build step) ──

const DASHBOARD_CSS = `
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: system-ui, -apple-system, sans-serif; background: var(--background, #0e0e14); color: var(--foreground, #e7e7ea); min-height: 100vh; }
.topbar { display: flex; align-items: center; justify-content: space-between; padding: 12px 24px; background: var(--card, #161620); border-bottom: 1px solid var(--border, #2a2a3a); }
.brand { font-weight: 700; font-size: 1.1rem; }
.nav { display: flex; gap: 16px; align-items: center; }
.link { color: var(--foreground, #e7e7ea); text-decoration: none; padding: 6px 12px; border-radius: 6px; }
.link.primary { background: var(--accent, #5865f2); color: #fff; }
.user { color: var(--muted-foreground, #9ca3af); }
.content { max-width: 900px; margin: 24px auto; padding: 0 16px; }
.card { background: var(--card, #161620); border: 1px solid var(--border, #2a2a3a); border-radius: 12px; padding: 24px; margin-bottom: 16px; }
.hero { text-align: center; padding: 48px 24px; }
.hero h1 { font-size: 2rem; margin-bottom: 12px; }
.hero p { color: var(--muted-foreground, #9ca3af); margin-bottom: 20px; }
.btn { display: inline-block; padding: 10px 20px; border-radius: 8px; border: 0; cursor: pointer; font-size: 1rem; text-decoration: none; }
.btn.primary { background: var(--accent, #5865f2); color: #fff; }
h1, h2, h3 { margin-bottom: 12px; }
h2 { font-size: 1.2rem; color: var(--accent, #5865f2); }
ul { padding-right: 20px; }
ul li { margin: 6px 0; }
.kvs { list-style: none; padding: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 8px 24px; }
.kvs li { display: flex; justify-content: space-between; padding: 6px 0; border-bottom: 1px solid var(--border, #2a2a3a); }
.muted { color: var(--muted-foreground, #9ca3af); font-size: 0.9rem; }
fieldset { border: 1px solid var(--border, #2a2a3a); border-radius: 8px; padding: 12px; margin: 12px 0; }
legend { padding: 0 8px; color: var(--muted-foreground, #9ca3af); }
label { display: block; margin: 8px 0; color: var(--muted-foreground, #9ca3af); font-size: 0.9rem; }
input, textarea { width: 100%; padding: 8px; background: var(--background, #0e0e14); color: var(--foreground, #e7e7ea); border: 1px solid var(--border, #2a2a3a); border-radius: 6px; margin-top: 4px; }
textarea { resize: vertical; }
.footer { text-align: center; color: var(--muted-foreground, #9ca3af); padding: 24px; font-size: 0.85rem; }
`;

const DASHBOARD_JS = `
// Auto-load guilds list on the landing page.
document.addEventListener('DOMContentLoaded', async () => {
    const el = document.getElementById('guilds');
    if (!el) return;
    try {
        const r = await fetch('/dashboard/guilds');
        if (!r.ok) {
            el.textContent = 'تعذّر التحميل.';
            return;
        }
        const { guilds } = await r.json();
        if (guilds.length === 0) {
            el.innerHTML = '<p class="muted">مفيش سيرفرات بتقدر تتحكم فيها.</p>';
            return;
        }
        el.innerHTML = '<div class="grid">' + guilds.map(g => \`
            <a class="card guild-card" href="/dashboard/guild/\${g.id}">
                <div class="guild-icon">\${g.icon ? \`<img src="https://cdn.discordapp.com/icons/\${g.id}/\${g.icon}.png" alt="">\` : '🛡️'}</div>
                <div class="guild-name">\${escapeHtml(g.name)}</div>
                <div class="muted">\${g.access === 'owner' ? 'مالك' : 'أدمن'}</div>
            </a>
        \`).join('') + '</div>' + \`<style>.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; } .guild-card { display: block; text-align: center; padding: 16px; text-decoration: none; color: inherit; } .guild-icon img { width: 64px; height: 64px; border-radius: 50%; } .guild-icon { font-size: 48px; margin-bottom: 8px; }</style>\`;
    } catch (err) {
        el.textContent = 'خطأ: ' + err.message;
    }

    // Config form submit.
    const form = document.getElementById('cfg-form');
    if (form) {
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(form);
            const body = {};
            for (const [k, v] of fd.entries()) {
                if (v !== '' && v != null) body[k] = v;
            }
            const status = document.getElementById('status');
            status.textContent = '⏳ جاري الحفظ…';
            const r = await fetch('/dashboard/guild/' + form.dataset.guildId + '/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
            if (r.ok) {
                status.textContent = '✅ اتحفظ';
                setTimeout(() => status.textContent = '', 3000);
            } else {
                const j = await r.json().catch(() => ({}));
                status.textContent = '❌ ' + (j.error || r.status);
            }
        });
    }

    const restoreBtn = document.getElementById('restore-btn');
    if (restoreBtn) {
        restoreBtn.addEventListener('click', async () => {
            const fileInput = document.getElementById('restore-file');
            const status = document.getElementById('restore-status');
            const f = fileInput?.files?.[0];
            if (!f) { status.textContent = '❌ اختر ملف'; return; }
            status.textContent = '⏳ جاري الاستعادة...';
            try {
                const buf = await f.arrayBuffer();
                const r = await fetch('/dashboard/guild/' + restoreBtn.dataset.guildId + '/restore', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/octet-stream' },
                    body: buf,
                });
                if (r.ok) {
                    const j = await r.json().catch(() => ({}));
                    status.textContent = '✅ تم استعادة ' + (j.files || 0) + ' ملف. إعادة تشغيل...';
                } else {
                    const j = await r.json().catch(() => ({}));
                    status.textContent = '❌ ' + (j.error || r.status);
                }
            } catch (err) {
                status.textContent = '❌ ' + err.message;
            }
        });
    }
});

function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
`;

// ── App-level helper: mount the dashboard onto an Express app ──

export function mountDashboard(app, { client }) {
    attachCookieHelpers(app);
    app.use('/dashboard', createDashboardRouter({ client }));
}
