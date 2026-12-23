# 🗺️ REACHABILITY — تقرير وصول كل أمر Slash (REPORT ONLY)

> **تقرير توثيقي فقط** — كل قرار حذف/إضافة زر/مودال هنا قرار **بيد المالك**. مفيش أي الكود اتغيّر بسبب الملف ده.
>
> التحقق تم يدويًا يوم **2026-10-28** على فرع `ux/hub-redesign` (بعد Task E، الاختبارات 617/617 خضراء) — من الأكواد نفسها بأرقام سطور فعلية.

---

## 1) الحقائق الثابتة (بأدلة سطرية)

| # | الموضوع | الحقيقة | الدليل |
|---|---------|---------|--------|
| ١ | المسجَّل فعليًا في ديسكورد | **بس `/tokyo` و `/tokyo-admin`** | `index.js#syncCommands` (L149+) بفلتر `shouldKeepCommand` (L158)؛ و `lib/menu.js` L83-90 (`ALLOWED_COMMAND_NAMES = { at, tokyo-admin }`) |
| ٢ | كتابة `/name` كرسالة/mention | مدعوم **بس** للاثنين دول — أي أمر تاني بيرد تلميحة الـHub (Task D) | `index.js` handleChannelSlash؛ بوابة L355 (`!shouldKeepCommand` → hint) |
| ٣ | أوامر الـcogs | كل cog يضع أمره في `client.slashCommands` (ماب داخلي) بلا ترقيم في ديسكورد | كل ملف: `client.slashCommands.set(...)` |
| ٤ | مسارات الوصول الحقيقية | ٣ بس: **زر `cmd`** (يستدعي الأمر داخليًا + `subcommand` ثابت) · **modal** (`MODALS.command` — يستدعي أمرًا عند الإرسال) · **reg** (عنصر registry مسجَّل من cog) | `lib/hub.js`: HUB_ACTIONS (L84-157)، MODALS (L447-506)؛ ديسمبر `cogs/menu.js` |
| ٥ | الميديا | `cogs/media.js` أصلًا لا يتحمّل لو `MEDIA_ENABLED ≠ 'true'` — أوامره لا توجد ولا في الماب ولا في ديسكورد | `index.js` L102-116؛ `MEDIA_ACTIONS`/`isMediaGated` في `lib/hub.js` L63-77 |
| ٦ | أمان أزرار `cmd` | الأمان من الـdispatcher: admin-scope → `isAdmin`، `ownerOnly` → `resolveOwnerIds` (guild.ownerId أولًا ثم OWNER_IDS — `lib/owners.js`)، الإجراءات الخطرة → خطوة ✅ تأكيد (Task C) | `cogs/menu.js` handleHubButton + runResolvedAction |

**النتيجة المحسومة:** أي أمر غير `/tokyo` و `/tokyo-admin` في الجدول التالي = **مسار الكتابة مقفول عليه بالكامل**، وإذن وصوله الوحيد الممكن هو زر/مودال من المركز. مفيش زر ومفيش مودال = أمر ميت فعلاً.

---

## 2) الجدول الشامل — كل أمر Slash مع كل مساراته

الأعمدة: **ديسكورد؟** = ظاهر في قائمة `/` للمستخدم · **زر؟** = متاح من أزرار `/tokyo` أو `/tokyo-admin` (بين قوسين الـsubcommand المثبّت) · **كتابة؟** = مسار الكتابة.

| الأمر | تعريف (ملف:سطر) | ديسكورد؟ | زر؟ | كتابة؟ | الحكم الأولي |
|-------|-------------------|----------|------|---------|---------------|
| `/tokyo` | cogs/menu.js (من buildMasterRegistrationPlan) | ✅ | ✅ (الأمر نفسه) | ✅ | سليم |
| `/tokyo-admin` | cogs/menu.js | ✅ | ✅ | ✅ | سليم |
| `/rank` | leveling.js:106 | ❌ | ✅ (بلا user — بطاقة دائماً) | ❌ | سليم |
| `/leaderboard` | leveling.js:170 | ❌ | ✅ (بلا limit) | ❌ | سليم |
| `/stats hub` | stats.js:78+90 | ❌ | ❌ (الزر اتشال من `/tokyo` — ux/slim-hub؛ الـbuilder فضل لأن `test/stats.test.js` بيستخدمه) | ❌ | مش قابل للوصول من `/tokyo` |
| `/stats bot` | stats.js:81 | ❌ | ❌ | ❌ | غير متاح؛ مقترح ↓ |
| `/stats server` | stats.js:84 | ❌ | ❌ | ❌ | غير متاح؛ مقترح ↓ |
| `/stats ping` | stats.js:87 | ❌ | ❌ | ❌ | غير متاح؛ مقترح ↓ |
| `/level-config list` | leveling.js:235+247 | ❌ | ✅ (زر level-config — subcommand list) | ❌ | سليم |
| `/level-config add` · `remove` | leveling.js:238+243 | ❌ | ❌ | ❌ | ⚠️ مشتبه ↓ |
| `/level-config boost-add` · `boost-remove` · `boost-list` | leveling.js:250+255+259 | ❌ | ❌ | ❌ | ⚠️ مشتبه ↓ |
| `/add-xp` ⚠️ | leveling.js:372 | ❌ | ~~❌~~ → ✅ (زر level-add-xp → modal — **Task L**) | ❌ | ~~مشتبه↓~~ → **اتحلّ (Task L)** |
| `/remove-xp` ⚠️ | leveling.js:403 | ❌ | ~~❌~~ → ✅ (زر level-remove-xp → modal — **Task L**) | ❌ | ~~مشتبه↓~~ → **اتحلّ (Task L)** |
| `/set-level` ⚠️ | leveling.js:343 | ❌ | ~~❌~~ → ✅ (زر level-set → modal — **Task L**) | ❌ | ~~مشتبه↓~~ → **اتحلّ (Task L)** |
| `/reset-level` ⚠️ | leveling.js:330 | ❌ | ~~❌~~ → ✅ (زر level-reset → تأكيد ✅/❌ → modal — **Task L**) | ❌ | ~~مشتبه↓~~ → **اتحلّ (Task L)** |
| `/level-debug` ⚠️ | leveling.js:438 | ❌ | ~~❌~~ → ✅ (زر level-debug cmd مباشر — **Task L**) | ❌ | ~~مشتبه↓~~ → **اتحلّ (Task L)** |
| `/simulate-xp` ⚠️ | leveling.js:468 | ❌ | ~~❌~~ → ✅ (زر level-simulate → modal — **Task L**) | ❌ | ~~مشتبه↓~~ → **اتحلّ (Task L)** |
| `/set-logs` | logger.js:48 | ❌ | ✅ (زر → modal «ID القناة») | ❌ | سليم |
| `/roles manage` | roles_manager.js:48+51 | ❌ | ✅ (زر roles — subcommand manage) | ❌ | سليم |
| `/roles view-role` | roles_manager.js:53 | ❌ | ❌ (يحتاج خيار role) | ❌ | غير متاح؛ مقترح ↓ |
| `/suggest` | suggestions.js:161 | ❌ | ✅ (زر → modal نص الاقتراح) | ❌ | سليم |
| `/suggest-config view` | suggestions.js:219+243 | ❌ | ✅ (زر suggest-config — subcommand view) | ❌ | سليم |
| `/suggest-config set` | suggestions.js:222 | ❌ | ❌ (خيارات متعددة معقدة) | ❌ | غير متاح؛ مقترح ↓ |
| `/suggest-action` ⚠️ | suggestions.js:344 | ❌ | ❌ | ❌ | ~~مشتبه ↓ (مكرّر)~~ → 🗑️ **اتشال (Task M)** |
| `/export` | backup.js:198 | ❌ | ✅ (زر backup-export — Task C) | ❌ | سليم |
| `/import` ⚠️ | backup.js:233 | ❌ | ❌ (يحتاج مرفق ملف — المودال لا يدعم الملفات) | ❌ | مشتبه ↓ |
| `/backup-db list` | backup.js:356+362 | ❌ | ✅ (زر backup-db) | ❌ | سليم |
| `/backup-db create` | backup.js:356+359 | ❌ | ✅ (زر backup-db-create — Task C) | ❌ | سليم |
| `/restart` | backup.js:425 | ❌ | ✅ (زر + تأكيد) | ❌ | سليم |
| `/maintenance` | owner-commands.js:75 | ❌ | ✅ (زر ownerOnly → modal mode+reason + تأكيد) | ❌ | سليم |
| `/reload` | owner-commands.js:125 | ❌ | ✅ (زر ownerOnly → modal cog + تأكيد) | ❌ | سليم |
| `/broadcast` | owner-commands.js:186 | ❌ | ✅ (زر ownerOnly → modal message+target + تأكيد) | ❌ | سليم |
| `/permissions-audit` | owner-commands.js:278 | ❌ | ✅ (زر owner-perms ownerOnly) | ❌ | سليم |
| `/bot-status` | owner-commands.js:341 | ❌ | ✅ (زر owner-status ownerOnly) | ❌ | سليم |
| `/owner-log` | owner-commands.js:372 | ❌ | ✅ (زر owner-log ownerOnly) | ❌ | سليم |
| `/setcommandchannel` | command_channel.js:58 | ❌ | ✅ (زر command-channel → modal «ID القناة») | ❌ | سليم |
| `/unsetcommandchannel` ⚠️ | command_channel.js:92 | ❌ | ~~❌~~ → ✅ (زر unsetcommandchannel cmd مباشر جنب command-channel — **Task L**) | ❌ | ~~مشتبه↓~~ → **اتحلّ (Task L)** |
| `/state` ⚠️ | command_channel.js:105 | ❌ | ❌ | ❌ | ~~مشتبه↓~~ → 🗑️ **اتشال (Task M)** |
| `/press` ⚠️ | command_channel.js:158 | ❌ | ❌ | ❌ | ~~مشتبه↓~~ → 🗑️ **اتشال (Task M)** |
| `/play` 🎵 | media.js:489 | ❌ | ✅ (زر → modal query) | ❌ | سليم (شرطي) |
| `/stop` · `/skip` · `/queue` · `/loop` 🎵 | media.js:691+716+747+940 | ❌ | ✅ (أزرار؛ queue/loop بdefaults) | ❌ | سليم (شرطي) |
| `/reciters` · `/surah` · `/search` 🎵 | media.js:1026+1081+1142 | ❌ | ✅ (surah بreciter الافتراضي؛ search modal) | ❌ | سليم (شرطي) |

🎵 = كلها مشروطة بـ `MEDIA_ENABLED='true'`؛ لو مقفول: الـcog مش محمَّل خالص (index.js L113) وأزراره مفلترة والرد القديم «مقفولين».

**ملاحظة على الـcogs الأخرى** (tickets/verification/welcome/security/honeypot/punisher/private_categories/games/levels_logs …): مفيش فيها أوامر Slash إطلاقًا — هي أنظمة أزرار نقية وتشتغل تمامًا عبر الـHub (`reg`). والاستثناء الشرطي الوحيد `media.js` المذكور فوق.

---

## 3) المشتبه فيهم — تفصيل + جدوى التنفيذ (المقترحات على المالك)

> **قاعدة العملية لو قرر المالك الإضافة:** كل زر `cmd` مع `subcommand` ثابت يُستخدم في الـdispatcher. الزر بلا خيارات = دورة واحدة. الـModal يدعم نصوص/أرقام — **لا يدعم رفع مرفق ملف** (قيود discord.js v14).

| المشتبه | واقفة الآن | جدوى زر/مودال | اقتراحي (اختيار المالك) | خطر الإحياء |
|---------|------------|----------------|-------------------------|--------------|
| `/add-xp` | ميت | متوسط — modal: user-ID + amount (الـmodal لا يدعم منشن user) | زر في قسم المستويات؛ أو **حذف** لو مش مستخدم | ضعيف — لكن ID غلط ممكن يضرب عضو خطأ |
| `/remove-xp` | ميت | متوسط (مثل add-xp) | نفس القرار | ضعيف |
| `/set-level` | ميت | متوسط (مودال: user-ID + level) | نفس القرار | ضعيف |
| `/reset-level` | ميت | متوسط (مودال: user-ID) + ينفع يضيفه CONFIRM_REQUIRED | نفس القرار | ضعيف |
| `/level-debug` | ميت + **بلا خيارات** | **سهل جدًا** — زر `cmd` ownerOnly في «أدوات المالك» | زر، أو حذف | ضعيف (عرض معلومات DB) |
| `/simulate-xp` | ميت | متوسط (مودال: user-ID + نص) | يبقى زر مالك للتجربة، أو حذف | ضعيف |
| `/level-config add·remove·boost-*` | 5 من 6 subcommands غير قابلة للوصول (بس list مثبّت) | **سهل جدًا** — panel فرعي بأزرار `cmd` + subcommand (نفس آلية سطر list) | لوحة فرعية «إعدادات المستويات» بعد زر list، أو يبقى زي ما هو | ضعيف |
| `/suggest-action` | ~~ميت — **مكرر**...~~ | — | ~~**حذف مرشح**~~ → 🗑️ **اتشال فعلاً في `ux/finish` Task M** | ⚠️ **تصحيح للادعاء**: التقرير قال «مفيهوش أي gate» — الصح إن الأمر كان فيه فحص `isStaff` وقت التنفيذ (owner/admin/staff-role — suggestions.js L364 قبل الحذف). اتشال لأنه **ميت ومكرر** لأزرار `suggest_status_*` على الامبد نفسه، مش بسبب غياب gate |
| `/export` | **متاح** (زر Task C) | — | لا تغيير | — |
| `/import` | **ميت تمامًا** — يحتاج مرفق ملف، والمودال لا يدعم | **غير ممكن كزر** (قيود ديسكورد) | يبقى كود احتياطي معتمدًا على `/backup-db` للتشغيل؛ والاستعادة اليدوية من الملفات على السيرفر | صفر (ميت) |
| `/backup-db create·list` | **متاحان** (زران Task C) | — | لا تغيير | — |
| `/unsetcommandchannel` | ميت + **بلا خيارات** | **سهل جدًا** — زر `cmd` في «الأنظمة» جنب قناة الأوامر | زر، أو حذف | ضعيف |
| `/state` | ~~ميت — لوحة welcome-config تعرض نفس المعلومات...~~ | — | ~~**حذف مرشح**~~ → 🗑️ **اتشال فعلاً في `ux/finish` Task M** (مكرر للوحة 👋 welcome-config — وهي admin-gated، بينما الأمر نفسه بلا gate — فالحذف أأمن) | ضعيف — والأمر نفسه **بلا gate** (بدون default permissions) — ده اللي خلّى الحذف القرار الصح |
| `/press` | ~~ميت — أداة debug...~~ | — | ~~**حذف مرشح بقوة**~~ → 🗑️ **اتشال فعلاً في `ux/finish` Task M** | كان **عالي لو رجع** — الـhandler كان بيعمل proxy لكل فحص صلاحيات → true دائمًا (command_channel.js L224-242 قبل الحذف). ملاحظة للسجل: رغم فلاغ `setDefaultMemberPermissions(Administrator)`، الفحص الفعلي وقت التنفيذ كان مُعطَّل بالـproxy — التصحيح لادعاء سابق إن الفلاغ وحده كان بيحميه |

---

## 4) أزرار `reg` — إثبات كل هدف

كل مِن 16 هدفًا `reg` في `lib/hub.js` تحقق أنه مسجَّل فعلاً من الـcogs:

| `reg` target | المُسجِّل (سطر) | وظيفته |
|--------------|------------------|--------|
| `ticket:config:open` | tickets.js:529 | إعدادات التذاكر |
| `verify:config:open` | verification.js:198 | إعدادات التحقق |
| `welcome:config:open` | welcome.js:280 | إعدادات الترحيب |
| `security:config:open` | security.js:596 | إعدادات الحماية |
| `security:lockdown:enable` / `:disable` | security.js:709 / 734 | قفل/فتح السيرفر |
| `security:backups:list` / `:create` | security.js:616 / 646 | نسخ الحماية |
| `punisher:dashboard:open` / `:status:open` | punisher.js:668 / 703 | لوحة الإشراف |
| `pc:create / join / manage / history / help / admin` | private_categories.js:1342-1367 | الغرف الخاصة |

الأزرار الـ16 كلها حيّة تستجيب فعليًا — ودرس تعارض المستمعات (listener overlap) المرتبط بهذا النظام موجود في `OVERLAP.md`.

---

## 5) ملاحظات جانبية اكتشفت أثناء الفحص (REPORT ONLY)

1. **نص قديم في الدليل** (`lib/menu.js` بعد Task E): وصف `buildHelpEmbed` يذكر «اضغط أي زر من `/menu` للتنقل» ووصف `buildStaffHelpEmbed` يذكر «استخدم `/mod-menu`» — **أوامر مش موجودة من زمان**. ~~النص ما اتغيّرش (قاعدة عدم تغيير السلاسل)؛ تعديله غلق حاجة user-facing — **قرار المالك**~~. **✅ اتصلّح في `ux/finish` Task K**: النصين بقوا `/tokyo` و `/tokyo-admin` (وusage strings في الكوجات كذلك — tickets/security/welcome/verification/punisher، وأمثلة embed قناة الأوامر).
2. **عدم اتساق مسار قاعدة البيانات**: `cogs/punisher.js` يفتح `punisher.db` في الجذر بينما `cogs/tickets.js` يقرأ `data\punisher.db` — ملفات مختلفة فعلاً → خطر انفصال بيانات (سياسة ديراكتوري مع ملفات أحوّاش)؛ يحتاج قرار موحّد.
3. ~~**gate مفقود على `suggest-action`**: الأمر لا يملك `setDefaultMemberPermissions` ولا فحص isAdmin في التنفيذ...~~ → **تصحيح للادعاء + الحل**: عند إعادة الفحص في `ux/finish` Task M طلع إن الأمر كان **فيه** فحص `isStaff` وقت التنفيذ (owner/admin/staff-role — suggestions.js L364 قبل الحذف) — ادعاء «مفيش gate» كان **غلط**. برضه اتشال في Task M لأنه ميت ومكرر لأزرار `suggest_status_*`؛ فالموضوع بقى أكاديمي.
4. **`/stats ping` يرد ephemeral** بينما `bot`/`server`/`hub` يردون علني — لا مشكلة الآن (غير قابل للوصول)، لكن ليُراعى لو أُضيف زر للشاشات.

---

## 6) قائمة قرارات المالك (تُتمم في اجتماع النتيجة)

> **تحديث `ux/finish` (2026-10-28):** بنود المستويات (1-3) والبنود 4-6 اتنفذوا فعلاً — 1-2 في **Task L** (لوحة 📈 المستويات + زر إلغاء قناة الأوامر)، و4-5 في **Task M** (حذف `suggest-action`/`state`/`press` مع تصحيح ادعاء الـgate على suggest-action — شوف §5 بند 3)، و6 توثّق في USER_GUIDE.md.

1. مشتبهين قابلين للزر (سهل): `level-debug` · `unsetcommandchannel` → ✅ **اتنفذ (Task L)**
2. مشتبهين قابلين للمودال (متوسط، ID بدل منشن): `add-xp` · `remove-xp` · `set-level` · `reset-level` · `simulate-xp` → ✅ **اتنفذ (Task L)** — بمنشن أو ID (أفضل من الافتراض)
3. مشتبهين قابلة للوحة فرعية (سهل): `level-config` subs (add/remove/boost-*) → ⏳ زي ما هي — مش من نطاق `ux/finish` (اللوحة الجديدة 📈 بتوصل لـlevel-config list والأدوات الأساسية)
4. مشتبه مرشح **للحذف بدون بديل**: `suggest-action` (مكرّر) · `state` (مكرّر) — والثاني بلا gate → ✅ **اتنفذ (Task M)**
5. مشتبه مرشح **للحذف بقوة**: `press` (bypass صلاحيات) — ولا ننصح بإحيائه → ✅ **اتنفذ (Task M)**
6. `import`: لا يصبح زرًا (قيود ديسكورد) — يظل كودًا احتياطيًا أو يُدار يدويًا خارج البوت → ✅ **توثّق (Task M)**: ملاحظة استخدام يدوي في USER_GUIDE.md
7. غير قابلة للوصول بسبب خياراتها: `/stats bot·server·ping·hub` (زر الـhub نفسه اتشال في ux/slim-hub — الـbuilder فضل مشترك إليه في `test/stats.test.js`) · `/roles view-role` · `/suggest-config set` — تبقى كما هي أو تُراجع في أي مراجعة مستقبلية.
