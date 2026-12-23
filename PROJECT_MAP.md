# PROJECT_MAP.md — 𝐓𝐨𝐤𝐲𝐨-𝒝𝒪𝒯
> Last updated: 2026-09-20 | Status: CLEAN | Maintainer: iam.alpha

> ⚠️ **تحديث مهم — نظام الأمرين (𝐓𝐨𝐤𝐲𝐨 Hub):** كل ميزات البوت بقت تُفتح من أمرين بس:
> `/tokyo` (للأعضاء) و `/tokyo-admin` (للإدارة والمالك)، عن طريق أزرار Embeds.
> الأوامر القديمة (rank, tickets, security, …) اتشالت من قائمة ديسكورد، لكنها لسه شغّالة داخليًا
> وبتتنفّذ من الأزرار. التفاصيل الكاملة في `TOKYO_HUB.md`.

---

## TECH_STACK

| Layer | Technology | Version |
|-------|-----------|---------|
| Runtime | Node.js | 18+ (ESM) |
| Discord API | discord.js | ^14.26.5 |
| Database | better-sqlite3 | ^12.11.1 |
| Canvas | @napi-rs/canvas | ^1.0.8 |
| HTTP Server | express | ^4.21.2 (keep-alive, health on /) |
| HTTP Client | axios | ^1.7.9 |
| Crypto | crypto-js | ^4.2.0 |
| Env | dotenv | ^16.4.5 |
| Dev | nodemon | ^3.1.0 |

---

## ARCHITECTURE

```
Entry: index.js
├── Bootstrap (auto npm install check)
├── Client creation (6 intents)
├── Cog loader (cogs/*.js → setup(client))
├── Slash command syncer (REST API — uploads ONLY /tokyo + /tokyo-admin, asks Discord to drop the rest)
├── Event routing (InteractionCreate → hub dispatcher + cog routers, MessageCreate)
├── HTTP Keep-Alive server (express → /, prevents Render free-tier sleep)
│
├── Config: config.js ← .env
│
├── Shared Lib:
│   ├── lib/embeds.js        — Embed helper functions (makeEmbed, successEmbed, etc.)
│   ├── lib/logger.js        — Centralized logging (createLogger)
│   ├── lib/db.js            — Database helper (openDb)
│   ├── lib/hub.js           — Hub catalog: HUB_ACTIONS / PANELS / MODALS + MEDIA gating (pure, no dotenv)
│   ├── lib/menu.js          — ALLOWED_COMMAND_NAMES + registration plan + admin gate + help embeds (post-Task E: 212 lines)
│   ├── lib/menu-registry.js — live menuRegistry (cogs register items; hub `reg` buttons dispatch)
│   ├── lib/message-utils.js — pure helpers (Task D): hubCommandHint for unknown-command replies
│   ├── lib/data-dir.js      — THE one data-dir resolver (resolveDataDir/DATA_DIR/ensureDataDir/dataFile + legacy-root boot warning; dotenv-free)
│   └── lib/legacy-db.js     — legacy DB merge core (schema compare + INSERT OR IGNORE transaction) used by scripts/migrate-legacy-db.js
│
├── Docs:
│   ├── PROJECT_MAP.md        — Architecture map (for developers)
│   ├── USER_GUIDE.md         — User guide (for users, Arabic)
│   ├── TOKYO_HUB.md             — Hub reference: /tokyo + /tokyo-admin buttons (post-redesign)
│   ├── docs/REACHABILITY.md  — slash-command reachability audit (REPORT ONLY, 2026-10-28)
│   └── docs/OVERLAP.md       — event-listener overlap audit (REPORT ONLY, 2026-10-28)
│
└── Cogs (Domain-Driven Modules):
    ├── private_categories.js  [~1304 lines] → private_categories.db
    ├── tickets.js             [~1237 lines] → tickets.db
    ├── security.js            [ ~925 lines] → security.db
    ├── punisher.js            [~1024 lines] → punisher.db
    ├── welcome.js             [ ~380 lines] → welcome.db
    ├── logger.js              [ ~134 lines] → logger.db
    ├── backup.js              [ ~473 lines] → /export + /import + /restart + daily DM backup
    ├── roles_manager.js       [ ~137 lines] → data/roles.sqlite
    ├── verification_sync.js   [  77 lines]  → verification_data.db
    └── keep_alive.js          [  40 lines]  → (configurable via env)
    (abridged — the full cog/DB inventory lives in DATABASE_MAP below)
```

---

## SYSTEM_FLOW

```
Discord Gateway ←→ Client (index.js)
    │
    ├── InteractionCreate (slash) → client.slashCommands.get(name).execute()
    │   (only /tokyo + /tokyo-admin live here; typing any other /name replies with the Task D hub hint)
    │
    ├── InteractionCreate (button/modal/select) → TWO routes:
    │   ├── cogs/menu.js:525 hub dispatcher (native listener) — every at:* hub id:
    │   │   nav/back/reg/cmd/modal, owner gating, confirm flow (30s ephemeral ✅/❌),
    │   │   media gating, registry (`reg`) dispatch
    │   ├── index.js:259-304 fan-out → client.listeners('componentInteraction')
    │   │   (NOT a native discord.js event; re-emitted per button/modal/select, with
    │   │   per-listener error isolation; MaxListeners suppression documented in index.js:77):
    │   │   tickets ×11 · punisher:788 · suggestions:455+525 · game_rooms:181+240
    │   │   · game_community:383 · private_voice:285+387 · private_categories:1448
    │   │   · honeypot:336 · verification_sync:77 · media:791
    │   └── native cog routers (own customIds only): security:771 · verification ×4
    │       · welcome:294 · branding:147 · roles_manager:153 · media:1244
    │
    ├── MessageCreate (!prefix) → client.commands.get(name).execute()
    │   └── !check command (built-in)
    │
    ├── GuildMemberAdd → security.js (raid auto-lockdown) + security_phase3.js (bot kick)
    │                    + punisher.js (re-lockdown punished member) + verification.js (DM reminder)
    │                    + verification_sync.js (Unverified role) + welcome.js (deferred while verification gated)
    ├── GuildMemberUpdate → security_phase3.js (zalgo nickname + role tracking) + punisher.js (punish-role restore)
    ├── ChannelCreate/Delete/Update → security.js (anti-nuke audit) + security_phase3.js (protect/restore)
    ├── GuildRoleCreate/Delete/Update → security.js (anti-nuke audit) + security_phase3.js (whitelist protect)
    └── Background intervals:
        ├── punisher: check_punishments (15s) + auto_refresh_logs (5min)
        ├── security: nuke cleanup (15s) + beast mode (5min) + save originals (6h)
        ├── backup: daily DM backup to owners (24h, first run at 2min)
        └── keep_alive: heartbeat (24h, configurable)
```

---

## DATABASE_MAP

> كل الملفات هنا بتتفتح من مكان واحد: `lib/data-dir.js` (`DATA_DIR` — الافتراضي `<repo>/data`). نسخ قديمة في جذر المشروع (`punisher/honeypot/logger/private_categories.db`) مش بتتقرأ خالص — تحذير عند الإقلاع + دمج اختياري بـ `scripts/migrate-legacy-db.js`. وكذلك `welcome_settings.json`: مكانه القياسي بعد التوحيد هو مجلد البيانات — لو نسخة قديمة راجلة في جذر المشروع، الإقلاع بينسخها مرة واحدة لمجلد البيانات (من غير حذف) وبيحذّر لو النسختين مختلفتين.

| File | Module | Tables |
|------|--------|--------|
| `private_categories.db` | private_categories.js | private_categories, private_channels, private_config, private_logs |
| `punisher.db` | punisher.js | punishment_history, punishments, warnings, warnings_log, bot_owners, log_messages, pardon_requests |
| `security.db` | security.js + security_phase3.js | security_config, security_events, security_roles, security_backups, security_channel_snapshots, security_channel_restore, security_bot_whitelist, security_panic, lockdown_meta, lockdown_snapshots, lockdown_overwrites, lockdown_excluded |
| `tickets.sqlite` | tickets.js | tickets_config, tickets, ticket_messages, ticket_participants |
| `suggestions.sqlite` | suggestions.js | suggestions_config, suggestions, suggestion_votes, suggestion_actions |
| `roles.sqlite` | roles_manager.js | whitelist |
| `verification.db` | verification.js | verification_config, verification_attempts |
| `logger.db` | logger.js | log_settings |
| `welcome.db` | welcome.js | welcome_config (current) — legacy `welcome` table: no writer and no reader left (`/state` debug cmd removed in ux/finish Task M) |
| `cmd_channels.db` | command_channel.js | command_channels |
| `honeypot.db` | honeypot.js | honeypot_config, quarantine |
| `leveling.db` | leveling.js | leveling_users, leveling_cooldowns, leveling_auto_roles, leveling_xp_boosts |
| `private_voice.db` | private_voice.js | rooms (a leftover empty `room_mutes` table may exist in old DBs — no longer created or read) |
| `owner.db` | owner-commands.js | owner_actions |

> **Retired:** `security.db.settings` was write-only (its only reader was the legacy web panel) → seeder `cogs/zz_security_config.js` deleted. Every other table above has a live reader.

---

## SLASH_COMMANDS

**Registered with Discord: exactly two commands.** `index.js#syncCommands()` uploads only
`ALLOWED_COMMAND_NAMES = { at, tokyo-admin }` (`lib/menu.js`) and, on boot, asks Discord to drop
everything else (`buildMasterRegistrationPlan()` → `clearAll: true`).

| Command | Module | Permission | Description |
|---------|--------|------------|-------------|
| `/tokyo` | cogs/menu.js | Everyone | Public member hub — 1 core row of 4 buttons (بطاقتي/المتصدرين/غرفة خاصة/اقتراح) + music/quran row only when `MEDIA_ENABLED=true` (stats/ticket/help removed — ticket briefly restored then re-removed by owner request) |
| `/tokyo-admin` | cogs/menu.js | Administrator | Admin hub — 4 section nav buttons (⚙️ systems · 🛡️ security · 👑 owner · 💾 backups), confirm step for risky actions |

Every legacy slash command still lives in `client.slashCommands` (internal map) and runs
**only** through hub buttons/modals (`kind: 'cmd'` / `kind: 'modal'`) or registry items
(`kind: 'reg'`). Typing any other `/name` answers with the Task D hint embed.
The full per-command reachability table (which button/modal reaches what, dead commands,
missing gates) is **`docs/REACHABILITY.md`** (REPORT ONLY, 2026-10-28).

---

## UX_REDESIGN (branch `ux/hub-redesign`, base `cleanup/audit`, 2026-10-28)

| Task | Commit | What |
|------|--------|------|
| A | `84538e8` | BuildRankDisplay shows real level/xp + 👑 Owner/Unlimited badge (661/661) |
| B | `0e5c668` | Public `/tokyo` cleanup: removed verify/welcome/stats panels; `/stats hub` single-embed (676/676) |
| C | `b257ed5` | `/tokyo-admin` restructure: 4 nav panels, ownerOnly visibility, ✅/❌ confirm step (688/688) |
| D | `0adf7aa` | Friendly unknown-command hint (`lib/message-utils.js`) (692/692) |
| E | `0ed253e` | Deleted the dead legacy menu layer from `lib/menu.js` (870→212 lines, 44 exports); tests 692→617 |
| F | `04b0122` | `docs/REACHABILITY.md` — full slash-command reachability audit (REPORT ONLY) |
| G | `36cdac5` | `docs/OVERLAP.md` — event-listener overlap audit (REPORT ONLY) |
| H | *this commit* | Docs updated: TOKYO_HUB.md (already current), PROJECT_MAP.md, USER_GUIDE.md, CHANGES.md |
| I | `a83e102`+`3c9001f`+`0ff3a0e` | Data-dir unification (`lib/data-dir.js`, config.DATA_DIR; 22 cogs + 2 libs + 13 scripts), boot legacy-DB warning (report-only), `scripts/migrate-legacy-db.js` dry-run/--apply merge tool (640/640) |

Full detail per task lives in `CHANGES.md` → "UX redesign (ux/hub-redesign)".

---

## ORPHANS & PENDING

| Item | Status | Action Taken |
|------|--------|--------------|
| `cogs/bootstrap.js` | Orphan — no `setup()` | ✅ DELETED |
| `keep_alive.js` | Broken — placeholder channel ID | ✅ FIXED — configurable via env |
| `node-fetch` | Unused dependency | ✅ REMOVED |
| `@distube/soundcloud` | Unused (no music cogs) | ✅ REMOVED |
| `@distube/youtube` | Deprecated, replaced by @distube/yt-dlp | ✅ REPLACED |
| `@distube/yt-dlp` | Uses system yt-dlp binary via pip | ✅ Installed |
| `@distube/soundcloud` | SoundCloud plugin | ✅ Installed |
| `queue.guild.id` | DisTube v5 Queue has no `.guild` property | ✅ FIXED — use `queue.id` |
| Search queries | YtDlpPlugin has no `searchSong()` | ✅ FIXED — yt-dlp CLI search before play |
| `@distube/yt-dlp` json() | Mixes stdout+stderr | ✅ PATCHED via postinstall script |
| `mediaplex` | Unused | ✅ REMOVED |
| `ytdl-core` | Deprecated | ✅ REMOVED |
| `@napi-rs/canvas` | Unused (welcome.js uses `canvas`) | ✅ REMOVED |
| `fonts/` | Unused — no code loads fonts | ✅ DELETED |
| SQL Injection (C1) | Critical security flaw | ✅ FIXED — whitelist validation |
| `.env` protection | Missing .gitignore | ✅ FIXED — .gitignore created |
| `guild.roles.everyone` | Missing `.id` (punisher + security) | ✅ FIXED |
| Embed helpers duplication | Repeated in 2 files | ✅ EXTRACTED to lib/embeds.js |
| `welcome.js` global listener | Intercepts all interactions | ✅ FIXED — scoped to own IDs |
| `index.js` monkey-patch | Modifies EmbedBuilder.prototype.toJSON | ✅ REMOVED |
| `security.js` unused return | setup() returns unused object | ✅ REMOVED |
| Dual canvas libraries | canvas + @napi-rs/canvas | ✅ FIXED — removed @napi-rs/canvas |
| Footer string artifact | `\n\n` in punisher.js footer | ✅ FIXED |
| Unused imports | readFileSync, EmbedBuilder, ChannelType | ✅ REMOVED |
| `/make_owner` no API permission | Missing setDefaultMemberPermissions | ✅ FIXED — Admin only |
| `/security` no API permission | Missing default_member_permissions | ✅ FIXED — Admin only |
| `/roles` no API permission | Missing setDefaultMemberPermissions | ✅ FIXED — Admin only |
| `@distube/youtube` | Removed, replaced by @distube/yt-dlp | ✅ Replaced |
| `@distube/soundcloud` | Removed, re-added for music.js | ✅ Re-installed |
| music.js + DisTube stack | No music cog in cogs/ — phantom map entries | ✅ Removed from map |
| @napi-rs/canvas | In use (welcome.js image gen) | ℹ️ Map corrected |
| `welcome-canvas.js` background URL | SSRF/LFI — config URL fetched any host / local file | ✅ FIXED — http(s) public hosts + `data:image` only |
| `punisher.js` select/modal handlers | No permission checks (admin actions reachable by ID injection) | ✅ FIXED — admin-only; pardon flows stay user-accessible |
| Maintenance guard (`owner-commands.js`) | Only replied; commands still executed | ✅ FIXED — enforced in the dispatcher (`client.maintenanceGuard`) |
| Dashboard session ids | `Math.random()` + never expired server-side | ✅ FIXED — crypto-random 32-byte ids, 1h TTL + sweep |
| Dashboard state cookie | `'dev-secret'` HMAC fallback (forgeable) | ✅ FIXED — random per-process secret + timing-safe compare |
| Dashboard password guard (`index.js`) | Bypassed by any non-empty `dash_sid=` cookie | ✅ FIXED — validates the session (live check: forged cookie → 401) |
| Boot config writes | `zz_security_config.js` wrote a dead table; `reconcileTickets` force-reset admin ticket config every boot | ✅ FIXED — seeder DELETED; ticket reconcile is now COALESCE-preserve (seeds NULLs, never reverts configured values) |
| Ticket numbering (`tickets-db.js` + `tickets.js`) | TOCTOU: `MAX+1` then async channel create | ✅ FIXED — atomic reservation (IMMEDIATE tx) + finalize/release on failure |
| `verification.js` success log | Printed `undefined` account age | ✅ FIXED — derived from `user.createdAt` |
| `private_categories.js` `guildMemberRemove` | Iterated ALL categories | ✅ FIXED — scoped to tracked private categories |
| `media.js` yt-dlp binary | Hardcoded `yt-dlp.exe` under `process.cwd()` | ✅ FIXED — platform-aware, app-root relative |
| Stale AT ids in 𝐓𝐨𝐤𝐲𝐨 config DBs | `leveling_xp_boosts` (5 rows) + `security_channel_restore` (1 row) | ✅ FIXED — remapped to 𝐓𝐨𝐤𝐲𝐨 ids / dead row removed (backup kept) |
| 4 `scripts/at-*.mjs` setup scripts | Read `TICKET_STAFF_ROLE_ID` (singular) → always used stale fallback | ✅ FIXED — read `TICKET_STAFF_ROLE_IDS`, 𝐓𝐨𝐤𝐲𝐨 Executive fallback |
| `leveling_xp_boosts` role `1558925229118456049` | Unknown origin (not AT/𝐓𝐨𝐤𝐲𝐨), inert | ⏳ PENDING — reported, left intact |
| Panel welcome/security saves | Read/write dead legacy tables (`welcome`, `settings`) → silent no-ops | ✅ RESOLVED — legacy web panel retired (deleted) |
| Legacy admin web panel (`/panel` route → `cogs/panel.js`) | Mounted live but unusable: writes phantom `ticket_config`, write-only `settings`, and `logs`/`verifications`/`whitelist` that don't exist; separate password, no session, no cookie expiry, open `/logout`, redirect-to-self login loop | ✅ RETIRED — `cogs/panel.js` + `test/panel.test.js` + `scripts/create-panel-hash.js` deleted; `/dashboard` is the single admin surface |
| `cogs/example.js` placeholder cog | Shipped `/ping` (not in `ALLOWED_COMMAND_NAMES`) → unreachable; no test or reader | ✅ DELETED |
| Dashboard ticket edits reverted on restart | `reconcileTickets` used `ON CONFLICT DO UPDATE`, resetting `log_channel_id`/`staff_role_id` (both dashboard fields) from env on every boot | ✅ FIXED — COALESCE-preserve |
| Daily retention purge wiped config/state tables (`security_phase3.js` `purgeAllDatabases`) | Auto-discovered *every* table with `created_at` and deleted rows >90d, including `security_bot_whitelist`, `private_categories`, `private_voice.rooms`, `lockdown_meta`/`lockdown_excluded`, `security_channel_restore`, honeypot `quarantine` (a row == active quarantine) and `pardon_requests` (a row == pending request) → silent config loss / released members on a schedule | ✅ FIXED — restricted to `PURGEABLE_TABLES` (audit/event tables only) |
| Unused import `purgeOldSecurityData` in `security_phase3.js` | Imported, never called (the lib function is still unit-tested on its own) | ✅ REMOVED |
| Path escape in `/import` legacy `.gz` branch (`backup.js`) | Segments were split on `__` only, so an attacker-controlled attachment name like `../../../evil.db` stayed ONE segment, passed the `s === '..'` guard and `join(BASE, …)` wrote outside the state dir (owner-gated, so a trojaned backup file / social-engineering vector) | ✅ FIXED — split on `__|[\\/]` so `..` becomes its own segment and is rejected |
| `cogs/command_channel.js` debug cmds (`/state`, `/press`) | Unreachable — `ALLOWED_COMMAND_NAMES` only allows `/tokyo` + `/tokyo-admin`; `/press` additionally proxied every permission check to `true` (bypass tool) | ✅ RESOLVED (ux/finish Task M) — both deleted; `setcommandchannel`/`unsetcommandchannel` stay (now hub buttons — Task L). Note: `echoToCommandChannel()` is still defined but never called (inert, kept) |
| Legacy `welcome` table in `welcome.db` | No writer left (panel removed); the `/state` cmd that read it was removed (ux/finish Task M) | ✅ RESOLVED — table is now fully orphaned (read-only legacy); candidate for a future cleanup decision |
| Support role `1552258827791900772` (Helper) | Not present in the guild → boot warns `[Defaults] missing Discord objects: support role 3` | ⏳ PENDING — data drift: fix the id in `SUPPORT_ROLE_IDS` or recreate the role |
| `_migration_backup/` (16 tracked files: 14 stale cog copies + 2 game-room JSONs) | Proven dead weight — nothing imports it, every copy differs from the live cog (it even still holds the M14-deleted `zz_security_config.js`), no secrets found | ⏳ PENDING — pre-migration snapshot; safe to delete? |
| 10 zero-reference exports (dead-export audit): `setDbHandle`, `getDb`, `COLOR_DARK`, `setLogLevel`, `getPublicAction`, `getAdminAction`, `getGuildQueue`, `disposeGuildQueue`, `listRoleSnapshots`, `listBotWhitelist` | Provably dead — no code, test or script file references them. (The audit's 11th name, `purgeOldSecurityData`, is **kept**: `test/security-phase3.test.js` still calls the lib function directly.) Imports/state that only these kept alive were removed too (`lib/db.js` imports + `getDb`; `lib/logger.js` `setLogLevel` + `let→const minLevel`) | ✅ DELETED |
| 9 orphaned `reg.register()` registry items + unreachable `/panic` (registry audit) | A registry item is reachable only when a `HUB_ACTIONS` target names its `button.customId` — `registry.dispatch` has exactly one caller, the admin-gated hub `reg` case (`cogs/menu.js:234`), and no `componentInteraction`/`startsWith` path dispatches raw registry ids. The 9 (named by no hub action **and** rendered by no reachable handler): `verify:embed:send`, `verify:config:view`, `ticket:panel:send`, `ticket:config:view`, `welcome:test:open`, `security:config:view`, `security:backups:delete`, `punisher:make-owner:open`, `feature:ticket` (a stub returning `{ok:true}`); likewise `security_phase3.js`'s `/panic` (registered but named by neither `HUB_ACTIONS` nor `ALLOWED_COMMAND_NAMES`). All were inert; nothing user-visible broke (tickets still open via the `public_tickets` select, config via each `*:config:open`) | ✅ DELETED — the 9 blocks + `/panic` removed, with the now-dead code they alone kept alive: the `punisher:make-owner:modal` and `security:backups:delete:modal` listeners, `smartLockStatus`, the `getBackup`/`deleteBackup`/`buildPanelEmbed`/`buildPanelSelectMenu`/`SlashCommandBuilder` imports, and 4 obsolete test cases; 650/650 tests |

---

## KNOWN_ISSUES (RESOLVED)

1. **C1** — `security.js` SQL injection → ✅ Fixed with whitelist validation
2. **C2** — `guild.roles.everyone` missing `.id` → ✅ Fixed in punisher.js + security.js
3. **C3** — `.env` unprotected → ✅ Fixed with .gitignore
4. **M1** — `keep_alive.js` placeholder → ✅ Fixed, configurable via env
5. **M2** — `bootstrap.js` misplaced → ✅ Deleted
6. **M3** — `security.js` unused return → ✅ Removed
7. **M4** — `welcome.js` global listener → ✅ Scoped to own customIds
8. **M5** — `index.js` monkey-patch → ✅ Removed
9. **M6** — Dual canvas → ✅ Removed @napi-rs/canvas
10. **M7** — DB files scattered → ℹ️ Each cog owns its DB (by design); lib/db.js available for new modules
11. **M8** — Duplicate embed helpers → ✅ Extracted to lib/embeds.js
12. **M9** — Footer string artifacts → ✅ Fixed
13. **M10** — Unused npm dependencies → ✅ Removed 7 packages
14. **M11** — Unused imports → ✅ Removed (readFileSync, EmbedBuilder, ChannelType)
15. **M12** — fonts/ directory unused → ✅ Deleted

### Security & robustness (surgical audit batch, 2026-10-16)

16. **C4** — Dashboard state cookie used a literal `'dev-secret'` HMAC key → ✅ Random per-process secret + timing-safe compare
17. **C5** — Dashboard sessions: `Math.random()` ids, no server-side expiry → ✅ `crypto.randomBytes(32)` ids, 1h TTL + sweep
18. **C6** — Dashboard password guard accepted *any* `dash_sid=` cookie → ✅ Validates the session (live: forged cookie → 401)
19. **H1** — Ticket numbering TOCTOU (`MAX+1` then async channel create) → ✅ Atomic reservation + finalize/release
20. **H2** — Boot reconcilers overwrote admin config → ✅ Seed-only (`INSERT OR IGNORE` / `DO NOTHING`)
21. **H3** — Punisher select/modal handlers had no permission checks → ✅ Admin-only (pardon flows still user-accessible)
22. **H4** — Maintenance mode blocked nothing (listener only replied) → ✅ Enforced in the dispatcher before `execute()`
23. **H5** — Welcome background URL was an SSRF/LFI vector → ✅ http(s) public hosts + `data:image` only
24. **H6** — Verification success log showed `undefined` age → ✅ Derived from `user.createdAt`
25. **H7** — `guildMemberRemove` rewrote overwrites on every category → ✅ Scoped to tracked private categories
26. **H8** — yt-dlp path hardcoded to `yt-dlp.exe` under `process.cwd()` → ✅ Platform-aware, app-root relative

### Medium/Low sweep — dead code & boot regression (2026-10-16)

27. **M13** — Legacy duplicate admin web panel (`/panel` → `cogs/panel.js`) was mounted but unusable: phantom `ticket_config`, write-only `settings`, non-existent `logs`/`verifications`/`whitelist`, a second password, no session and no cookie expiry → ✅ Retired (deleted; `/dashboard` is the single admin surface)
28. **M14** — Dead seeder `cogs/zz_security_config.js` wrote the `settings` table, which has zero readers → ✅ Deleted (table also removed from DATABASE_MAP)
29. **M15** — `reconcileTickets` reset `log_channel_id`/`staff_role_id` (both dashboard-editable) from env on every boot, silently reverting admin ticket config → ✅ COALESCE-preserve: seeds `NULL`s, never overwrites a configured value
30. **M16** — Production placeholder cog `cogs/example.js` registered an unreachable `/ping` → ✅ Deleted
31. **M17** — The daily 90-day retention job (`purgeAllDatabases`) auto-discovered *every* table with a `created_at` column and deleted rows past 90 days, including config/state tables (`security_bot_whitelist`, `private_categories`, `private_voice.rooms`, `lockdown_meta`, honeypot `quarantine` where a row == an active quarantine, `pardon_requests`) → ✅ Restricted to an explicit `PURGEABLE_TABLES` audit allowlist
32. **M18** — `/import`'s legacy `.gz` branch split the attachment name on `__` only, so `../../../evil.db` was a single segment that defeated the `..` guard and wrote outside the state dir → ✅ Split on `__|[\\/]`
33. **M19** — The `DASHBOARD_PASSWORD` guard in `index.js` wrapped the *entire* `/dashboard` path, including `/login` and `/callback`. `/callback` is Discord's fixed redirect target and can never carry `?key=`, so **setting `DASHBOARD_PASSWORD` made the dashboard unloginable** (every OAuth attempt died on a `401`, even though the 401 text advertises "login via Discord") → ✅ `/login` and `/callback` now pass through the guard; neither exposes data (`/callback` still rejects any request whose signed `dash_state` cookie doesn't match, and the session it mints is limited to guilds where that user is an admin). Verified live: `/dashboard` → 401, `?key=` → 200, `/login` → 500 `clientId is required` (router reached), `/callback` → 400 `invalid state` (router reached)
34. **M20** — Docs/boot messages described a second HTTP server that no longer exists: `DEPLOY_RENDER.md` claimed `cogs/at_community.js` "may grab the same `PORT` for the OAuth callback" (it is a 5-line no-op; `/dashboard/callback` is served by the very same Express app in `index.js`), and the `index.js` startup + `EADDRINUSE` messages repeated the claim. The cog inventory also still listed `at_community.js` at ~777 lines and the already-deleted `example.js` → ✅ Docs, inventory line counts, and boot messages now match reality (no `at_community.db` exists on disk)
35. **M21** — `private_voice.js`: (a) the limit select applied `Number(values[0])` with no validation, so a forged client value rendered "limit set to **NaN members**" while `setUserLimit` failed silently → ✅ Value is now checked against `LIMIT_OPTIONS`; (b) the entire "mute guests" machinery was unreachable after that button was removed at the owner's request (`trackMuted` had **zero** call sites, so `roomMuted`, the `room_mutes` table, `restoreMutes`, `unmuteTrackedInRoom` and three `voiceStateUpdate` branches could never execute) → ✅ Removed ~120 dead lines; legacy `pv_mute`/`pv_unmute` buttons on old DMs now get the friendly default reply instead of "interaction failed"
36. **M22** — `private_categories.js`: (a) `handleResetCategory` (deletes every channel in the category) and `handleSetLogChannel` (writes guild config) had **no** Administrator check while every sibling admin handler enforced one → ✅ both now check; (b) `buildResetCatSelectMenu` offered *every* category in the guild, so an admin picking the wrong row (Tickets, Staff…) had all of its channels deleted → ✅ the menu now lists only registered private categories and `handleResetCategory` refuses anything that is not one; (c) the "track child channels" loop ran three times → ✅ one; (d) dead hub-migration leftovers removed — the unreachable `/panel`/`/admin` command objects (the `shouldKeepCommand` allow-list only permits `𝐓𝐨𝐤𝐲𝐨`/`tokyo-admin`, so they were never registered) and their `client.slashCommands.set()` calls, which broke the rule six registry tests assert; `buildMainPanelView`, the now-unused `SlashCommandBuilder` import and an unused `childIds` local went with them
37. **M23** — `tickets.js`: the two state-changing *submit* handlers trusted the opener instead of re-verifying — `ticket_close_modal` ran `performClose` with no check, and `ticket_transfer_select` ran `transferTicketClaim` with no check, while the sibling reopen handler *does* re-verify (`isOwner || checkStaff`, line 1154) → ✅ Both now re-verify (`isOwner || checkStaff` before closing, `checkStaff` before transferring). The openers were already gated and ephemeral, so this is defense-in-depth restoring the file's own convention, not an exploitable hole
38. **M24** — `zzz_server_defaults.js` `reconcilePrivateCategories`: the boot reconciler upserted `private_config.log_channel_id` unconditionally (`SET log_channel_id = excluded.log_channel_id`) while `SECURITY_LOG_CHANNEL_ID` always resolves (env or hardcoded `1560463484666249216`) → every restart silently reverted the log channel an admin set from the `/tokyo` panel (`handleSetLogChannel`) — the exact defect M15 fixed one function earlier in the same file → ✅ COALESCE-preserves the stored value, seeds on first boot only. Verified behaviorally: sentinel `999999999999999999` written into `private_config` survived a full boot (pre-fix it came back as `1560463484666249216`); 654/654 tests; boot 31 cogs / 0 failed, `/health` ok. `welcome_defaults.js` audited in the same pass — already correct (seed-if-missing, fill-only-NULL); `reconcileCommandChannel` has the same upsert shape but its table is the inert command_channel feature (⏳ PENDING #1)
39. **M25** — `punisher.js`: the punishment-status panel rendered **unbounded** user history into Discord-limited payloads, so the whole panel (and the pardon-request flow behind it) hard-failed with an API 400 at plausible data sizes — (a) `refreshLogs` added one embed **field** per active punishment (Discord caps embeds at **25 fields** → 26+ active punishments broke the log message entirely) → now `LIMIT 25`; (b) `puns` (all active punishments of a member) fed one field as `count × (63 + reason)` chars with **no cap** (modal reason inputs had **no `setMaxLength`**, so a paragraph could reach 4000 chars — a single long reason overflowed the 1024-char field limit) → field now `slice(0, 5)` entries + reason `slice(0, 120)`; (c) the pardon select and the owner "remove specific punishment" select mapped one option per DB row with no cap (**>25 options** = API 400) → both `slice(0, 25)`; (d) history field (LIMIT 5) reason `slice(0, 150)`; guild-list reason `slice(0, 300)`; warn-log and pardon-embed single values `slice(0, 1000)`; (e) root hygiene — punish/warn modal reason inputs now `setMaxLength(500)`, matching the pardon modal that already had it. Display-side truncation is the authoritative fix (existing DB rows can hold pre-cap long reasons). Audited in the same sweep: `tickets.js` transfer select (`slice(0, 25)` ✓), `private_categories` selects (`slice(0, 25)` + 100-char labels ✓), `punisher.js:407` pardon list (`LIMIT 3` ✓); `planMenuHandler`/`modalIdFor` etc. are test-only (part of the dead-export audit row in ORPHANS & PENDING). 654/654 tests; `node --check` clean; boot 31 cogs / 0 failed, `/health` ok, stderr empty
40. **M26** — `logger.js` `onMessageDelete`: the delete-log description appended one line per attachment (`• name — url`; signed CDN URLs are ≈200-240 chars each) onto a base of ~1150 (author + channel + content sliced to 1000) with no cap → a deleted message carrying 10 long-named attachments could exceed the 4096-char description limit and the whole log entry was lost to an API 400. The joined attachment block is now sliced to 2900 (total ≤ ~4025 ✓). Audited: the only such site in the codebase. 654/654 tests; `node --check` clean; boot 31 cogs / 0 failed, `/health` ok, stderr empty
41. **M27** — `leveling.js` `leaderboard`: the handler awaited `Promise.all` over up to 25 **uncached** `client.users.fetch()` calls (discord.js v14 `fetch` always hits the API) **before** its first acknowledgement, so the public "المتصدرين" button in the `/tokyo` panel could miss Discord's 3-second window and fail with "interaction failed" (worst under rate limiting). It now runs `await interaction.deferReply()` first — the hub proxy routes the later `reply` to `editReply` and its `deferReply` shim no-ops if the interaction was already acknowledged, so visibility is unchanged. Audited the same class in the rest of the bot: `stats.js:83` (server stats) and the `tickets.js` transfer flow each do a **single bulk** `guild.members.fetch()` before acknowledging (1 request, ~0.3-0.8s, within budget) and were left as is — deferring them would also have changed the ephemeral visibility of their replies; all other handlers (security/verification/roles_manager/backup/owner-commands/leveling rank) acknowledge early or open a modal (itself an ack). 654/654 tests; boot 31 cogs / 0 failed, `/health` ok, stderr empty
42. **M28** — Dead-code removal (owner-approved). (a) **9 unreachable registry items** — `verify:embed:send`, `verify:config:view`, `ticket:panel:send`, `ticket:config:view`, `welcome:test:open`, `security:config:view`, `security:backups:delete`, `punisher:make-owner:open`, `feature:ticket` — were named by no `HUB_ACTIONS` target **and** rendered by no reachable handler, so `registry.dispatch` (its only caller is the admin-gated hub `reg` case, `cogs/menu.js:234`) could never reach them; the `/panic` slash command was likewise named by neither `HUB_ACTIONS` nor `ALLOWED_COMMAND_NAMES`. Deleted all 10, plus the code they alone kept alive: the `punisher:make-owner:modal` and `security:backups:delete:modal` listeners, `smartLockStatus`, and the `getBackup`/`deleteBackup`/`buildPanelEmbed`/`buildPanelSelectMenu`/`SlashCommandBuilder` imports. (b) **10 zero-reference exports** — `setDbHandle`, `getDb`, `COLOR_DARK`, `setLogLevel`, `getPublicAction`, `getAdminAction`, `getGuildQueue`, `disposeGuildQueue`, `listRoleSnapshots`, `listBotWhitelist` — removed with the imports/state only they kept alive (`lib/db.js`; `lib/logger.js` `let→const minLevel`). The audit's 11th name, `purgeOldSecurityData`, was **kept** — `test/security-phase3.test.js` still calls it. (c) 4 obsolete test cases that asserted the removed registry items were deleted. Verified: 650/650 tests, `node --check` clean on every edited file, bot boots 31 cogs / 0 failed

---

## CLEAN_STATE

```
✅ 640/640 unit tests pass (npm test) — chain: 661 → 676 → 688 → 692 after Tasks A–D,
   692 → 617 after Task E (−76 old menu-layer tests, +1 consolidated file),
   617 → 640 after Task I (+7 data-dir +6 legacy-warning +10 legacy-db tests)
✅ Bot boots clean — 31 cogs loaded / 0 failed, empty stderr, /health {"status":"ok"}
✅ All edited files pass node --check
✅ 0 TODO/FIXME/PLACEHOLDER in source code
✅ 0 unused imports across all files
✅ Dead/duplicate modules removed (bootstrap, example, panel, zz_security_config, legacy menu layer)
⚠️ 5 PENDING items (see ORPHANS & PENDING): inert command_channel feature; legacy `welcome` table; missing Helper role id; stale `_migration_backup/` snapshot; inert `leveling_xp_boosts` role
✅ .gitignore protecting secrets + DB files
✅ SQL injection patched
✅ All shared libs created (embeds, logger, db)
✅ HTTP Keep-Alive server (express → / — prevents Render free-tier sleep)
✅ Backup system (cogs/backup.js — /export + /import + /restart + daily DM backup to owners)
✅ Permission audit complete (all admin commands restricted at API level)
✅ Dashboard auth hardened (crypto sessions + HMAC-signed OAuth state cookie; the password gate no longer blocks /login and /callback)
✅ PROJECT_MAP.md is current
```

### FUTURE_IMPROVEMENTS (optional, not blocking)
- Migrate cogs from `console.log` to `lib/logger.js` (structured logging)
- External pinger (e.g. UptimeRobot, ~5min) on the Render URL to guarantee zero spin-down
- Attach a Render disk (paid) if durable DB storage is needed without relying on DM backups
