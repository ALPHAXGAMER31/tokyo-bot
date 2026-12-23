# 🧹 تقرير الـDead Exports (ux/polish — Task Q · مُحدَّث: chore/final-cleanup — Task T)

> **تاريخ:** 2026-10-28 · **البرانش:** `ux/polish` → التنفيذ على `chore/final-cleanup` · **المنهجية:** مسح آلي
> (regex على `export function/const/class/{...}` في `lib/*.js` + `cogs/*.js` = 69 ملف،
> مقابل كل ملفات الـJS في الريبو = 146 ملف شاملة `index.js` و`scripts/` و`test/`،
> مستبعد `node_modules` و`.git` و`data/`) + تدقيق يدوي بـ`git grep` على الحالات المهمة.
>
> **قاعدة القرار:** مفيش حاجة اتحذفت من التقرير ده غير `echoToCommandChannel()`
> (تحت). الباقي **للمالك يقرر** — القرارات في الآخر.
>
> **🆕 تحديث Task T (chore/final-cleanup, 2026-10-28):** نُفِّذت التوصيات 1 و2 —
> إعادة التحقق بـ`git grep -w` على الريبو كله (شامل `import()`) قبل كل تعديل.
> التفاصيل والدليل في §2/§3 تحت.

---

## 1) اتحذفت فعلاً في Task Q

| الرمز | المكان | الدليل |
|---|---|---|
| `echoToCommandChannel()` | كانت في `cogs/command_channel.js:101` | `git grep echoToCommandChannel` على الريبو كله: التعريف + ذكر توثيقي في `CHANGES.md` و`PROJECT_MAP.md` بس — **صفر استدعاء في أي كود**. معاها سطر الهيدر القديم اللي كان بيوصف سلوك مش موجود |

ملاحظة: `EmbedBuilder` بيفضل مستخدم في نفس الملف (embed زر `setcommandchannel`) — الاستيراد فاضل وسليم.

---

## 2) 🟢 آمن للحذف — ✅ نُفِّذ في Task T

| الرمز | المكان | الحالة |
|---|---|---|
| `buildActionRow()` | كانت في `lib/menu-registry.js:203` | ✅ **اتحذفت** — إعادة التحقق: `git grep -wn buildActionRow` على كود/اختبارات = صفر مراجع (سوى ذكر توثيقي في `CHANGES.md`/`docs`). وحذفها وحدها خلّى **`ActionRowBuilder` مستورد وبدون مستخدم** في الملف (كان مستخدمًا فيها فقط: `git grep -n ActionRowBuilder` = السطر 31 import + سطر 204 داخلها) → اتحذف هو كمان من الـimport |

---

## 3) 🟡 الـ`export` ميت لكن الرمز حي (مستخدم داخلياً في نفس الملف) — ✅ نُفِّذ في Task T

الرمز نفسه بيشتغل — **كلمة `export` بس هي الزيادة**. في Task T اتشالت كلمة `export` من كل الصفوف تحت (ما عدا `peekMemberLevel` — مقصودة) بعد إعادة تحقق `git grep -wn` لكل رمز على الريبو كله: الاستخدام الوحيد بره التعريف = داخل نفس الملف (سطور الاستخدام مذكورة كدليل)، وصفر مراجع خارجية في `cogs`/`lib`/`index.js`/`scripts`/`test`/`package.json` وحتى الـ`import()` الديناميكي.

### في `lib/` — كلها: `export` اتشالت، الرمز حي داخلياً
| الرمز | المكان | دليل إعادة التحقق (بعد التعديل) |
|---|---|---|
| `createDashboardRouter()` | `lib/dashboard-server.js` | بيتركّب داخلياً (`app.use('/dashboard', createDashboardRouter(...))` — مونتّة وشغالة) |
| `modalIdFor()` | `lib/hub.js` | مستخدمة في نفس الملف (`setCustomId(modalIdFor(name))`) |
| `MEDIA_PANELS` | `lib/hub.js` | مستخدمة في نفس الملف (`isMediaGated` → `MEDIA_PANELS.has(key)`) |
| `schemaIssues()` | `lib/legacy-db.js` | مستخدمة داخلياً (داخل `schemaIssuesForFiles` وmerge) — ملاحظة: `schemaIssuesForFiles` **ما اتلمستش** لأنها مستخدمة في `scripts/migrate-legacy-db.js` + اختبارات |
| `LOG_FOOTER` | `lib/logstyle.js` | مستخدم كقيمة default لبرامتر footer |
| `getSuggestionById()` | `lib/suggestions-db.js` | مستخدمة داخلياً بعد `info.lastInsertRowid` |
| `buildApprovalBar()` | `lib/suggestions.js` | مستخدمة داخلياً (`const bar = buildApprovalBar(counts)`) |
| `PENDING_CHANNEL_PREFIX` | `lib/tickets-db.js` | مستخدمة في 3 مواضع داخلية (channel_id + استعلامات LIKE) |
| `DEFAULT_CATEGORIES` | `lib/tickets.js` | مستخدمة داخلياً (slice + map للعرض) |
| `isSafeBackgroundUrl()` | `lib/welcome-canvas.js` | مستخدمة داخلياً قبل تحميل خلفية |

### في `cogs/` — كلها: `export` اتشالت، الرمز حي داخلياً
| الرمز | المكان | دليل إعادة التحقق (بعد التعديل) |
|---|---|---|
| `BRAND_STATS_ID` | `cogs/branding.js` | مستخدم في setCustomId + فلتر التفاعل |
| `saveGameRooms()` | `cogs/game_community.js` | مناداة داخلياً عند `changed` |
| `gameVoiceName()` | `cogs/game_community.js` | مناداة داخلياً في إنشاء الرومات |
| `voiceOverwrites()` | `cogs/game_community.js` | مناداة داخلياً في permissionOverwrites |
| `GAME_CHAT_CATEGORY` | `cogs/game_community.js` | مستخدم داخل الملف + داخل `GAME_CHAT_CATEGORY_ALIASES` |
| `GAME_CHAT_CATEGORY_ALIASES` | `cogs/game_community.js` | مستخدم في 3 فلاتر category داخلية |
| `GAME_CHAT_PREFIX` / `GAME_CHAT_SUFFIX` | `cogs/game_community.js` | مستخدمين في تركيب اسم روم الشات |
| `HIDE_EMPTY_DELAY` | `cogs/game_community.js` | مستخدم في setTimeout الإخفاء |
| `GAME_REFRESH_ID` / `GAME_CLEAR_ID` / `GAME_JOIN_ID` | `cogs/game_rooms.js` | مستخدمين في setCustomId + فلتر الـcomponentInteraction |
| `runDbCheck()` | `cogs/infrastructure.js` | مناداة داخلياً (setTimeout + setInterval مجدولين) |
| `queryWeeklyTicketReport()` | `cogs/levels_logs.js` | مناداة داخلياً في التقرير الأسبوعي |
| `getDistube()` | `cogs/media.js` | سطر `export { getDistube };` المستقل **اتحذف بالكامل** — الرمز حي ومنادى داخلياً في مرتين |
| `isOwnerId()` | `cogs/security_phase3.js` | مناداة داخلياً في 9 مواضع |
| `peekMemberLevel()` | `cogs/leveling.js` | ⚠️ **مقصودة — متلمستش**: اتضافت في Task P وبتتوصّل للـhub عبر `client.levelingPeek` جوه `setup()` — الـexport عمداً عشان الاختبارات والتوثيق |

---

## 4) 🔵 اختبار-فقط (مستخدمة في `test/` بس — غالباً + استخدام داخلي)

دي مش ميتة — هي **سطح اختبار** للوحدات المعقدة (تنظيم، تاكيد، حسابات). الحذف هيكسر اختبارات من غير مكسب حقيقي. **التوصية: تفضل زي ما هي.**

| الملف | الرموز |
|---|---|
| `lib/backup.js` | `sanitizeArchiveName` (53)، `verifyBundle` (153)، `isLikelyCorruptBackup` (183) |
| `lib/data-dir.js` | `dataFile` (44)، `welcomeSettingsPath` (63) |
| `lib/hub.js` | `MEDIA_ACTIONS` (63)، `MODALS` (477) |
| `lib/legacy-db.js` | `listTables` (16)، `tableRowCounts` (23) |
| `lib/leveling-admin.js` | `normalizeXpGain` (23) |
| `lib/leveling-db.js` | `cooldownAllows` (75)، `markCooldown` (81)، `shouldAwardXpFromCooldown` (88) |
| `lib/menu-registry.js` | `menuButton` (51)، `selectOption` (70)، `buttonToBuilder` (180)، `buildSelectMenu` (191) |
| `lib/message-utils.js` | `isAdminTypeCommand` (41) |
| `lib/owner-auth.js` | `isOwnerUser` (32) |
| `lib/owner-log.js` | `getRecentOwnerActionsForUser` (71) |
| `lib/queue.js` | `ActionQueue` (20)، `RateLimiter` (99)، `BackoffPolicy` (152)، `withRetry` (179)، `buildLimiter` (209)، `createGuildQueue` (217) |
| `lib/role-guards.js` | `isDangerousRole` (51) |
| `lib/security-db.js` | `listSecurityEvents` (185)، `getRecentSecurityEvents` (194)، `countSecurityEvents` (206)، `getBackup` (251)، `deleteBackup` (266)، `countBackupsForGuild` (270) |
| `lib/security-phase3-db.js` | `addBotWhitelist` (162)، `removeBotWhitelist` (169) |
| `lib/security.js` | `DEFAULT_LIMITS` (26)، `isOverThreshold` (119)، `summarizeSuspiciousActivity` (137)، `buildLockdownPatch` (195)، `applyLockdownBits` (270) |
| `lib/stats.js` | `formatBytes` (15)، `formatPercent` (40)، `cpuUsageSummary` (56)، `memorySummary` (84)، `pingQuality` (251) |
| `lib/suggestions-db.js` | `listSuggestions` (181)، `getNextActionNumber` (284) |
| `lib/suggestions.js` | `STATUS_COLOR` (12)، `VOTE_EMOJI` (28) |
| `lib/tickets-db.js` | `nextTicketNumber` (130)، `openTicket` (192)، `listTicketsForUser` (228)، `nextTicketMessageNumber` (297)، `listTicketParticipants` (351)، `isTicketParticipant` (359) |
| `lib/tickets.js` | `renderPanelOptions` (48) |
| `lib/verification-db.js` | `deleteVerificationConfig` (99)، `countVerificationAttempts` (117)، `getRecentVerificationAttempts` (123) |
| `lib/verification.js` | `meetsAccountAgeRequirement` (85) |
| `lib/welcome-canvas.js` | `englishOrdinal` (28) |
| `lib/welcome-db.js` | `deleteWelcomeConfig` (122)، `listWelcomeConfigs` (127) |
| `lib/welcome-utils.js` | `getMemberCount` (1)، `getWelcomeMemberNumber` (14) |
| `lib/welcome.js` | `ARABIC_DIGITS` (9)، `arabicOrdinal` (12) |
| `cogs/game_community.js` | `GATHER_PREFIX` (30)، `JOIN_PREFIX` (31)، `OPEN_BANNER_TITLE` (36)، `gameSlug` (101)، `gameChatName` (107)، `gameEmoji` (115)، `roomOverwrite` (120)، `chatOverwrites` (136)، `buildGatherEmbed` (176)، `buildGatherRow` (194)، `buildOpenBanner` (203) |
| `cogs/security_phase3.js` | `spamHit` (125)، `hostFromUrl` (149)، `isTrustedHost` (158)، `classifyLink` (162)، `enforceUnverifiedLockdown` (533)، `enforceVerifyChannelGuard` (574) |
| `cogs/welcome.js` | `isVerificationGated` (85) |

### export اختباري مقصود (من غير التقرير ده)
| الرمز | المكان | السبب |
|---|---|---|
| `_pendingConfirms` | `cogs/menu.js:240` | هوك اختبار لمهمة P — بيخلي الاختبارات تحاكي انتهاء صلاحية التأكيد من غير انتظار 30 ثانية |

---

## 5) 📎 خارج نطاق المسح (غير مُصدَّرة — للأمانة)

| الرمز | المكان | الحالة |
|---|---|---|
| `getCmdChannel()` | `cogs/command_channel.js:35` | دالة محلية معرّفة ومش متنادى (مش export فمسّهاش السكانر) — لو هتنضف تتحذف مع سطر 36-38، قرار مالك |

---

## 6) التوصيات (قرارات مالك)

1. ~~**آمن فوراً:** حذف `buildActionRow` من `lib/menu-registry.js` (§2).~~ ✅ **نُفِّذ في Task T** (مع الـ`ActionRowBuilder` اليتيم).
2. ~~**تنظيف منخفض المخاطرة:** شيل `export` من الرموز في §3 (ما عدا `peekMemberLevel` — مقصودة).~~ ✅ **نُفِّذ في Task T** — 17 رمز (10 في lib + 7 مجموعات في cogs) + حذف سطر `export { getDistube };` المستقل.
3. **سياسة:** الرموز في §4 تفضل زي ما هي — سطح اختبار مشروع. (اتلمستش في Task T)
4. أي حذف جاي يفضّل يتم في برانش صغير لوحده مع تشغيل السويت كامل.

### 📊 ملخص التنفيذ (Task T)

- **الحذف الكامل:** `buildActionRow()` + `ActionRowBuilder` من imports `lib/menu-registry.js` (صفر مراجع، مؤكد بـ`git grep -wn`).
- **شيل `export` فقط:** 17 رمز حي داخلياً (القوائم في §3) + سطر `export { getDistube };` في `cogs/media.js`.
- **اتلمستش عمداً:** `peekMemberLevel` (مقصودة للـhub/الاختبارات)، كل §4 (سطح اختبار)، `getCmdChannel` (§5 — غير مُصدَّرة أصلًا، قرار مالك).
- **الحجم:** 17 ملف، `25 insertions / 32 deletions` (صافي −7 أسطر — غالبها استبدال `export function/const` → `function/const`).
- **الاختبارات قبل/بعد:** 684 / 684 (صفر اختبار اتعطل — ولا رمز من المتعديلة كان عندها اختبار خارجي).
- **الحماية من الكسر:** `node --check` نضيف على الـ17 ملف؛ السويت 684/684؛ السموك 28 cogs / 0 فشل.

---

## 🖥️ إعادة تشغيل المسح (للمرجعية)

المنهجية نفسها: regex على تعريفات الـexport في `lib/*.js` + `cogs/*.js`، ثم عدّ الكلمات بحدود كلمات (`\b`) في كل ملفات الريبو، وخصم سطر التعريف من ملف التعريف، وتصنيف المراجع: كود / اختبار / لا شيء.
