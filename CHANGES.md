# Tokyo Bot — Cleanup/Audit Results

Branch: `cleanup/audit` · Date: 2026-10-27
Scope: security, bug fixes, performance, dead-code removal, dependency slimming, hardening — **without changing user-visible behavior**.

---

## Baseline

- Branch created from `master` at commit `80c8c77` (all AO→AT rebrand WIP committed first, 125 files).

## Task 1 — Security (report-only)

**Commit `87ff651`** — *security(task1): untrack _migration_backup ...*

Findings & actions:

- `.env` **is** in `.gitignore` (and `data/`, `*.db`, `*.db-{shm,wal}`, `*.sqlite*`, `*.log` too). It was never committed:
  - `git log --all -- .env` → empty (no commit ever touched a repo-root `.env`).
  - `git log --all -S'DISCORD_TOKEN='` hits (`19bd3b4`, `62622e5`) were inspected directly — every `DISCORD_TOKEN=` line found in history is a **placeholder or code reference** only (e.g. `DISCORD_TOKEN=توكنك_هنا` in `.env.example`, `process.env.DISCORD_TOKEN` code lines, `"DISCORD_TOKEN": "YOUR_DISCORD_TOKEN"` in render.yaml / docs). **No real token exists in git history.**
  - `DASHBOARD_PASSWORD` never appears in history at all.
- `_migration_backup/` was git-tracked and contains an old `.env` copy **on disk** (never tracked by git itself). Action: `git rm -r --cached _migration_backup` + `_preview/`, and `.gitignore` extended with `_migration_backup/`, `_preview/`, `tmp-panel-test/`, `opencode_clean.json`. Verified: **0** scratch files remain tracked.

> ⚠️ **Owner manual steps (security):**
> 1. **Reset the Discord bot token** (Developer Portal → Bot → Reset Token), then update `.env` locally (we never read/edit `.env`). Old tokens should be presumed recoverable from any local copy of this folder/backups created before today (they contain `.env`).
> 2. **Reset `DASHBOARD_PASSWORD`** to a new strong value (it was exposed in the old local `.env` copies).
> 3. Any archives created before today (`*_BACKUP*`, `*_CODE-ONLY*`) contain `.env` — keep them private.

## Task 2 — Bug fixes

### 2a — `closeAll()` closes nothing (Commit `cfcd5e9`)

- **Verified**: `lib/db.js` held an `instances` Map that nothing ever populated (`openDb` in `lib/db-common.js` never registered handles) → `gracefulShutdown`'s `closeAll()` call was a no-op → WAL files grow unbounded on long shutdown-less runs (pattern reported by owner: `*.db-wal` several times larger than the main DB).
- **Fix**: `lib/db-common.js` now exports `liveHandles` (Set); every **non-readonly** handle opened via `openDb` is registered. `lib/db.js` `closeAll()` now: `PRAGMA wal_checkpoint(TRUNCATE)` → `close()` per handle (each in its own try/catch), clearing the set. `index.js` `gracefulShutdown` call site unchanged.
- **Test**: `test/db-close-all.test.js` (3 tests): registration only for writable handles; checkpoint/close/data-intact after closeAll; tolerant to already-dead handles + repeat calls. Targeted run: `9/9 pass` (incl. existing `db-common.test.js`).

### 2b — Mention-slash fake message destroyed the prototype (Commit `6f24e11`)

- **Verified**: `index.js` `handleMentionedSlash` built `fakeMessage = { ...message, content }` at **two** sites. Spreading a discord.js `Message` keeps only own properties → prototype getters/methods (`guild`, `member`, `channel`, `reply`, `mentions`…) become `undefined` → mention-based slash commands could not work.
- **Fix**: new `lib/message-utils.js` exports `cloneWithContent(message, content)` = `Object.create(message, { content: { value, writable, enumerable, configurable } })` — preserves the full prototype chain, shadows only `content`. Both sites now use it. Public exports unchanged.
- **Test**: `test/message-utils.test.js` (3 tests) with a minimal mock class mirroring discord.js structure (own `content`, prototype getters/methods): clone keeps `guild/member/channel/reply/mentions`, `instanceof` holds, original untouched; spreadsheet-bug documented contrast test; plain-object acceptance. Targeted run: `3/3 pass`.

### 2c — `uncaughtException` swallowed fatal errors (Commit `a692fc2`)

- **Verified**: handler only logged and returned → process kept running in possibly-corrupt state.
- **Fix**: handler now logs the full stack, calls `gracefulShutdown('uncaughtException', 1)` (closes HTTP server, destroys client, checkpoints+closes all DBs), then hard-exits after a fallback timer. `gracefulShutdown(signal)` gained an `exitCode = 0` parameter (SIGINT/SIGTERM behavior unchanged: exit 0 after same 1200 ms grace). Edge-case hardening: the upstream `.unref()` pattern was dropped for the final fallback timer after an experiment showed an `.unref()`'d exit timer never fires if the event loop drains during shutdown — the fallback is now a live (non-unref'd) 2000 ms timer that guarantees exit code 1 in all cases. Verified via child-process harness: exits 1 both with a live loop and a drained loop.
- **Note for owner**: pm2 will now auto-restart the bot after a fatal error (previously it could hang indefinitely in a broken state). `unhandledRejection` remains log-only as requested.
- Full `npm test` gate run after this task (see Test results).

## Task 3 — Performance

### 3a — Presence intent removed (Commit `b199123`)
- Grep across every extension (`js/mjs/cjs/ts/html/json/yaml/yml`) for `.presence`, `presenceUpdate`, `presences`: **one** hit only — `cogs/branding.js` `client.user?.presence?.status` (the bot's **own** presence on the stats card, which never needed the intent; it's cached locally from READY + local `setPresence` calls).
- `GatewayIntentBits.GuildPresences` removed from `index.js` intents. Owner can now also disable **Presence Intent** in the Developer Portal.

### 3b — leveling XP handler (Commit `527ecb8`)
- `messageCreate` boost lookup now uses `message.member ?? await fetch(...)` (member comes pre-populated with the GuildMembers intent) → no per-message REST fetch.
- The level-up role loop fetched the member **once per crossed role** → hoisted to a single fetch before the loop.

### 3c — tickets transcript gate (Commit `1f5c89f`)
- The bottom `messageCreate` handler ran `getTicketByChannel` (SQLite) for **every message in every channel**. Now gated by an in-memory `openTicketChannels` Set:
  - seeded from the DB in `setup` via new `lib/tickets-db.js` export `listOpenTicketChannels()` (excludes `pending:` reservations);
  - **add**: both create paths (normal ticket + appeal) right after `finalizeTicketChannel`;
  - **delete**: `performClose`, the dead-channel sweep (`closeDeadChannelTickets`), manual channel deletion (`channelDelete` auto-close);
  - **re-add**: reopen button path;
  - handler: `if (!openTicketChannels.has(message.channel.id)) return;` — behavior identical (transcripts still recorded; the DB lookup still runs for ticket channels to keep the exact previous semantics).

### 3d — full-roster fetches (Commit `84d9b36`)
- `/stats server`: reads `guild.members.cache` directly; one-time `guild.members.fetch()` fallback only when `cache.size < guild.memberCount`. Displayed total remains `guild.memberCount` (unchanged — `summarizeGuild` already used it).
- Ticket **transfer select**: candidate list built from staff roles' `role.members` + cached members holding Administrator (union, deduped), with the same cache-incomplete fetch fallback. Error/empty messages unchanged.

### 3e — branding MessageCreate (Commit `613d802`)
- First line of the listener: `if (message.author.id !== client.user.id) return;` — the cog only ever needed the bot's own panel messages. Feature kept.

### 3f — commands sync cache (Commit `1043e7f`)
- Previously every boot wiped global commands + re-PUT the guild commands (REST x2 boot cost).
- Now: `sha256` hash over `{ mode, guildId, clientId, commands JSON }` stored in `DATA_DIR/commands-hash.txt`; unchanged → REST calls skipped entirely with a log. Hash written **only after a successful PUT**; missing/unwritable file → normal sync. Hash includes the application id, so a token reset forces a full re-sync. 429 retry logic untouched.

### 3g — background timers `.unref()` (Commit `3e1a417`)
- `cogs/keep_alive.js` heartbeat interval, the daily-backup interval inside `cogs/backup.js`'s setTimeout, and the module-level cleanup interval in `lib/welcome-canvas.js` now `.unref()`'d.

> **Suite-hang bug found & fixed during this task** — this was the cause of the "hangs": `lib/welcome-canvas.js` exported a **module-level `setInterval(..., 60s)` without `.unref()`**, imported by `test/welcome-canvas.test.js` and transitively by `test/welcome-registry.test.js` (through `cogs/welcome.js`). The runner's worker never exited (observed: one file still "running" after 425 s; the earlier 15-minute run never finished for the same reason). Fixed **at the source** (3g). No tests deleted or skipped.
>
> **Second real bug found & fixed while diagnosing** — **Commit `a3f05e0`**: `lib/welcome-db.js` kept a **module-level config cache keyed by guild_id only**, so rows could leak across **different DB handles** (`test/welcome-db.test.js` failures: image_enabled/image_url/update tests read stale rows from another in-memory DB). Every write now clears the whole cache — zero API changes, behavior identical for the single-handle production flow.


## Task 4 — Dead code removal (Commit `e24a164`)

Every deletion was grep-verified across `cogs/`, `lib/`, `scripts/`, `test/`, `package.json`, `render.yaml`, and all `*.md` docs:

| Deleted | Grep evidence |
|---|---|
| `quran_radio-main/` (90 files, vendored Quran radio project) | All matches were **self-contained inside the folder** (its own package.json/README/src). Zero references from the bot. |
| `cogs/zz_branding_override.js` | Zero references repo-wide (code, tests, docs). Also: its OLD_TITLE and NEW_TITLE template strings are identical — it did nothing but proxy-wrap. |
| `cogs/private_voice.js.bak2` | Zero references (PROJECT_MAP references `private_voice.js`, the live cog — not the .bak). |
| Root `punisher.db` | *Every* code path opens `join(dataDir, 'punisher.db')` (`cogs/punisher.js` L37, `cogs/tickets.js` L124). Only command in the repo pointing to the **root** file. |
| `pkg-files.txt`, `opencode_clean.json`, `bot-run.log`, `bot-run.err.log` | Zero functional references (`USER_GUIDE.md` only mentions the *name* of the run log as instruction text; gitignore already covered them). |
| `_migration_backup/`, `_preview/`, `tmp-panel-test/` | Untracked in Task 1 already; PROJECT_MAP.md line 200 *itself* asked "safe to delete?" for `_migration_backup/` — deletion resolves that PENDING item. |
| 78 one-off `scripts/_*` files + their JSON state (`_remap*.json`, `_copy_state.json`) | Zero references from the 20 kept setup scripts, from `package.json`/`render.yaml`, or from any doc. All non-underscore setup scripts kept (20 files). |
| `cogs/a_punisher_channel_alias.js` | Zero references anywhere. The monkey-patch (`guild.channels.cache.find` → alias `punisher_logs` → real channel by `PUNISHER_LOG_CHANNEL_ID`) is now a **30-line vanilla resolution** in `cogs/punisher.js`: `getOrCreateChannel('punisher_logs')` first tries `getMainLogChannel()` (the env/channel-ID path it already had), then falls back to the pre-existing name lookup/creation chain. `getMainLogChannel` (used by all actual logging) was **already ID-first** — the alias was prophylactic only. Punisher tests green. |

**Kept after verification (rule 3):**
- `cogs/at_community.js` — true 5-line no-op, **referenced** in `DEPLOY_RENDER.md`, `PROJECT_MAP.md` (inventory) and an `index.js` comment — kept during the audit per the hard rule, then **deleted with owner approval** in commit `447311e` together with the two live doc mentions and the code-comment reference. The `PROJECT_MAP.md` history entry (M20) was deliberately left untouched: it describes the repository's *past* state and stays accurate.
- `me.png` — kept (referenced by `cogs/welcome_defaults.js`, `resolveLocalBackground`, and `test/welcome-canvas.test.js`). **Recompressed 2103.7 KB → 172.8 KB** at the same 2129×738 dimensions (JPEG q70 via System.Drawing; `@napi-rs/canvas loadImage()` verified to decode it: `2129x738 OK` — content is JPEG bytes in a `.png` name, both consumers sniff the bytes).

## Task 5 — Dependencies (Commit `2f0c4ed`)

- `axios`, `crypto-js` — repo-wide import grep (js/mjs/cjs, all folders): **zero** → removed from `dependencies`; `package-lock.json` regenerated with `npm install --package-lock-only`. Locked root now: required `[@napi-rs/canvas, better-sqlite3, discord.js, dotenv, express]` + optional `[@discordjs/voice, @distube/soundcloud, @distube/yt-dlp, distube, ffmpeg-static]`.
- Media stack (`distube`, `@distube/soundcloud`, `@distube/yt-dlp`, `@discordjs/voice`, `ffmpeg-static`) — only imported by `cogs/media.js` (verified: `@discordjs/voice` has **zero direct imports** even there; it's distube's internal dependency). Moved to **`optionalDependencies`**.
  - `MEDIA_ENABLED` gate untouched: `loadCogs()` skips `media.js` entirely when `MEDIA_ENABLED != 'true'` (`⏭️ skipped` log) — missing optional packages then have zero effect and stay installed/skipped silently for fresh installs.
  - Graceful failure kept + improved: if the owner later enables media without the packages, the cog import fails inside the per-cog try/catch (bot keeps running) and now logs a **clear hint** about optional media packages.
  - Owner note: if media is never needed, the five optionalDependencies can be removed outright for a much smaller `node_modules` (`ffmpeg-static` alone is ~80 MB).

## Task 6 — Small hardening (Commit `d32d58a`)

- The hardcoded fallback Guild ID `'1558922310252109856'` appeared in **8 cogs** (the 9th instance lived in the deleted `a_punisher_channel_alias.js`): `branding.js`, `honeypot.js`, `levels_logs.js`, `logger.js`, `roles_access.js`, `verification_sync.js`, `zzz_server_defaults.js`, `welcome_defaults.js`.
- All now `import { GUILD_ID } from '../config.js'` (`logger.js` keeps its `TARGET_GUILD_ID` name via an aliased import). `config.js` exports `GUILD_ID = process.env.GUILD_ID ? trim : null` — **no new fallback invented** (post-change grep: 0 hits in cogs).
- Missing `GUILD_ID` now logs a clear warning and skips that cog's guild-specific setup — including the two cogs that seeded at **module scope** (`roles_access` whitelist insert and `logger` default log-channel seed, both now guarded).
- `.env.example` already lists `GUILD_ID=` ✓ (no new env vars were introduced by any task; `PUNISHER_LOG_CHANNEL_ID` was already documented/exported).

## Test results

| Run | Result |
|---|---|
| Before audit (prior sessions) | full `npm test` **never completed** — hung (later diagnosed: not slow, genuinely blocked) |
| During Task 2 (foreground attempt) | timed out at 15 min ✗ — motivated the investigation below |
| Diagnosis (Task 3) | `node --test --test-reporter=spec --test-timeout=60000` identified the two resident workers: `test/welcome-canvas.test.js` + `test/welcome-registry.test.js` (425 s and growing) → root cause `lib/welcome-canvas.js` module-level `setInterval` without `.unref()` (commit `3e1a417`, part of 3g) |
| After 3g fix (full suite) | **661/661 pass, exit 0, ~62 s** ✓ (Task 2 gate) |
| After Task 3 (full suite) | **661/661 pass, exit 0, ~62 s** ✓ |
| After Task 6 (full suite) | **661/661 pass, exit 0, ~62.5 s** ✓ |
| Post-audit follow-up (`at_community.js` deletion, full suite) | **661/661 pass, exit 0, ~99 s** ✓ |

No tests were deleted, skipped, or modified in any task. Targeted suites were also run green around each commit (db-close-all 9/9, message-utils 3/3, welcome-db 13/13, leveling + tickets-db/stats + welcome-canvas/punisher-registry + tickets-db/registry batches).

Note: the ~62 s wall time is the test-runner's per-file process isolation + native-module load cost across 50 files (one was still-parallel-updating benchmarks irrelevant here) — previously this same suite could not finish at all.

## Manual steps for the owner

1. **Reset the Discord bot token** in the Developer Portal and put the new one in `.env` (rejects every old copy of this folder). Because the commands-sync hash (3f) includes the application id, the first boot after a token reset re-syncs commands automatically.
2. **Reset `DASHBOARD_PASSWORD`** (same reason — old local copies contained it).
3. Optionally disable the **Presence Intent** in the Developer Portal (Bot → Privileged Gateway Intents) after this branch — nothing uses member presence anymore.
4. The five `optionalDependencies` (media stack) stay for now — per owner decision. To slim `node_modules` by ~80 MB+ later, delete them from `package.json` and `npm install` — only if you're sure you'll never enable media.
5. The PM2 process should now **auto-restart after a fatal error** (2c) — verify with `pm2 restart tokyo-bot` then a healthy live test.
6. Previously-pending external confirmations (not part of this audit, still open): GitHub repo rename `ALPHAXGAMER31/ao-bot`, Render service rename, DNS `ao-panel.duckdns.org`.

---

# UX Redesign — ux/hub-redesign

Branch: `ux/hub-redesign` (created off `cleanup/audit` @ `43a3d82`) · Date: 2026-10-28
Scope: XP visibility fix, public `/tokyo` cleanup, `/tokyo-admin` restructure with a confirmation step, friendly unknown-command reply, legacy menu-layer removal, and two REPORT-ONLY audit docs. **Rules followed throughout:** no new dependencies, no bot restart, no merge to `master`, Arabic user-facing strings/embed colors/brand footer unchanged, `data/` and secrets untouched, one commit per task, `node --check` + full `npm test` on every task.

## Task A — Rank card shows real XP (Commit `84538e8`)

- `buildRankDisplay` now renders the member's real level and XP instead of a blurred placeholder; unlimited (owner) users get a **👑 Owner / Unlimited** badge and an XP progress footer.
- XP rules untouched (award thresholds, anti-abuse cooldowns) — display only.
- Tests: **661/661** (unchanged — display-only change).

## Task B — Public `/tokyo` cleanup (Commit `0e5c668`)

- Removed from the public panel: **✅ التحقق** / **👋 الترحيب** buttons and their `public_verify` / `public_welcome` / `public_stats` panels (verification has its own button in the verify channel; welcome is an infrastructure feature; stats is now one embed).
- **الإحصائيات** now runs the real `/stats` command with `kind:'cmd', target:'stats', subcommand:'hub'` → new **`/stats hub`** single-embed response (`buildHubStatsEmbed`, brand color 0x8b5cf6, ~15 fields: members/boosts/roles/channels/uptime/latency/memory/Discord version/node version…).
- New frozen set `REMOVED_HUB_ACTIONS = { verify, welcome, server-stats, bot-stats, ping }` in `lib/hub.js`: pressing any of them on old Discord messages answers «🧭 اللوحة اتحدّثت — اكتب /tokyo من جديد لعرض النسخة الحالية.» instead of "interaction failed".
- **Media gating** (owner decision pending>flag): `MEDIA_ACTIONS` / `MEDIA_PANELS` / `isMediaGated(key, {mediaEnabled})` are pure helpers in `lib/hub.js` — **no dotenv** (default `false`). `cogs/menu.js` reads `process.env.MEDIA_ENABLED` directly via `mediaEnabled()` (same pattern as `ownerIds()`). `buildRow` filters gated keys and returns `null` for empty rows (`buildPanelMessage` skips null rows, caps 5).
- Main `/tokyo` rows: `[['rank','leaderboard','rooms','suggest'], ['ticket','stats','help'], ['music','quran']]` — the third row renders only when media is enabled; legacy media commands are defined **only** in `cogs/media.js` (8: play/stop/skip/queue/loop/reciters/surah/search), which `index.js` skips loading when the flag is off.
- Tests: new `test/hub-buttons.test.js` (12) + `stats.test.js` +3 → **676/676**.

## Task C — `/tokyo-admin` restructure + confirm step (Commit `b257ed5`)

- `admin_home` now opens **4 navigation panels**: ⚙️ `admin_systems` (9 buttons incl. staff-help moved here) · 🛡️ `admin_security` (7) · 👑 `admin_owner` (7) · 💾 `admin_backups` (3), with ↩️ back buttons.
- `ownerOnly: true` on the 11 owner actions — hidden entirely for non-owners via `buttonFor`/`buildRow` (`opts.ownerIs`) and enforced in the dispatcher («❌ ده للمالك فقط.»); `isOwner()` in `cogs/menu.js` reads `OWNER_IDS`.
- **Confirmation step (⚠️)** in `CONFIRM_REQUIRED = { lockdown-on, restart, reload, maintenance, broadcast }`: pressing the button sends an **ephemeral** ✅ تأكيد / ❌ إلغاء message valid **30 s**; pending state `${userId}:${actionId}` → `expiresAt` in a module-level `pendingConfirms` Map; confirm/cancel buttons have dedicated customIds (`at:admin:confirm:<id>` / `at:admin:cancel:<id>`), intercepted by the dispatcher **before** `parseHubId`; `handleConfirmButton` re-checks `isAdmin` + `ownerOnly` at confirm time.
- All old admin customIds preserved (old messages keep working); `/export` reachable via backup-export button; **`/import` is NOT button-addable** (attachment-only; modals cannot upload files) — reported, stays command/fallback-only.
- Tests: new `test/hub-admin.test.js` (12; sets `OWNER_IDS` before dynamic import; uses `reload` as the never-pressed confirm action for the timeout test) → **688/688**.

## Task D — Friendly unknown-command reply (Commit `0adf7aa`)

- New pure helpers in `lib/message-utils.js`: `hubCommandHint(commandName, slash)` and `isAdminTypeCommand` (curated admin-name set; Administrator bit = BigInt `8n` from `default_member_permissions`).
- `index.js` `handleChannelSlash` + `handleMentionedSlash` (and the empty-mention tail) now replace the old hard replies (`❌ Unknown command: /name`, `❌ الأوامر المتاحة… /tokyo و /tokyo-admin بس.`) with the friendly hub hint embed.
- Permission checks untouched. Tests: `message-utils.test.js` extended → **692/692**.

## Task E — Legacy menu layer deleted (Commit `0ed253e`)

- **Grep evidence**: every one of the 44 deleted `lib/menu.js` exports had **zero non-test usage** — importers repo-wide are only `index.js` (`shouldKeepCommand`), `cogs/menu.js` (`buildMasterRegistrationPlan`, `canUserAccessAdminAction`, help embeds) and test files. Claim correction: the memo's keep-list included `buildActionRow`, but grep showed **zero non-test users** → deleted like the rest.
- **Deleted (44 exports):** deferral helpers (`safeDefer`, `safeDeferUpdate`, `withTimeoutGuard`), `summarizeRegistrationPlan`, `planMenuHandler`, `PUBLIC_/ADMIN_MENU_ACTIONS` + `isPublicAction`/`isAdminAction` + catalogs, `resolveAction`/`resolveSection`/`resolveButton`, all embed/row/select/button builders (incl. `buildActionRow`), `masterSectionItems`/`masterModSectionItems`, `planSectionHandler`/`planButtonHandler`, `PUBLIC_/ADMIN_SECTIONS` + lookups, `buildProfileButtons`/`TicketsButtons`/`CommunityButtons`/`StatsButtons`, and the public-section button layer. Dead internal `_sectionOf` dropped with them.
- **Kept (live usage only):** `ALLOWED_COMMAND_NAMES`/`shouldKeepCommand` (index.js), `buildMasterRegistrationPlan` (+ internal builders; `remove: []`, `clearAll: true`), `canUserAccessAdminAction`/`ADMIN_BIT`, `PUBLIC_SECTION_TITLES`/`MOD_SECTION_TITLES` + `_bucket`/`_chunkEntries`/`_fmtItem`/`_fieldsFromBuckets` + `buildHelpEmbed`/`buildStaffHelpEmbed` (verbatim). Header comment corrected. `lib/menu.js`: **870 → 212 lines** (numstat: 30 insertions / 659 deletions).
- **Tests:** deleted 4 files = **76 tests** (menu.test 18 · menu-defer 16 · menu-sections 25 · menu-buttons 17 — 72 exclusively on deleted symbols, 3 duplicates sharing retained coverage). 5 survivors consolidated into new `test/menu-registration.test.js` (5 tests, 68 lines); `menu-dynamic.test.js` trimmed 7→3 (help embeds kept + the 1024-char field-limit guard ported to `buildStaffHelpEmbed`); `menu-cog.test.js` + `menu-registry.test.js` untouched (dispatcher + registry still live).
- Tests: **692 → 617/617** (numstat as above).

## Task F — Reachability audit (REPORT ONLY) (Commit `04b0122`)

- New **`docs/REACHABILITY.md`**: registration facts (only `/tokyo`,`/tokyo-admin` via `syncCommands` L149 + `shouldKeepCommand` L158), the 3 real reach paths (hub `cmd` buttons / `MODALS.command` / registry items with all 16 `reg` targets verified live per cog+line), a full inventory table (~44 commands incl. subcommands with file:line and per-path verdicts), and suspects analysis.
- **Suspects:** `/add-xp` `/remove-xp` `/set-level` `/reset-level` `/simulate-xp` = dead, modal-feasible (user-ID + amount); `/level-debug` + `/unsetcommandchannel` = dead + option-free → easy buttons; `/level-config` add/remove/boost-\* unreachable (hub fixes the `list` sub) → easy sub-panel; `/suggest-action` = duplicate of the `suggest_status_*` embed buttons (suggestions.js L527+) **and has no gate** → strong-delete candidate; `/import` = fully dead as a button (attachment-only); `/state` = duplicate of the welcome-config panel (no gate) → delete candidate; `/press` = dead debug tool whose permission proxy makes every permission check pass (command_channel.js L224-242) → strong-delete candidate; `/stats bot|server|ping`, `/roles view-role`, `/suggest-config set` unreachable-by-options.
- Side notes: stale `/menu` `/mod-menu` copy still in the help-embed descriptions (user-facing strings — untouched, owner decision); `punisher.js` opens root `punisher.db` while `tickets.js` reads `data\punisher.db`.

## Task G — Listener-overlap audit (REPORT ONLY) (Commit `36cdac5`)

- New **`docs/OVERLAP.md`**: architecture facts (10 native `interactionCreate` routers vs 22 listeners on the custom `componentInteraction` fan-out re-emitted by `index.js:259-304` with per-listener error isolation; MaxListeners suppression documented at index.js:77), a full multi-listener event table (`guildMemberAdd` ×6 with the welcome↔verification DM mutual exclusion by design; `messageCreate` ×6 disjoint domains; fan-out customId spaces fully disjoint incl. tickets ×11; `guildMemberRemove` ×4, `channelDelete` ×4, `channelCreate` ×3, `voiceStateUpdate` ×3, `guildMemberUpdate` ×2 disjoint role sets), and the interesting pairs:
  - `channelUpdate`: phase3 restore (L954) vs levels_logs diff logging (L112) → the bot's own restore shows up as a diff-log entry (cosmetic noise, muted by the 30-s `shouldLog` cooldown).
  - Webhook: **dual detection** — phase3:999 direct event vs security:917 via `webhookUpdate`→audit-log = defense-in-depth (thresholds drain faster, not a bug).
  - `private_voice` vs `private_categories` → complementary siblings (voice rooms vs category access). `game_rooms` vs `game_community` → two halves of one system (roles/provisioning vs live visibility/gathers). `levels_logs` vs `logger` → **zero event overlap**, but two parallel logging pipelines (`/set-logs` vs 📋│اللوجات) — UX note.
- Verdict: **everything stays as-is** (recommendations all "keep", plus optional future unifications — owner decisions).

## Task H — Docs update (this commit)

- `TOKYO_HUB.md` was already made current by Tasks B/C (sections 1–2 rewritten; media gating, confirm step, `/import` note) — no further change needed.
- `PROJECT_MAP.md`: event-routing diagram corrected (no more `client.emit('componentInteraction')` — real fan-out + hub dispatcher), member/channel event rows updated to the actual 6-cog picture, stale `SLASH_COMMANDS` table replaced (only `/tokyo` + `/tokyo-admin` registered; legacy = hub buttons only → REACHABILITY doc), Shared-Lib/Docs inventories extended (`lib/hub.js`, `lib/menu.js` 212-line note, `lib/menu-registry.js`, `lib/message-utils.js`, `docs/` folder), new `UX_REDESIGN` task table, `CLEAN_STATE` test chain 661→…→617.
- `USER_GUIDE.md`: hub-first mapping table (old command → its button), quick-summary table converted to button locations, troubleshooting answers now point to `/tokyo-admin` panels and mention the Task D hint reply.
- `CHANGES.md`: this section.

## UX redesign — test results

| Stage | Result |
|-------|--------|
| Baseline `cleanup/audit` | 661/661 pass |
| Task A `84538e8` | **661/661** |
| Task B `0e5c668` | **676/676** |
| Task C `b257ed5` | **688/688** |
| Task D `0adf7aa` | **692/692** |
| Task E `0ed253e` | **617/617** (−76 old menu-layer tests, +5 consolidated survivors + trimmed dynamic file) |
| Tasks F–H (docs only) | **617/617 pass, exit 0** — final full gate re-run after all doc edits (`test.log`) |
| Task I `a83e102`+`3c9001f`+`0ff3a0e` | **640/640** (+7 `data-dir`, +6 legacy-warning, +10 legacy-db tests) |

## Owner decision list (from Tasks F + G + redesign)

1. **Dead XP commands** (`/add-xp` `/remove-xp` `/set-level` `/reset-level` `/simulate-xp`): add as owner buttons (modal takes member-ID + amount — modals can't take mentions), or delete outright.
2. **Option-free dead commands** (`/level-debug`, `/unsetcommandchannel`): trivial `cmd` buttons, or delete.
3. **`/level-config` add/remove/boost-\***: small sub-panel under the existing list button, or leave as-is.
4. **`/suggest-action`**: recommend **delete** (duplicate of the suggestion embed's own status buttons; has no permission gate — reviving it as-is is a security risk).
5. **`/state`**: recommend **delete** (duplicates the welcome-config panel; also ungated).
6. **`/press`**: recommend **strong delete** (debug tool whose proxy makes every permission check pass — bypass tool).
7. **`/import`**: cannot become a button (Discord modals can't upload attachments). Keep as fallback code or manage restores manually.
8. **Unreachable-by-options** (`/stats bot|server|ping`, `/roles view-role`, `/suggest-config set`): leave, or revisit later.
9. **Stale help text**: `buildHelpEmbed` still says "اضغط أي زر من /menu", `buildStaffHelpEmbed` says "استخدم /mod-menu" — both commands are gone. Changing it is a user-facing string change (**owner approval**).
10. **`punisher.db` split**: `cogs/punisher.js` opens the DB in the repo root while `cogs/tickets.js` reads `data\punisher.db` — two different files; unify? → ✅ **RESOLVED by Task I** (data-dir unification + boot warning + optional `scripts/migrate-legacy-db.js` merge; commits `a83e102`/`3c9001f`/`0ff3a0e`).
11. **Overlap hygiene (optional)**: single webhook-detection path (phase3 event vs security audit-log), skip the bot's own restore in the levels_logs diff log, unify `/set-logs` vs 📋│اللوجات logging pipelines.
12. **Media flag**: `MEDIA_ENABLED` defaults to **false** (music/quran hidden). Ship as-is, or set it in `.env`? — must not be done by the agent (secrets file off-limits).

---

## Task I — Data-dir unification + legacy DB merge tool (Commits `a83e102`, `3c9001f`, `0ff3a0e`, docs)

**Problem (Task F side-note, owner item #10):** with `DATA_DIR` unset, cogs resolved the data directory in three different ways — `punisher.js`/`honeypot.js`/`logger.js`/`private_categories.js` defaulted to `.` (repo root), most others to `<repo>/data`, and `tickets.js`/`suggestions.js` ignored `DATA_DIR` entirely. Net effect: two different `punisher.db` files (repo root vs `data/`).

- **`lib/data-dir.js` (new, dotenv-free — safe for libs/tests):** `projectRoot` (from `import.meta.url`, cwd-independent), pure `resolveDataDir(root, env)` with exactly the `projectDataDir` semantics (no env → `<root>/data`; relative → `join(root, d)`; absolute → as-is), `DATA_DIR` const (resolved once at import), `ensureDataDir()`, `dataFile(name)`.
- **`config.js`** now exports `DATA_DIR = resolveDataDir()`.
- **`lib/db-common.js#projectDataDir`** delegates to `resolveDataDir` (public API unchanged; its existing tests untouched and green).
- **Rewired 22 cogs:** the four root-default offenders; `tickets.js`/`suggestions.js` (hardcoded `<repo>/data` — `tickets.js`'s cross-read of `punisher.db` now hits the same file punisher writes); `zzz_server_defaults.js` dropped its local `DATA_DIR`/`COMMAND_DATA_DIR` (it no longer writes `tickets.sqlite`/`private_categories.db` into the repo root at boot); `backup.js` `BASE` = the unified dir (dual `scan(BASE)`+`scan(BASE/data)` kept — unset now targets the real live copies; per-db backups at `join(BASE, name.db)` now read the live files instead of the stale root ones); `game_rooms.js`/`game_community.js`/`lib/dashboard-db.js` `dataDir()` delegates; the rest of the `join(__dirname,'..','data')` family.
- **Rewired 13 scripts:** all `at-*` resolvers → `resolveDataDir()` (runtime call — after their `dotenv.config`, same env visibility as before); `check-logger.mjs`/`check-sec.mjs`/`ct.mjs`/`tc.mjs` fixed (were cwd-relative `./data/...` — now cwd-independent); `at-setup-honeypot.mjs` absolute-path bug fixed (`join(ROOT, abs)` used to mangle absolute `DATA_DIR` values).
- **Boot warning (report-only, `3c9001f`):** `warnLegacyDataFiles()` called once in the ready handler (after `startKeepAlive()`). States: root-only copy → warn (the legacy copy is never read by the bot); both copies exist and differ (sha256) → warn with both paths + sizes + legacy sha prefix; identical → silent; acked by the `--apply` marker (`<dataDir>/.migrate-legacy-acked.json` = name → legacy sha) → silent, re-warns if the root copy changes afterwards. Nothing is moved/merged/deleted automatically.
- **`scripts/migrate-legacy-db.js` (new):** DRY-RUN by default — sizes, sha256 prefixes and per-table row counts for both copies; identical copies skip; schema pre-check refuses on any mismatch. `--apply` = WAL checkpoint + timestamped backups of BOTH copies (incl. `-wal`/`-shm` sidecars) → single-transaction `INSERT OR IGNORE` merge where `data/` rows always win → ack marker written. The legacy root copy is **never** deleted (manual decision after verifying). `--db=<name>` filter; `--root=`/`--data=` overrides (used by the tests so nothing ever touches the live dirs).
- **`lib/legacy-db.js` (new):** `listTables`/`tableRowCounts`/`describeDatabase` (readonly metadata), `schemaIssues`/`schemaIssuesForFiles` (normalized `sqlite_master.sql` — any difference refuses, including tables present on only one side), `checkpointWal`, `mergeDatabases` (ATTACH + transaction; `foreign_keys` toggled off only around the merge).
- **Observed state (metadata only — no live file touched):** exactly one legacy root copy exists today — `punisher.db` (49,152 B, 2026-10-28 00:05); `data/punisher.db` is also 49,152 B (same size — the dry-run decides identical vs different). No root copies of the other three legacy names. Unrelated stray: `data/verification.sqlite` (4 KB, no reader in DATABASE_MAP) — noted, untouched.
- Tests: `test/data-dir.test.js` (13) + `test/legacy-db.test.js` (10 — unit merge semantics incl. target-wins `OR IGNORE`, schema-conflict refusals with untouched targets, checkpoint smoke; child-process E2E on temp fixtures only: dry-run touches nothing, `--apply` merges with backups+marker+legacy kept, mismatch exits 1 with intact file).
- **Tests: 617 → 640/640 pass, exit 0** (`node --check` clean on every touched file — 40 files in the first commit).
- **Owner steps:** `pm2 stop tokyo-bot` → `node scripts/migrate-legacy-db.js` (dry-run, decide by the numbers) → `node scripts/migrate-legacy-db.js --apply` → `pm2 start tokyo-bot`. Root-copy deletion stays manual.

---

# 🏁 Finish pass — branch `ux/finish` (from `ux/hub-redesign` tip `6116ca3`)

> إغلاق اللي فات من الـUX redesign: J (welcome_settings.json) · K (نصوص قديمة) · L (أدوات المستويات توصل للـhub) · M (حذف اللي leftovers) · N (report-only). **لا سلوك خارج النطاق** — كل commit لوحده، وكل ادعاء اتحقق بـgrep قبل التنفيذ.

## Task J — `welcome_settings.json` في مجلد البيانات (`f978d13`)

نفس عائلة مشكلة توحيد الداتا (owner item من Task I): الملف كان في جذر المشروع ومتتبّع في git.

- **المسار القياسي:** `welcomeSettingsPath()` = `dataFile(WELCOME_SETTINGS_NAME)` = `<DATA_DIR>/welcome_settings.json` (`lib/data-dir.js`).
- **توافق قديم (copy فقط):** `ensureWelcomeSettingsInDataDir()` — لو الجديد مش موجود والقديمة (جذر المشروع) موجودة → نسخة واحدة + **سطر log واحد**؛ القديمة **مش بتتشال** أبدًا. بتتنادى في `index.js` قبل `warnLegacyDataFiles()`.
- **تحذير الإقلاع اتوسّع (report-only):** `warnLegacyDataFiles()` بيحذّر دلوقتي على نسخة `welcome_settings.json` في الجذر — root-only أو مختلفة عن نسخة مجلد البيانات (sha256)، ونفس قواعد علامة الإقرار (`WELCOME_SETTINGS_NAME` مفتاح في `.migrate-legacy-acked.json`).
- **`cogs/backup.js`:** التجميع/الاستعادة بقت بـ`WELCOME_SETTINGS_NAME` (المسارات أصلًا `DATA_DIR`-based بعد Task I).
- **git:** `git rm --cached welcome_settings.json` + سطر `welcome_settings.json` في `.gitignore` — **الملف فضل موجود على القرص** (296 B، مش مُساس).
- docs: `DEPLOY_RENDER.md` (المسار الجديد في وصف الـsnapshot) + `PROJECT_MAP.md`.
- **اختبارات جديدة:** `test/welcome-settings.test.js` (7) — المسار القياسي، نسخ/لا نسخ/log واحد/القديمة محفوظة، تحذير root-only، تحذير اختلاف + صمت التطابق، وعلامة الإقرار.

## Task K — نصوص الأوامر الميتة `/menu` و`/mod-menu` (`f374fbc`)

- `lib/menu.js`: وصف `buildHelpEmbed` بقى «اضغط أي زر من `/tokyo`» ووصف `buildStaffHelpEmbed` بقى «استخدم `/tokyo-admin`».
- `usage:` strings في الكوجات (`replaceAll` على `usage: '/mod-menu → `): tickets (1) · security (5) · welcome (1) · verification (1) · punisher (2).
- `cogs/command_channel.js`: أمثلة امبد «Command Channel Set» كانت بتقول 5 أوامر كلها ميتة (`/help` `/welcomehelp` `/state` `/setdescription` `/setwelcomechannel`) — اتكتبت من جديد بـ`/tokyo` + `/tokyo-admin` بس.
- اختبارات الرسائل اتحدّثت (assert messages في `tickets-registry.test.js` و`welcome-registry.test.js`).
- **مش اتغيّر:** المعرفات الداخلية، أسماء الملفات، أسماء الاختبارات، وتعليقات التاريخ (مثل `menu-cog.test.js` header) — زي ما المهمة طلبت.
- `docs/REACHABILITY.md` بند 1 → علّمت عليه «اتصلّح».

## Task L — أدوات المستويات بقت متاحة من `/tokyo-admin` (`f5dad58`)

إعادة تحقق من ادعاء REACHABILITY: الأمرين `level-debug` و`unsetcommandchannel` بلا مسار، والخمسة الباقيين (`add-xp` `remove-xp` `set-level` `reset-level` `simulate-xp`) برضه — **الادعاء صح** (grep: مفيش `HUB_ACTIONS`/registry بيهم).

- **لوحة جديدة `admin_levels` (📈 المستويات)** — صفين (≤5 زر/صف): `[رجوع · تشخيص · ➕ XP · ➖ XP · 🎯 مستوى]` و`[🧹 تصفير · 🧪 محاكاة · ⭐ إعدادات]`.
- **`admin_systems` اتعاد ترتيبها** (3 صفوف): زر 📈 المستويات + 📴 إلغاء قناة الأوامر جنب 📡 قناة الأوامر؛ roles/staff-help نقلوا لصف تالت.
- **بدون تكرار منطق:** كل الأزرار بتستخدم نفس آلية الـhub — `cmd` عبر `makeCommandProxy` (نفس execute بتاع أمر السلاش، بنفس الـDB) و`modal` عبر `MODALS` → `runCommand`. مفيش أي دالة اتنسخت.
- **الحماية:** scope `admin` — نفس بوابة `/tokyo-admin` (`canUserAccessAdminAction` = owner/admin) + `isAdmin` تاني وقت فتح المودال وقت التنفيذ. (الصلاحيات أقوى من أو مساوية للبوابة الأصلية.)
- **التحقق من الإدخال:** حقول `user: true` (منشن أو ID — regex `^\d{15,21}$` → `guild.members.fetch` → خطأ عربي ephemeral «العضو مش موجود/غير صحيح») وحقول `int: true` مع `min/max` (XP: 1–1000000 · level: 1–100) في `readModal` — وأخطاء القراءة بتترد `❌ …` من الديسباتشر.
- **تصفير المستوى = خطوة تأكيد:** `level-reset` اتضاف لـ`CONFIRM_REQUIRED`/`CONFIRM_LABELS` (✅/❌ 30 ثانية، لنفس المستخدم) وبعدها المودال — نفس نمط broadcast/maintenance/reload.
- **اختبارات جديدة:** `test/hub-levels.test.js` (16) — بنية اللوحتين، أنواع الإجراءات، رفض غير الأدمن (زر ومودال)، تنفيذ مباشر للأمرين cmd، كل مسارات المودالات الخمسة (نجاح + كمية غير رقمية + خارج المدى + عضو غير موجود + ID غير رقمي)، تأكيد التصفير (برومبت/مستخدم تاني مرفوض/تأكيد → مودال → تنفيذ/إلغاء)، وعقود `MODALS`/`readModal`.

## Task M — حذف leftovers ميتة/مكررة (`5074728`)

التحقق قبل الحذف (grep على الريبو كله: cogs/lib/index.js/scripts/test/docs):

| الأمر | (أ) مفيش مسار hub/registry | (ب) الصلاحيات | (ج) مكرر؟ | القرار |
|-------|------------------------------|---------------|-----------|--------|
| `/state` (command_channel.js) | ✅ | بلا gate (ولا default perms) | ✅ مكرر للوحة 👋 welcome-config (admin-gated) | **اتشال** |
| `/press` (command_channel.js) | ✅ | ⚠️ رغم فلاغ `setDefaultMemberPermissions(Administrator)`، الـhandler بيعمل proxy لكل فحص صلاحيات → `true` دائمًا (bypass) | أداة debug داخلية | **اتشال** |
| `/suggest-action` (suggestions.js) | ✅ | ⚠️ **تصحيح ادعاء**: كان فيه فحص `isStaff` فعلي (owner/admin/staff-role) — ادعاء «مفيش gate» في التقرير **غلط** | ✅ مكرر لأزرار `suggest_status_*` على الامبد نفسه | **اتشال** (ميت + مكرر — مش بسبب gate) |

- **الحذف الفعلي:** جسم الأمرين `state` و`press` من `cogs/command_channel.js` + تسجيلهم، وجسم `actionCmd` + تسجيله من `cogs/suggestions.js` (ورِجْع `setup` بقى الأمرين بس).
- **Imports orphaned اتشالت:** من `command_channel.js` — `existsSync`/`readFileSync` (كانوا بس في `state`) و`writeFileSync` (ميّت أصلًا) و`Events` (ميّت أصلًا). في `suggestions.js` مفيش حاجة — كل الـhelpers (`setSuggestionStatus`/`recordSuggestionAction`/`archiveSuggestion`/`STATUS_LABEL`/…) لسه مستخدمين في هندلر أزرار `suggest_status_*`.
- **اختبارات:** مفيش **أي** اختبار كان بيغطي التلاتة (grep على test/ = صفر مطابقات) — مفيش اختبار اتمسح.
- **آثار جانبية متبقية (report-only — مش من نطاق المهمة):** `echoToCommandChannel()` في command_channel.js معرّفة ومش متنادى؛ جدول `welcome` القديم في welcome.db بقى بلا قارئ ولا كاتب.
- docs: `REACHABILITY.md` (صفوف §1/§3 + تصحيح ادعاء الـgate في §5 + تحديث قائمة قرارات المالك §6) · `PROJECT_MAP.md` (صفوف command_channel + welcome legacy) · `USER_GUIDE.md` (صفوف الأوامر المحذوفة + **ملاحظة استخدام `/import` اليدوي**: اكتب `/import` في الشات وارفق ملف الـ`.abs`).

## Task N — report-only (docs-only، ضمن commit التوثيق ده)

1. **`data/verification.sqlite` (4 KB):** **صفر مراجع بالاسم** في أي كود (cogs/lib/scripts/index.js — grep `verification\.sqlite` = بس ذكر CHANGES القديم). الفعّالة هي **`verification.db`** (`cogs/verification.js:43` و`cogs/welcome.js:77`).
   - **مين بيلمسها رغم كده؟** الـ`-shm`/`-wal` بتاعتها بتتحدّث — السبب: جامع الباك أب اليومي `collectStateFiles()` (cogs/backup.js L39-61) بيجمع **كل** `.db`/`.sqlite` في مجلد الداتا ويعمل snapshot **readonly** (`lib/backup.js#captureSqliteSnapshot` L87) — فتح readonly لملف WAL بيلمس الـshm. مفيش قارئ للجداول ومفيش كاتب.
   - job الـretention (`purgeAllDatabases` — security_phase3.js L493-495) بيفلتر `.db` بس → بيتخطى `.sqlite`.
   - **متشدتش** (report-only). لو المالك عايز يشيلها: بعد وقف البوت — قرار يدوي.
2. **Sweep كامل لمسارات الكتابة** (`writeFileSync`/`appendFileSync`/`createWriteStream`/`openDb`/`new Database` في cogs+lib+scripts+index.js): **كلها جوّه `DATA_DIR`** —
   - كل `openDb` في الكوجات بـ`join(ensureDataDir(), …)` (tickets.sqlite · punisher.db readonly · suggestions.sqlite · security.db · welcome.db · verification.db · cmd_channels.db) + الثوابت (`honeypot`/`logger`/`private_categories`/`roles_manager` — كلها `path.join(dataDir, …)`) + `zzz_server_defaults` (baseDir = DATA_DIR).
   - `writeFileSync`: `game_community.js` → `DATA_DIR/game_rooms.json` · `backup.js` (استعادة `/import`) → `join(BASE, …)` مع رفض مقاطع `..` (traversal guard) · `lib/data-dir.js` (نسخة welcome) → DATA_DIR.
   - lib: `db-common#openDb` (مسار مُمرَّر) · `backup.js` snapshot readonly · `legacy-db.js` (مسارات legacy صريحة من السكربت فقط) · `dashboard-db.js` → `join(dataDir(), …)`.
   - scripts: `migrate-legacy-db.js` علامة الإقرار → DATA_DIR · `patch-ytdlp.js` → node_modules (مش داتا).
   - `index.js`: ملف الهاش → `projectDataDir()`.
   - **النتيجة:** مفيش أي ملف state بيتكتب خارج مجلد البيانات. النسخ القديمة في الجذر فضلت **`punisher.db` بس** (المالك يمسحها يدويًا — شوف الخطوات تحت).

## سلسلة الاختبارات (كل مرحلة full suite)

| المرحلة | النتيجة |
|---------|---------|
| Baseline (`ux/hub-redesign` tip) | **640/640** |
| Task J `f978d13` (+7 welcome-settings) | **647/647** |
| Task K `f374fbc` | **647/647** |
| Task L `f5dad58` (+16 hub-levels) | **663/663** |
| Task M `5074728` (حذف — مفيش اختبارات متأثرة) | **663/663** |
| Task N + docs (هذا الcommit) | **663/663** |

`node --check` clean على كل ملف متغيّر في كل مهمة. مفيش أي regression.

## المتخطى عنه (skips) وأسبابه

- **حذف `echoToCommandChannel()`** — مش من نطاق Task M (المهمة ذكرت 3 أوامر بس)؛ موثقة كمعلقة في PROJECT_MAP.
- **جدول `welcome` القديم في welcome.db** — حذف بيانات = قرارة مالك؛ موثق كـorphan.
- **`/level-config` subs (add/remove/boost-\*)** — اللوحة 📈 بتوصل لـlevel-config (list) والأدوات الأساسية؛ الـsubs الباقية بره نطاق `ux/finish`.
- **`/stats bot|server|ping` · `/roles view-role` · `/suggest-config set`** — غير قابلة للوصول بسبب خياراتها، مش من نطاق المهمة (قرارات مستقبلية).
- **حذف `data/verification.sqlite`** — report-only صريح؛ قرار المالك.
- **ادعاءين اتصححوا بدل ما يتنفذوا حرفيًا:** (1) «suggest-action بلا gate» — غلط، فيه `isStaff`؛ اتشال بذريعة ميت+مكرر. (2) «press محمي بفلاغ Administrator» — الفلاغ موجود لكن التنفيذ كان بيعطّل الفحص بالـproxy — الحذف هو اللي شال الخطر.

## خطوات يدوية للمالك (بالترتيب)

1. `pm2 stop tokyo-bot` (البوت شايل ملفات الداتا مفتوحة).
2. امسح نسخة الجذر القديمة يدويًا: `punisher.db` (+ أي `-wal`/`-shm` بتاعتها) من جذر المشروع — **بعد** مراجعة dry-run: `node scripts/migrate-legacy-db.js` ولو حبيت الدمج: `--apply` (بياخد باك أب تلقائي للاتنين).
3. (اختياري) امسح `data/verification.sqlite` (Stray بلا قارئ — شوف Task N).
4. راجع الـcommits: `git log --oneline ux/hub-redesign..ux/finish`.
5. اعمل merge محليًا: `git checkout master && git merge --no-ff ux/finish`.
6. `pm2 start tokyo-bot` وبعدها `git push` (زي ما تحب).
7. ملاحظة: أول إقلاع بعد الدمج لو لسه فيه `welcome_settings.json` في الجذر → هيبان تحذير Legacy DB وسطر «انسخت النسخة القديمة» (لو مجلد الداتا لسه من غير ملف) — ده سلوك Task J المقصود.

---

# ✨ Polish pass — branch `ux/polish` (from `ux/finish` tip `bceae61`)

> 3 مهام (P · Q · R) — كوميت لكل مهمة — إغلاق آخر ملاحظات المراجعة وتجهيز دمج آمن.

## Task P — تأكيد تصفير المستوى بيقول مين العضو (`681d158`)

**المشكلة:** زر «تصفير مستوى عضو» كان بيعمل تأكيد ✅/❌ **قبل** المودال — يعني المالك بيأكد وهو مش شايف مين اللي هيتمسح مستواه.

**التدفق الجديد:** زر → مودال (عضو بس) → تأكيد ephemeral **بيقول العضو بالظبط** (اسم الظهور/التاق/ID + مستواه وXP الحالي من قاعدة البيانات) → ✅ بس بينفّذ (بنفس أمر `reset-level` الأصلي عبر `runCommand` — مفيش منطق مكرر) · ❌ أو انتهاء 30 ثانية = لا حاجة حصلت.

- `level-reset` اتشالت من `CONFIRM_REQUIRED` (التأكيد العام قبل المودال) — التأكيدات التانية (lockdown/restart/reload/maintenance/broadcast) زي ما هي بالظبط.
- حالة التأكيد بقت object (`{ expiresAt, targetUser, memberName }`) — **استخدام واحد** (✅/❌/انتهاء كله بيستهلك) ومربوطة بنفس المستخدم (مستخدم تاني = مرفوض ومدخول المالك بيفضل سليم).
- `cogs/leveling.js`: `peekMemberLevel()` (قراءة بس من نفس الـDB) متوصّلة عبر `client.levelingPeek` في `setup()` — نفس نمط `client.commandChannels`؛ وfallback لطيف لو مفيش بيانات («مفيش بيانات مستوى محفوظة»).
- `_pendingConfirms` = هوك اختبار (محاكاة انتهاء الصلاحية من غير انتظار 30 ثانية).
- **الاختبارات:** 2 قديمين اتبدلوا بـ7 جداد (تدفق+تنفيذ+استخدام واحد، إلغاء، انتهاء، مستخدم غلط + مدخول المالك سليم، عضو مش في السيرفر، غير أدمن، fallback بيانات).

## Task Q — كود ميت (`dace05d`)

- **اتحذف `echoToCommandChannel()`** من `cogs/command_channel.js` — الدليل: `git grep echoToCommandChannel` على الريبو كله = التعريف + ذكر توثيقي في `CHANGES.md`/`PROJECT_MAP.md` بس، **صفر استدعاء في أي كود**. `EmbedBuilder` بيفضل مستخدم (embed زر `setcommandchannel`) — الاستيراد فاضل.
- **مسح شامل للـdead exports** على `lib/*.js` + `cogs/*.js` (69 ملف مقابل 146 ملف JS في الريبو) → التقرير الكامل في **`docs/DEAD_EXPORTS.md`** (تصنيف: آمن للحذف / الـexport ميت والرمز حي / اختبار-فقط / مقصودة) — **مفيش حذف غير الدالة اللي فوق**؛ الباقي قرار مالك.
- ملحوظة خارج نطاق المسح: `getCmdChannel()` في `command_channel.js:35` — دالة محلية (مش export) مش متنادى؛ موثقة في التقرير.

## Task R — حزمة التحقق قبل الدمج (هذا الcommit)

1. **السويت مرتين:** `668/668` نجاح في الاتنين (≈ 61.8s و61.6s). أبطأ اختبار `captureSqliteSnapshot` ≈ **1.9s** — مفيش اختبار فوق 10 ثواني ولا أي flakiness (نفس العددين بالظبط في التشغيلتين).
2. **`scripts/smoke-load.js`** (`npm run smoke`): بيحمّل كل الـcogs زي `index.js#loadCogs` بالظبط (تخطي `_*` و`media.js` لو `MEDIA_ENABLED != 'true'` — القرار قبل أي استيراد عشان يبقى حتمي) على `DATA_DIR` مؤقت في `os.tmpdir()`، **بدون شبكة/دخول/كتابة خارج المجلد المؤقت**، وبيفشل لو أي cog عمل throw أو سجّل slash command/customId مكرر. النتيجة: **28 اتحمّل · 1 اتخطى (media) · 0 تعارض · 0 فشل**.
3. **`docs/MERGE_CHECKLIST.md`** — خطوات الدمج والنشر للمالك (وقف البوت، باك أب data/، مسح punisher.db بعد dry-run، سطور أول إقلاع المتوقعة، اختبارات ديسكورد اليدوية، متغيرات Render، وأوامر الدمج).
4. **`.gitignore`/`git ls-files`:** `check-ignore` مؤكد إن `.env` · `data/` · `*.db` · `*.sqlite` · `*-wal` · `*-shm` · `welcome_settings.json` · `test.log` كلهم متتجاهلين، و`git ls-files` (161 ملف) = **صفر** ملفات من دول.

## سلسلة الاختبارات (Polish pass)

| المرحلة | النتيجة |
|---------|---------|
| Baseline (`ux/finish` tip `bceae61`) | **663/663** |
| Task P `681d158` (2 → 7 اختبارات reset-level) | **668/668** |
| Task Q `dace05d` (حذف — مفيش اختبار متأثر) | **668/668** |
| Task R (docs + smoke — مفيش اختبارات متغيرة) | **668/668 × 2** |

`node --check` clean على كل ملف متغيّر في كل مهمة. مفيش أي regression.

## قرارات سابقة للمالك

- **DEAD_EXPORTS.md** فيه كل النتايج: `buildActionRow` (lib/menu-registry.js:203) آمنة للحذف فوراً؛ ~17 رمز تاني الـ`export` بتاعها ميت (الرمز نفسه حي)؛ الباقي سطح اختبار — حذف أي حاجة قرار مالك.
- `getCmdChannel()` المحلية (غير مُصدَّرة) — قرار مالك.
- تدفق تأكيد `reset-level` الجديد محتاج تجربة يدوية واحدة من المالك (على ديسكورد) قبل الدمج — موجودة في MERGE_CHECKLIST بند 18.

---

# 🧹 Final cleanup (برانش `chore/final-cleanup` — على قمة `ux/polish`)

أربع مهام: قياس أداء حقيقي، إتمام تنظيف الـdead exports، أداة نسخة مراجعة منظّفة، وتقرير ختامي. **مفيش أي تغيير في سلوك البوت** — كل الكود الجديد معطّل افتراضيًا أو report-only.

## Task S — قياس الأداء الحقيقي (`b67f04b`) — PROFILE=1 فقط

- **`lib/profiler.js` (جديد):** بيلف listeners الأحداث `messageCreate`/`interactionCreate`/`componentInteraction` المسجّلين عبر `client.on` (الـdispatcher المركزي + الكوجات — **صفر تعديل في أي cog**) بـ`process.hrtime.bigint()`؛ لكل listener: count/total/p50/p95/max (nearest-rank) في الذاكرة فقط، عيّنات مُكبّرة بحد 1000/listener (reservoir).
- تقرير مدمج كل 10 دقائق (interval بـ`unref()`) + `SIGUSR2` + داخل `gracefulShutdown`: أعلى 10 listeners بالـp95 + rss/heapUsed + حجم كاش الأعضاء والرسائل + عدد مقابض SQLite من `liveHandles` (`lib/db-common.js`).
- توقيت الإقلاع: من بداية الـprocess حتى ClientReady + زمن تحميل كل cog (مرتّب الأبطأ أولاً).
- **صفر تكلفة لما PROFILE != 1:** `wrapListener` بيرجّع نفس مرجع الدالة، مفيش patch ولا مؤقتات.
- hooks في `index.js` (كلها no-op لما معطّل): `patchClient` بعد إنشاء الـclient، `timeCog` في `loadCogs`، `logStartup`+`startReporting` في آخر ClientReady، `reportNow('إيقاف')` في `gracefulShutdown`.
- **`docs/PROFILING.md`** (إزاي تشغّل وتقرأ) + **`test/profiler.test.js`** (16 اختبار: المئينات، الـno-op بنفس المرجع، اللفّ والتسمية، حد العيّنات، التقرير).

## Task T — إتمام تنظيف الـDead Exports (`0ba5fb2`)

إعادة تحقق بـ`git grep -wn` على الريبو كله (cogs · lib · index.js · scripts · test · docs · package.json · `import()`) لكل مدخلات `docs/DEAD_EXPORTS.md` قبل أي لمسة:

- **حذف كامل:** `buildActionRow()` من `lib/menu-registry.js` — صفر مراجع (كود/اختبار). حذفه وحده كان هيتيم **`ActionRowBuilder`** المستورد (مستخدم فيها فقط: السطر 31 import + السطر 204 داخلها) → اتحذف هو كمان من الـimport. **ده كل اللي حذفه حذفه.**
- **شيل `export` فقط (الرمز حي داخليًا):** 17 رمز في 15 ملف — `createDashboardRouter` · `modalIdFor` · `MEDIA_PANELS` · `schemaIssues` · `LOG_FOOTER` · `getSuggestionById` · `buildApprovalBar` · `PENDING_CHANNEL_PREFIX` · `DEFAULT_CATEGORIES` · `isSafeBackgroundUrl` · `BRAND_STATS_ID` · `saveGameRooms` · `gameVoiceName` · `voiceOverwrites` · `GAME_CHAT_CATEGORY/_ALIASES/_PREFIX/_SUFFIX` · `HIDE_EMPTY_DELAY` · `GAME_REFRESH_ID/_CLEAR_ID/_JOIN_ID` · `runDbCheck` · `queryWeeklyTicketReport` · `isOwnerId` — + حذف سطر `export { getDistube };` المستقل في `cogs/media.js` (الرمز مستخدم داخليًا في سطرين).
- **اتلمستش عمداً:** `peekMemberLevel` (export مقصود لهوك الـhub/الاختبارات) · كل رموز §4 الاختبارية · `getCmdChannel` (غير مُصدَّرة أصلًا — قرار مالك).
- **الدليل:** `git diff` = 17 ملف كود، `+25/−32` (صافي −7 أسطر — أغلبها استبدال كلمة `export`). التحديث الكامل بالأدلة في `docs/DEAD_EXPORTS.md` §2/§3/§6.

## Task U — نسخة مراجعة منظّفة للشارينج (`d87dd92`)

- **`scripts/make-review-zip.js` + `npm run review-zip`:** بيعمل `../TOKYO-BOT-REVIEW-<تاريخ>.zip` من `git archive` — مبني على git بالكامل عبر فهرس مؤقت (`GIT_INDEX_FILE`): `read-tree HEAD`، ومع `--with-uncommitted` `git add -A` (بيحترم `.gitignore`) — وبعدها أي مسار ممنوع بيتشال من الفهرس بالقوة حتى لو متتبَّع بالغلط.
- **ممنوع دايمًا:** `.env*` · `data/` · `*.db`/`*.sqlite` (+`-wal`/`-shm`) · `node_modules` · `*.log` · `welcome_settings.json` · `me.png` >300KB.
- **حماية من النسخة القديمة:** شجرة شغّالة متسخة من غير `--with-uncommitted` → فشل قبل إنشاء أي zip.
- **فحص محتوى بعد البناء** (بيفك الـzip): شكل توكن ديسكورد `[A-Za-z0-9_-]{24}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}` في كل ملف نصي + سطور أسرار بأسلوب env-file في ملفات غير example — **بمعايرة على الريبو الحقيقي** (فلتر placeholders: `process.env`/`your`/قيم عربية/فاضية…) عشان الدوكيومنتات (`USER_GUIDE.md` مثال) متعملش false positives. أي شك → تقرير مُقنَّع (عمره ما يطبع السر كامل) + **حذف الـzip** + خروج فشل. لو مش قادر يفك للفحص → فشل آمن (مش هيسلّم zip من غير فحص).
- يطبع في الآخر: المسار + **عدد الملفات + الحجم** فقط. `--list` للتشخيص.
- موثّق في `USER_GUIDE.md` (قسم 📦) + `docs/MERGE_CHECKLIST.md` (بند 4). الاختبارات: **`test/review-zip.test.js`** — 6 اختبارات على git repo مؤقّت بسلاسل وهمية صريحة.

## Task V — التقرير الختامي (report-only، هذا الـcommit)

**`docs/FINAL_REPORT.md`:** (1) `me.png` = **172.8KB < 300KB** — premise «أكبر من 300KB» غلط، مفيش تعديل (المراجع: `welcome_defaults.js:16` افتراضي الثمبنيل · `welcome-canvas.js` خلفية محلية · `welcome.js:311` تلميح مودال) · (2) **صفر حزم يتيمة** في dependencies (الجدول بعدد الملفات؛ media stack مستبعد بقرار المهمة ومرتبط بـ`media.js` بس) · (3) جرد `scripts/` الـ22: 11 مششار إليهم و11 أدوات إعداد لمرة واحدة بدون مراجع (توصية: إبقاء؛ الحذف قرار مالك) · (4) خطتا دمج ملموس (بدون تنفيذ) لأعلى تداخلين في OVERLAP: كشف الـwebhook المزدوج (`security_phase3.js:999` vs `security.js:917`) ونظاما التسجيل المتوازيان (`logger` vs `levels_logs`) — بخطوات ومخاطر واختبارات مطلوبة.

## سلسلة الاختبارات (Final cleanup)

| المرحلة | النتيجة |
|---------|---------|
| Baseline (Task R / `ux/polish` `7b5240f`) | **668/668** |
| Task S `b67f04b` (+16 اختبار profiler) | **684/684** |
| Task T `0ba5fb2` (تنظيف — مفيش اختبار متأثر) | **684/684** |
| Task U `d87dd92` (+6 اختبارات review-zip) | **690/690** |
| Task V (تقرير — مفيش كود) | **690/690** |

`npm run smoke` في كل مهمة: **28 اتحمّل · 1 اتخطى (media) · 0 تعارض · SMOKE OK**. `node --check` clean على كل ملف متغيّر.

## متابعة Final cleanup (2026-10-29)

- **`.env.example` بيدخل الـreview-zip بشرط:** عدّى نفس فحص الأسرار (شكل توكن ديسكورد + سطور `KEY=قيمة` بقيم غير-placeholder). لو فشل → بيستبعد من الـzip ويُطبع السبب مُقنَّعًا — والـzip نفسه بيفضل سليم (الاستبعاد بيحصل قبل الـarchive). `.env` نفسها وأي `.env.*` تاني بيفضلوا مستبعدين دايمًا بالمسار من غير أي فحص. ومعاها اتصلّح فخ في الـregex: الـwhitespace بقى `[ \t]` بدل `\s` عشان سطر `KEY=` فاضي ميربطش بسطر المفتاح اللي بعده.

## قرارات باقية للمالك (Final cleanup)

- تشغيل قياس فعلي بـ`PROFILE=1` (القرار كيف وهيمنة إعادة تشغيل البوت المباشر) — الأداة جاهزة وموثّقة.
- `getCmdChannel()` المحلية في `command_channel.js` — لسه قرار مالك (زي ما هي).
- رموز §4 (سطح اختبار) — لسه قرار مالك (التوصية: زي ما هي).
- حذف/تجميع أدوات الإعداد الـ11 غير المشار إليها في `scripts/` — قرار مالك (التوصية: إبقاء).
- تنفيذ خطتي دمج OVERLAP (webhook / لوج موحّد) — جاهزتان بخطوات واختبارات، **بدون تنفيذ**.
- `me.png`: لو المالك عايز استبعادها من الـreview-zip دايمًا (بدون شرط الحجم) — تعديل سطر واحد.
- شيل الـmedia stack من `optionalDependencies` نهائيًا لو مش ناوي على الموسيقى.

---

## Slim hub (branch `ux/slim-hub`, base `master` `2bef0af`, 2026-10-29)

تصغير لوحة `/tokyo` العامة: شيل 3 أزرار من الصفحة الرئيسية (📊 الإحصائيات · 🎟️ تذكرة دعم · 📖 الدليل) — القنوات المخصصة بتغطيها. **هدف واحد:** شكل أخف للأعضاء. مفيش أي نظام اتشال.

### اللي اتشال
- **Task 1 (`fdf8129`) — الأزرار واللوحة:**
  - `HUB_ACTIONS`: حذف `stats` (cmd→`stats hub`) و `help` (kind help) و `ticket` (nav→`public_tickets`).
  - `public_home`: صف واحد [بطاقتي، المتصدرين، غرفة خاصة، اقتراح] + صف موسيقى/قرآن الشرطي (`MEDIA_ENABLED=true` فقط) — كان 2 صفوف + 7 أزرار.
  - وصف امبد الرئيسية اتنضّف — مبقاش يذكر إحصائيات/تذاكر/دليل ولا يشاور على أزرار مش موجودة.
  - لوحة `public_help` اتشالت بالكامل — grep أثبت إنها يتيمة: `renderHelp` (`cogs/menu.js`) بيبني امبد الدليل مباشرة بـ`buildHelpEmbed` وعمرك ما استخدم اللوحة (الماتش الوحيد ليها كان تعريفها في `lib/hub.js` نفسه).
- **Task 2 (`119b1f4`) — رسائل قديمة مبتكسرش:**
  - `stats`/`ticket`/`help` اتضافوا لـ`REMOVED_HUB_ACTIONS` (نفس آلية الـfallback الموجودة — مفيش framework جديد).
  - نص الرد المشترك اتحدّث: «اللوحة اتحدّثت» → **«الزر ده اتشال — اكتب /tokyo من جديد 🧭»** (في نطاق admin التلميح بيكون `/tokyo-admin`). الرد برضه ephemeral.
- **Task 3 (`e2f5e44`) — اختبارات عقد ثابتة:** +3 اختبارات (تحت).

### اللي اتحتفظ بيه مقصود (بدليل grep)
- **نظام التذاكر كله** (`cogs/tickets.js` + لوحة القناة المخصصة): أزرار القنوات المخصصة customIds بتاعتها `ticket_open_select` — بره مساحة `at:` خالص، و`REMOVED_HUB_ACTIONS` ما بيلمسهاش. مفيش سطر واحد في `tickets.js` اتغير.
- **لوحة `public_tickets` + `panelExtraRows` + `buildPanelSelectMenu` import:** فضلوا في الكود مقصود — مستخدمين في `scripts/at-setup*.mjs` (قنوات الدعم المخصصة).
- **`buildHelpEmbed` / `buildStaffHelpEmbed`:** فضلوا — `buildHelpEmbed` مُشار إليه في فرع الـpublic لـ`renderHelp` (`cogs/menu.js`) وفي `test/menu-dynamic.test.js`؛ `buildStaffHelpEmbed` بيقف دليل المشرفين في `/tokyo-admin`.
- **كود الإحصائيات** (`cogs/stats.js` / `lib/stats.js` / `buildHubStatsEmbed`): فضل كله — `test/stats.test.js:267+` بيختبر الزر كمية (الـbuilder هو الوحيد اللي بيحافظ على تغطية الاختبار). ما كانش يحقق شرط "صفر مراجع" المطلوب للحذف.

### سلسلة الاختبارات
| المرحلة | الالتزام | النتيجة |
|---------|---------|---------|
| Baseline (`master` `2bef0af`) | — | **692/692** |
| Task 1 `fdf8129` (اختبارات layout اتحدّثت، −2 اختبار stats قديم) | `node --check` clean | **690/690** |
| Task 2 `119b1f4` (اختبار الـ7 أزرار القديمة اتعاد كتابته: رد + ephemeral + عدم الوصول للهندلر القديم) | `node --check` clean | **690/690** |
| Task 3 `e2f5e44` (+3 اختبارات invariant) | `node --check` clean | **693/693** |

الـ3 اختبارات الجديدة (Task 3): وصف امبد الرئيسية خالي من تذكرة/إحصائيات/الدليل (off+on) · مفيش أي id محذوف في **أي** لوحة عامة (كل اللوحات × حالتي الميديا) · كل اللوحات بالنطاقين ≤5 صفوف × ≤5 أزرار (off+on).

`npm run smoke` في كل مهمة: **28 اتحمّل · 1 اتخطى (media) · 0 تعارض · SMOKE OK**. اختبارات `hub-admin` / `hub-levels` / `tickets` عدّوا زي ما هما من غير أي تعديل.

### مستندات متأثرة (Task 4)
`TOKYO_HUB.md` (جدول 4 أزرار + قسم "اتشالوا في ux/slim-hub") · `USER_GUIDE.md` (4 مواضع: /ticket، /stats، فتح تذكرة، بطاقة المستوى) · `PROJECT_MAP.md` (صف `/tokyo`) · `docs/REACHABILITY.md` (صف `/stats hub` + بند 7).

---

## Owner fix (branch `fix/owner-infinite`, base `ux/slim-hub` `c33711f`, 2026-10-29)

المشكلة: مالك السيرفر مش بيتعرف كأونر وبيظهر المركز ٢ في لوحة المتصدرين. السبب: **٣ مصادر مختلفة** لـIDs الأونرز (ids ثابتة في الكود + env + guild.ownerId المهمل)، ورتبة "غير المحدودة" كانت id قديم من سيرفر قديم، وعرض `/rank` كان بيقول القيم الحقيقية بدل ∞.

### المصدر الواحد — `lib/owners.js` (Task A `591a1bc`)
- `resolveOwnerIds(client, guild)`: **guild.ownerId أولًا** (لو السيرفر معروف) → **OWNER_IDS من الـenv** — dedup، strings، نفس الترتيب كل مرة.
- `isOwnerUser(userId, client, guild)` — نفس القائمة.
- نقية (بتقرا env وقت الاستدعاء — نمط `lib/hub.js`) → الاختبارات تظبط env قبل الاستيراد.

### الـIDs الثابتة اللي اتشالت (grep evidence)
| المكان | قبل | بعد |
|--------|-----|-----|
| `cogs/leveling.js:70` | `OWNER_USER_IDS = ['1343208964971692042']` | `resolveOwnerIds(client, guild)` لكل تفاعل |
| `cogs/owner-commands.js:48` | `OWNER_IDS = ['1343208964971692042']` | `ownerGuard(client, interaction)` → resolver |
| `cogs/roles_access.js:10` | `SERVER_OWNER_ID \|\| '1343208964971692042'` | env فقط (`SERVER_OWNER_ID` + `OWNER_IDS`) |
| `cogs/leveling.js:63` | `UNLIMITED_LEVEL_ROLE_IDS = ['1539272561790287913']` (id من سيرفر قديم!) | env `UNLIMITED_LEVEL_ROLE_IDS` (فاصلة) — ولو فاضية → رتبة الـOwner من `DEFAULT_XP_BOOSTS` (`1558925098000449739`) |
| `scripts/at-phase5-tools.mjs:31` | `OWNER_MEMBER_ID = '1343208964971692042'` | CLI وسيط / `OWNER_MEMBER_ID` env / أول `OWNER_IDS` |
| `cogs/menu.js` (isOwner/isAdmin/dispatch) | قراءة env مباشرة | resolver (guild.ownerId + env) |

**grep إثبات:** `grep -rn "1343208964971692042|1539272561790287913" cogs/ lib/` → **صفر نتايج** بعد التعديل (الـids الباقية في cogs/lib كلها رتب/قنوات مش user ids). الـowner-auth lib نفسها (`buildOwnerChecker`/`isOwnerInteraction`) فضلة زي ما هي — بتاخد القائمة الجاهزة من الـresolver.

### ⚠️ البوابات اللي بقت تقبل مالك السيرفر (guild.ownerId) — قصد
- **`cogs/owner-commands.js`** → `/maintenance` · `/reload` · `/broadcast` · `/permissions-audit` · `/bot-status` · `/owner-log` (6 استدعاءات ownerGuard).
- **maintenance guard** (`client.maintenanceGuard`) — أثناء الصيانة مالك السيرفر بيعدي زي باقي الأونرز.
- **`cogs/menu.js`** → أزرار `ownerOnly` في `/tokyo-admin` (restart/status/log/broadcast/reload) + دخول الـadmin hub (`canUserAccessAdminAction`) + `registry.dispatch` ctx.
- **`cogs/leveling.js`** → عرض ∞ + `noCap` في add-xp/simulate-xp + حصانة remove-xp + تثبيت #١ في المتصدرين.
- **مفيش تغيير**: `cogs/backup.js` / `cogs/media.js` / `cogs/punisher.js` (لسه `client.ownerIds` = env) · `cogs/security_phase3.js` (env) · الـdashboard OAuth (`OWNER_IDS`) · `roles_access` whitelist (env وقت التحميل — مفيش guild متاح). لو عايز مالك السيرفر يتعرف فيهم كمان → قرار مالك منفصل.

### عرض ∞ (Task B `1bd2dd9`)
- `buildRankDisplay`: unlimited → `level/xp/total_xp = '∞'` (strings للعرض) + `realLevel`/`realXp` أرقام حقيقية للاستخدام الداخلي. غير كده زي ما هو.
- `/rank` للأونر: المستوى ∞ · إجمالي XP ∞ · الرتبة = مكانه الحقيقي · الحالة «👑 Owner / Unlimited» · التقدم «∞» + شريط ▰ ممتلئ (نفس نمط `lib/suggestions.js`). مسار "القيم الحقيقية للأونر" من ux/hub-redesign Task A اتشال (المالك طلبه).
- `/leaderboard`: صفوف الأونرز `Level ∞ • ∞ XP` (بدل MAX).
- قواعد كسب/حصانة الـXP زي ما هي والـXP الحقيقي بيتخزن عادي. `level-debug` (تشخيص المستويات في `/tokyo-admin`) بيقرا الـDB مباشرة → **بيفضل يعرض القيم الحقيقية للكل** عشان المالك يتأكد إن الـleveling شغال.

### ترتيب المتصدرين (Task C `e3683ba`)
- `pinOwnersToBoard(board, ownerIds)` جديد في `lib/leaderboard-sort.js`: حقن صفوف الأونرز الناقصة (XP صفر) + التثبيت — منطق واحد مشترك.
- `/leaderboard` و`ordinalFor` (رقم الرتبة في كارت /rank) الاتنين بنفس `resolveOwnerIds` → مالك السيرفر **دايمًا #١**، باقي الأونرز بالترتيب، والباقي حسب total_xp تنازلي. الـdashboard اتفتش: مفيش leaderboard فيه.

### زر التذاكر رجع (Task D `574ad84`) — وبعدين اتشال تاني (تحديث بطلب المالك)
- المالك عايز **بس** الإحصائيات والدليل متشالين — `ticket` رجع لـ`HUB_ACTIONS` و`public_home` (نفس الـid والـstyle والمكان: [بطاقتي، المتصدرين، غرفة خاصة، **تذكرة دعم**، اقتراح]) واتشال من `REMOVED_HUB_ACTIONS` → **الرسائل القديمة اللي فيها الزر رجعت تشتغل**. stats/help فضلوا في الـfallback الودود.
- فحص رسائل `/tokyo` الدائمة المعلّقة: **مفيش** سكريبت/cog بينشر public_home بقائمة أزرار ثابتة (grep على scripts/ + cogs/ + lib/hub.js) — اللوحة بتتولد مع كل `/tokyo`، فمفيش حاجة محتاجة refresh.

### 🔄 تحديث بطلب المالك — زر التذاكر اتشال تاني (بعد Task D)
- المالك طلب إزالة زر **🎟️ تذكرة دعم** من `/tokyo` كمان — بقى الصف الرئيسي **4 أزرار**: [بطاقتي، المتصدرين، غرفة خاصة، اقتراح] + صف الميديا الشرطي.
- `ticket` رجع لـ`REMOVED_HUB_ACTIONS` (مع توثيق الرحلة كاملة في تعليق الكود): اتشال في ux/slim-hub → رجع مؤقتًا في fix/owner-infinite Task D → اتشال نهائيًا بطلب المالك.
- **الرسائل القديمة** اللي فيها زر التذاكر بترد تاني الرد الودود: «الزر ده اتشال — اكتب /tokyo من جديد 🧭» — زي الإحصائيات والدليل بالظبط.
- وصف اللوحة الرئيسية اتنضف من ذكر التذاكر (زي ما كان في ux/slim-hub).
- `public_tickets` panel نفسها فضلة في الكود (السكربتات بتاعة قنوات الدعم المخصصة بتستخدمها) — نظام التذاكر نفسه **مش متأثر** (`ticket_open_select` خارج namespace الـ`at:`).
- الاختبارات: اتشال اختبار "الزر الراجع" واتحدّثت العقود (CORE_HOME_IDS=4، الأزرار القديمة 7، وصف اللوحة) → **708/708** (كانت 709 بعد Task D).

### سلسلة الاختبارات
| المرحلة | الالتزام | النتيجة |
|---------|---------|---------|
| Baseline (نهاية `ux/slim-hub` `c33711f`) | — | **693/693** |
| Task A `591a1bc` (+10 اختبارات `test/owners.test.js`) | `node --check` clean | **703/703** |
| Task B `1bd2dd9` (اختبارات ∞ محدثة +1) | `node --check` clean | **704/704** |
| Task C `e3683ba` (+4 اختبارات ترتيب) | `node --check` clean | **708/708** |
| Task D `574ad84` (+1 اختبار رجوع التذاكر) | `node --check` clean | **709/709** |
| 🔄 تحديث المالك (شيل زر التذاكر تاني، −1 اختبار) | `node --check` clean | **708/708** |

`npm run smoke` في كل مهمة: **28 اتحمّل · 1 اتخطى (media) · 0 تعارض · SMOKE OK**.

### خطوات يدوية للمالك
1. في `.env`: حط id المالك في `OWNER_IDS` (حتى لو guild.ownerId بيشتغل لوحده — عشان فحص الإقلاع يقول ✅ متطابقين)، وظبط `UNLIMITED_LEVEL_ROLE_IDS` على id رتبة الـOwner الحالية (`1558925098000449739`) أو سيبها فاضية (بترجع لنفس الرتبة تلقائيًا).
2. **إعادة تشغيل البوت** لتحميل التعديلات (مش اتعملت تلقائيًا).
3. بعد الإقلاع اتأكد من بلوك **👑 [Owners]** في اللوج: مالك السيرفر + OWNER_IDS + حالة رتب ∞.
4. جرّب: `/tokyo` → زر 🎟️ تذكرة دعم شغال تاني · `/rank` ليك → المستوى ∞ والرتبة #١ · `/leaderboard` → انت فوق بـ∞.
5. رسالة قديمة على ديسكورد: زر الإحصائيات/الدليل بيرد «الزر ده اتشال» — وزر التذاكر بيفتح اللوحة عادي.

---

## 💰🧠 إضافات قوية (2026-12-23) — Economy + AI Memory

### 1) نظام نقاط 𝐓𝐨𝐤𝐲𝐨 (Economy)
- **ملفات جديدة:** `lib/economy.js` (منطق خالص) · `lib/economy-db.js` (SQLite: `eco_users` / `eco_shop` / `eco_tx`) · `cogs/economy.js`.
- **كسب تلقائي:** 1–3 🪙 لكل رسالة (رسالة أقل من 4 حروف = 0)، بمهلة 30 ثانية بين كل رسالة ونقاطها. الرسائل اللي بتبدأ بـ`/` أو `!` مش بتحسب.
- **اليومية:** `/eco-daily` — 100 🪙 كل 24 ساعة + 25 بونص لكل يوم متواصل (بحد أقصى +150). السلسلة تنقطع بعد 48 ساعة.
- **التحويل:** `/eco-pay` (عضو + مبلغ، أقل 10 🪙) — مع منع التحويل لنفسك والرصيد بالسالب.
- **المتجر:** `/eco-shop-add` / `/eco-shop-remove` للإدارة + `/eco-shop` / `/eco-buy`. لو المنتج له رتبة: البوت يسندها؛ لو الإسناد فشل أو العضو عنده الرتبة → استرجاع كامل للنقاط.
- **لعبة العملة:** `/eco-coinflip` — راهن 10..5000 🪙 على heads/tails (يقبل شعار/كتابة)، الفوز يدفع 2× الرهان.
- **المتصدرين:** `/eco-top` — أغنى 10 أعضاء + ترتيبك.
- **الـHub:** زر **💰 نقاطي** في `/tokyo` → لوحة `public_economy` (رصيدي · اليومية · تحويل · المتجر · شراء · لعبة العملة · الأغنى). وقسم **💰 النقاط والاقتصاد** في `/tokyo-admin` → لوحة `admin_economy` (إضافة منتج · حذف منتج · منح/خصم نقاط).
- مودالات جديدة في `lib/hub.js`: `eco-pay` · `eco-buy` · `eco-coinflip` · `eco-shop-add` · `eco-shop-remove` · `eco-give` — وكلها محمية بقواعد `readModal` (int/min/max).
- `PUBLIC_MODALS` في `cogs/menu.js` اتضاف ليها `eco-pay` · `eco-buy` · `eco-coinflip`.
- ⚠️ بيانات الاقتصاد في `economy.db` جوه مجلد البيانات — على خطة Render المجانية الملفات مؤقتة (تتمسح مع كل deploy/restart). استخدم نسخة احتياطية (/export) أو قرص مدفوع لو عايزها دائمة.

### 2) 🧠 ذاكرة محادثة للمساعد الذكي (AI Memory)
- **ملف جديد:** `lib/ai-memory.js` — جدول `ai_memory` (SQLite) بيحفظ آخر 12 رسالة لكل عضو في كل سيرفر، والسياق المستخدم في الرد = آخر 6 رسائل (3 تبادلات) بشرط إن عمرها أقل من ساعتين.
- `lib/ai.js` → `askAI(question, username, { history })`: بيحقن الرسائل السابقة في المحادثة قبل السؤال الجديد (وبنفس تعليمات الهوية والفلترة).
- `cogs/ai_chat.js` و mention fallback في `index.js` بقوا يستخدموا `converseWithMemory` → البوت بقى يفتكر السياق ويجاوب على الأسئلة المتابعة.
- زر **🧹 مسح المحادثة** (`at:public:ai-reset` → أمر `ai-reset`) في الصف التاني من `/tokyo` — يمسح ذاكرة العضو بس.
- لو الذاكرة فشلت لأي سبب، الرد بيرجع تلقائيًا للسؤال المباشر بدون سياق (مفيش تعطيل للميزة).

### الاختبارات
- `npm test`: **734/734** (كان 708 — منها 5 كانوا فاشلين في hub-buttons بسبب عقد اللوحة القديم واتحدّثوا، + اختبارات اقتصاد وذاكرة جديدة).
- `npm run smoke`: **31 cog اتحمّل · 1 اتخطى (media) · 0 فشل · SMOKE OK**.

---

## ⚡ تسريع البوت (2026-12-23)

### 1) سبب «𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋 is thinking…» الطويل
- النموذج الأول في القائمة (`nemotron-3-ultra-550b`) كان بياخد أكتر من 12 ثانية ومبيرجعش رد.
- `cohere/north-mini-code:free` اتشال من OpenRouter (404) — كان بيضيّع وقت في كل سؤال.
- النماذج كانت بتتجرّب واحد ورا التاني من غير أي حد زمني، فكان ممكن تعلّق دقيقة أو أكتر.

### 2) إصلاحات السرعة
- `lib/ai.js`: ترتيب النماذج اتغيّر حسب قياس فعلي — `nemotron-3-nano-omni` الأول (حوالي 2 ثانية)، وبعده `nemotron-3.5-lightning`، وبعدين gemma، و`ultra-550b` آخر واحد. وشيلت `cohere` المش موجود.
- حد زمني: **6 ثواني** لكل نموذج و**12 ثانية** للمجموع — بعدها البوت يرد برسالة فشل بدل ما يفضل «thinking».
- تشغيل النماذج بالتوازي (hedging): لو النموذج الأول اتأخر عن **2.5 ثانية**، البوت يبدأ اللي بعده على طول — وأول رد يخلص هو اللي يطلع للمستخدم.
- تفعيل `provider: { sort: 'throughput' }` عشان OpenRouter يختار أسرع مزوّد.
- إصلاح خطأ `const content` اللي كان بيرمي استثناء لما النموذج يرجّع `reasoning` بدون `content`.
- تقليل أقصى طول للرد من 600 إلى 450 توكن عشان الرد يخلص أسرع.
- `cogs/ai_chat.js`: `deferReply` بقى بـ`flags: MessageFlags.Ephemeral` (الطريقة الجديدة في discord.js).
- `index.js`: listeners التفاعلات (`componentInteraction`) بقوا يشتغلوا **مع بعض** بدل واحد ورا التاني — الضغطة مكانتش بتستنى كل الكوجات اللي قبلها.
