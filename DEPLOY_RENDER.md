# Render 24/7 Free-Tier Setup

This bot runs on Render's **free plan**, which sleeps after 15 minutes of
zero inbound HTTP requests. The keep-alive trick needs an **external monitor**
that pings the service to keep it awake.

## What this repo does

- `index.js` opens an Express HTTP server on `PORT` (default 3000)
  - `GET /`        → plain `OK` (use this for the monitor)
  - `GET /health`  → JSON status (uptime, bot tag, guild count)
- The dashboard is served by that same server, including the Discord OAuth
  callback at `GET /dashboard/callback` — so nothing else competes for
  `PORT`.

## One-time setup on Render

1. New → Web Service → Connect `ALPHAXGAMER31/tokyo-bot`
2. Runtime: Node, Build command: `npm install`, Start command: `node index.js`
3. Instance type: **Free** (auto-deploy from `main` is on)
4. Health-check path: `/`
5. Add env vars (do **NOT** commit them):
   - `DISCORD_TOKEN`
   - `OWNER_IDS` (comma-separated Discord user IDs). The Discord guild
     owner (`guild.ownerId`) is always recognized as an owner too —
     `OWNER_IDS` should still list them so the startup check reports
     a match (see the 👑 [Owners] boot log block).
   - `UNLIMITED_LEVEL_ROLE_IDS` (optional, comma-separated role IDs):
     roles that display MAX/∞ on `/rank` and the leaderboard and are
     immune to XP deduction. If unset it falls back to the default
     Owner role id seeded in `cogs/leveling.js` `DEFAULT_XP_BOOSTS`.
   - `GUILD_ID`
   - `MEDIA_ENABLED` (`true`/`false`)
   - `RENDER_EXTERNAL_URL` — Render sets this automatically only on
     production deploys. Confirm in the dashboard → Settings → Environment
     if missing.
   - `DASHBOARD_PUBLIC_URL` — your public URL (used for the OAuth callback,
     `{DASHBOARD_PUBLIC_URL}/dashboard/callback`).
   - `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` — from the Discord
     Developer Portal app (OAuth2 tab). Set the redirect URI to
     `{DASHBOARD_PUBLIC_URL}/dashboard/callback`.
   - `DASHBOARD_SECRET` — optional; secrets/cookie signing key. If unset a
     random per-process key is minted (sessions reset on redeploy).
   - `DASHBOARD_PASSWORD` — optional; password gate in front of `/dashboard`
     (pass as `?key=…`, an `x-dashboard-key` header, or `Authorization:
     Bearer …`). The Discord OAuth hand-off routes (`/dashboard/login` and
     `/dashboard/callback`) stay reachable without it — gating them would
     make "login via Discord" impossible, since Discord's redirect cannot
     carry `?key=`.

## Data directory (`DATA_DIR`) and legacy DB copies

Every cog, lib and script resolves the state directory through exactly one
module: `lib/data-dir.js` (also re-exported as `DATA_DIR` by `config.js`).

- Unset → `<repo>/data` — the only directory the bot reads/writes.
- Relative value (e.g. `DATA_DIR=data-live`) → resolved against the repo root.
- Absolute value → used as-is.

A legacy copy of `punisher.db` / `honeypot.db` / `logger.db` /
`private_categories.db` sitting in the **repo root** is never read by the
bot. If one exists and differs from the live copy, boot prints a
`⚠️ [Legacy DB]` warning — report-only: nothing is moved, merged or deleted
automatically. To merge a legacy copy into the live one:

```bash
# 1. stop the bot first (pm2 stop tokyo-bot)
node scripts/migrate-legacy-db.js          # dry-run: sizes, sha256, row counts of both copies
node scripts/migrate-legacy-db.js --apply  # timestamped backups of BOTH copies, then a
                                           # transactional INSERT OR IGNORE merge
                                           # (rows already in data/ always win)
```

The legacy root copy is never deleted by the script — verify the
`*.migrate-backup-*` files and the merged row counts, then remove it by
hand if you're satisfied.

## Owner web dashboard

The dashboard is available at `/dashboard`. Access requires a Discord login
via OAuth (an ID from `OWNER_IDS`); if `DASHBOARD_PASSWORD` is set, a valid
session **or** the password is required.

To use a custom subdomain such as `at-panel.duckdns.org`:

1. Add it in Render → Service → Settings → Custom Domains.
2. Configure the DNS record required by Render (usually a CNAME).
3. Set `DASHBOARD_PUBLIC_URL` to that URL and add
   `{URL}/dashboard/callback` to the Discord app's redirect URIs.
4. Open `https://at-panel.duckdns.org/dashboard` after DNS and TLS finish.

The dashboard includes bot/server status, guild statistics, and full editing
of the welcome, tickets, security and suggestions configuration — all backed
by the same SQLite stores the bot reads at runtime.

After first deploy, Render prints a URL like:
`https://tokyo-bot.onrender.com`

## External keep-alive (mandatory on free tier)

Pick one. Free is enough.

| Service        | URL                  | Notes                                     |
| -------------- | -------------------- | ----------------------------------------- |
| UptimeRobot    | https://uptimerobot.com | Free 50 monitors, 5-min interval       |
| cron-job.org   | https://cron-job.org | Free unlimited cron                       |
| Kaffeine (deprecated) | — | Use one of the above                  |

Recommended: **UptimeRobot HTTP(s) monitor**, interval `5 minutes`.

- Monitor type: `HTTP(s)`
- URL: `https://tokyo-bot.onrender.com/`
- Interval: `5 minutes` (under 15 — Render's idle cap)
- Timeout: `30 seconds`
- Alert contacts: your e-mail

Click *Create monitor* → done. The first ping wakes the service; every
subsequent ping within 15 minutes keeps it awake indefinitely.

## Verifying

1. Open `https://tokyo-bot.onrender.com/health`
   ```json
   {"status":"ok","uptime":42,"bot":"YourBot#1234","guilds":3}
   ```
2. Watch Render logs: you should see `🌐 HTTP Keep-Alive يعمل على المنفذ 3000`
   every time a request lands.

## What survives a redeploy?

Render sets `RENDER_EXTERNAL_URL` automatically. The self-ping loop in
`index.js` will run as long as the env var is present and the server is
bound to its public URL. The external monitor is still the primary
guarantee — the in-process ping is only a safety net if the monitor is
late by a minute.

## ⚠️ State persistence: SQLite is **ephemeral** on free Render

Render free tier has no persistent disk. Every fresh deploy (and the
shared code path that triggers one) starts with an empty `./data/`
directory. **All your SQLite data is wiped** unless you keep it elsewhere.

### How `cogs/backup.js` handles this

The bot runs a daily snapshot routine:

1. **Every 24 h** (and a first time ~2 min after boot), it bundles every
   `.db`, `.sqlite`, `data/welcome_settings.json`, etc. into a single
   **`.abs` snapshot** (custom binary format, brotli-compressed) and DMs
   it to every ID in `OWNER_IDS`.
2. **On boot**, if the state directory is suspiciously small (under 100
   KB total), the bot DMs the owners a `🆕 Fresh start detected`
   embed pointing them to `/import` and `/restart`.

### Commands

| Command        | What it does                                              |
| -------------- | --------------------------------------------------------- |
| `/export`      | Send the current state snapshot to your DMs (manual)     |
| `/import`      | Upload a `.abs` (or legacy `.gz`) snapshot — extracts into `data/` |
| `/restart`     | Re-exits the process; Render spins a fresh instance       |

### Recovery after an outage

1. The bot emails you a DM with the latest snapshot (`at-snapshot-*.abs`).
2. Wait for the bot to finish booting (it will DM a `Fresh start` alert).
3. In a private channel with the bot, run `/import` and attach the
   `.abs` file from your DMs.
4. Run `/restart` — Render deploys a fresh container with the restored data.

If you lose the snapshot (e.g., your DMs were cleared), the previous
deployment's data is gone for good. **Treat the daily DM as the only
source of truth** — archive them somewhere safe.
