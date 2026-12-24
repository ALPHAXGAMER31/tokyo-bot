// ════════════════════════════════════════════════
//  🏆  Leveling Cog — يستمع لـ MessageCreate
//     و voiceStateUpdate، ويطبق منطق الـLeveling
//     مع أوامر /rank و /leaderboard و /level-config.
// ════════════════════════════════════════════════

import {
    SlashCommandBuilder,
    EmbedBuilder,
    PermissionFlagsBits,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
} from 'discord.js';
import { join } from 'node:path';
import { openDb } from '../lib/db-common.js';
import { createMenuRegistry } from '../lib/menu-registry.js';
import { ensureDataDir } from '../lib/data-dir.js';

import {
    xpForMessage,
    xpForVoiceMinute,
    shouldCountMessage,
    progressInLevel,
    xpForLevel,
    formatOrdinal,
} from '../lib/leveling.js';
import {
    initLevelingSchema,
    addMessageXp,
    addVoiceXp,
    getUserRecord,
    getLeaderboard,
    countUsersInGuild,
    setAutoRoleThreshold,
    removeAutoRoleThreshold,
    listAutoRoleThresholds,
    rolesToAddForLevelUp,
    setXpBoost,
    removeXpBoost,
    listXpBoosts,
    hasAnyXpBoost,
    maxBoostForRoles,
} from '../lib/leveling-db.js';
import {
    validateRoleForAutoAssignment,
    isUnlimitedLevelUser,
    buildRankDisplay,
} from '../lib/role-guards.js';
import {
    setUserLevel,
    addUserXp,
    removeUserXp,
    getDebugStats,
} from '../lib/leveling-admin.js';
import { pinOwnersToBoard } from '../lib/leaderboard-sort.js';
import { resolveOwnerIds } from '../lib/owners.js';
import { rankTierForLevel, nextRankTier, formatTier } from '../lib/tokyo-ranks.js';

// ── 🎖️ بونص XP الافتراضي لرتب الإدارة (بند 87) ──
// بيتفعل تلقائياً لو مفيش بونصات مظبوطة → بيتحكم فيه بـ /level-config boost
const DEFAULT_XP_BOOSTS = [
    { roleId: '1558925098000449739', multiplier: 2.5 },  // 👑 Owner
    { roleId: '1558925116585549884', multiplier: 2.0 },  // 👑 Co Owner
    { roleId: '1558925206863610068', multiplier: 1.75 }, // 🛡️ Executive
    { roleId: '1558925243400069190', multiplier: 1.5 },  // ⚔️ Senior Moderator
    { roleId: '1558925258851885067', multiplier: 1.3 },  // 🛡️ Moderator
    { roleId: '1558925272085176330', multiplier: 1.15 }, // 🤝 Helper
];

// 👑 رتبة الـOwner الافتراضية (أعلى بونص في القائمة) — fallback لرتب
//  "غير المحدودة" لو UNLIMITED_LEVEL_ROLE_IDS مش مضبوطة في الـenv
//  (الـid الثابت القديم كان من سيرفر قديم — fix/owner-infinite Task A).
const DEFAULT_OWNER_ROLE_ID = DEFAULT_XP_BOOSTS[0]?.roleId ?? '';

// 👑 رتب "غير المحدودة" (عرض MAX/∞ + حصانة من خصم الـXP):
//  من الـenv UNLIMITED_LEVEL_ROLE_IDS (فاصلة) — ولو فاضية نرجع لرتبة الـOwner.
const UNLIMITED_LEVEL_ROLE_IDS = (process.env.UNLIMITED_LEVEL_ROLE_IDS ?? '')
    .split(',').map(s => s.trim()).filter(Boolean);
const unlimitedRoleIds = UNLIMITED_LEVEL_ROLE_IDS.length
    ? UNLIMITED_LEVEL_ROLE_IDS
    : [DEFAULT_OWNER_ROLE_ID].filter(Boolean);

// 👑 الأونرز بقوا من مصدر الحقيقة الواحد (lib/owners.js):
//  guild.ownerId أولًا ثم OWNER_IDS من الـenv — مفيش id ثابت في الكود.
//  بنحسبها لكل تفاعل (resolveOwnerIds) مش ثابت عند التحميل.

const dataDir = ensureDataDir();

const db = openDb(join(dataDir, 'leveling.db'));
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
initLevelingSchema(db);

// ── Voice tracking ──
// Map<guildId:userId, joinedAt>
const voiceSessions = new Map();
const VOICE_MIN_INTERVAL_MS = 60 * 1000; // award each minute

// ── 🧭 (ux/polish Task P) للـhub — قراءة سجل عضو (المستوى/الـXP) لعرضها
//  في رسالة تأكيد تصفير المستوى. قراءة بس — نفس دالة السلاش (getUserRecord).
export function peekMemberLevel(guildId, userId) {
    return getUserRecord(db, guildId, userId) ?? null;
}

export async function setup(client) {
    if (!client.slashCommands) client.slashCommands = new Map();

    // 👑 قائمة الأونرز لمعلومة دي — مصدر الحقيقة الواحد (lib/owners.js):
    //  guild.ownerId أولًا ثم OWNER_IDS من الـenv.
    const ownersFor = (guild) => resolveOwnerIds(client, guild);

    // ── Slash commands ──
    const commands = [
        {
            data: new SlashCommandBuilder()
                .setName('rank')
                .setDescription('عرض مستوى عضو (XP، المستوى، والتقدم)')
                .addUserOption(o => o.setName('user').setDescription('العضو (افتراضي: أنت)').setRequired(false))
                .setDefaultMemberPermissions(PermissionFlagsBits.SendMessages),
            async execute(interaction) {
                const target = interaction.options.getUser('user') || interaction.user;
                const record = getUserRecord(db, interaction.guild.id, target.id);

                // 👑 Owner-role users display MAX/∞ regardless of actual xp
                let member;
                try {
                    member = await interaction.guild.members.fetch(target.id).catch(() => null);
                } catch { member = null; }

                const owners = ownersFor(interaction.guild);
                const rankPosition = ordinalFor(interaction.guild.id, target.id, owners);
                const display = buildRankDisplay(
                    member, record,
                    unlimitedRoleIds,
                    rankPosition,
                    owners,
                );

                let statusField;
                if (display.unlimited) {
                    statusField = { name: 'الحالة', value: '👑 Owner / Unlimited', inline: false };
                } else {
                    statusField = null;
                }

                // 👑 (fix/owner-infinite Task B) الأونر/الرتب غير المحدودة:
                //  المستوى وXP بيتعرضوا ∞ (القيم الحقيقية في realLevel/realXp
                //  للاستخدام الداخلي — والـXP الحقيقي بيفضل متخزن في الـDB)،
                //  والرتبة بتفضل مكانها الحقيقي في الترتيب، والتقدم ∞ بشريط ممتلئ.
                let progress;
                if (display.unlimited) {
                    const fullBar = `\`${'▰'.repeat(10)}\``;
                    progress = {
                        name: 'التقدم للمستوى التالي',
                        value: `∞ ${fullBar}`,
                        inline: false,
                    };
                } else {
                    // التقدم للمستوى التالي ينفع لكل الأعضاء العاديين
                    // بنفس المعادلة السابقة — عشان العرض يفضل متطابق مع قواعد الكسب الحقيقية
                    const lvl = Number(record.level);
                    const xpInLevel = record.total_xp - xpForLevel(lvl);
                    const xpForNext = xpForLevel(lvl + 1) - xpForLevel(lvl);
                    const progressPct = Math.round(progressInLevel(record.total_xp) * 100);
                    progress = {
                        name: 'التقدم للمستوى التالي',
                        value: `${xpInLevel} / ${xpForNext} (${progressPct}%)`,
                        inline: false,
                    };
                }
                // 🎖️ رتبة 𝐓𝐨𝐤𝐲𝐨 حسب المستوى + الرتبة الجاية
                const tierLevel = Number(record.level ?? 0);
                const tier = rankTierForLevel(tierLevel);
                const nextTier = nextRankTier(tierLevel);
                const tierValue = display.unlimited ? `${tier.emoji} ${tier.en} ∞` : formatTier(tier);
                const nextTierValue = display.unlimited
                    ? '∞'
                    : (nextTier
                        ? `${formatTier(nextTier)} — Level ${nextTier.level}`
                        : 'أعلى رتبة 👑');

                const fields = [
                    { name: 'المستوى',   value: String(display.level), inline: true },
                    { name: 'إجمالي XP', value: String(display.xp),   inline: true },
                    { name: 'الترتيب',   value: display.rank,          inline: true },
                    { name: 'الرتبة',    value: tierValue,             inline: true },
                    { name: 'الرتبة التالية', value: nextTierValue,    inline: true },
                ];
                if (statusField) fields.push(statusField);
                fields.push(progress);

                const embed = new EmbedBuilder()
                    .setTitle(`🏆 مستوى ${target.username}`)
                    .setColor(display.unlimited ? 0xffd700 : 0x8b5cf6)
                    .setThumbnail(target.displayAvatarURL())
                    .addFields(fields)
                    .setFooter({
                        text: 'XP: رسالة 5 حروف+ كل 15 ثانية في نفس الروم',
                    })
                    .setTimestamp();
                // 🎖️ زر يفتح لوحة كل رتب 𝐓𝐨𝐤𝐲𝐨
                const ranksRow = new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId('at:public:ranks')
                        .setLabel('كل الرتب')
                        .setEmoji('🎖️')
                        .setStyle(ButtonStyle.Secondary),
                );
                return interaction.reply({ embeds: [embed], components: [ranksRow] });
            },
        },
        {
            data: new SlashCommandBuilder()
                .setName('leaderboard')
                .setDescription('لوحة المتصدرين في السيرفر')
                .addIntegerOption(o => o.setName('limit').setDescription('عدد المتصدرين (افتراضي: 10)').setRequired(false))
                .setDefaultMemberPermissions(PermissionFlagsBits.SendMessages),
            async execute(interaction) {
                // Defer first: the display-name lookups below issue one API call per
                // row (up to 25, uncached) and can outlive the 3s interaction window,
                // which made the public "leaderboard" button fail with "interaction failed".
                await interaction.deferReply();
                const limit = Math.min(Math.max(interaction.options.getInteger('limit') ?? 10, 1), 25);
                // Fetch regular users (limit × 2 to make room for owners prepended)
                const board = getLeaderboard(db, interaction.guild.id, Math.max(limit * 2, 25));

                // 👑 Pin owners to top positions (1, 2, ...) regardless of XP —
                // مصدر الحقيقة الواحد (guild.ownerId أولًا ثم OWNER_IDS)،
                // والأونرز اللي ملهمش صفوف في الـDB بيظهروا بـXP صفر.
                const owners = ownersFor(interaction.guild);
                const sorted = pinOwnersToBoard(board, owners);

                if (!sorted.length) {
                    return interaction.reply({ content: '⚠️ لا توجد بيانات بعد. ابدأ بإرسال رسائل!', ephemeral: true });
                }

                const sliced = sorted.slice(0, limit);

                const lines = await Promise.all(sliced.map(async (row) => {
                    let display = row.user_id;
                    try {
                        const u = await client.users.fetch(row.user_id);
                        display = u.username;
                    } catch {}
                    const isOwner = owners.includes(String(row.user_id));
                    const medal = isOwner ? '👑'
                        : row._rank === 1 ? '🥇'
                        : row._rank === 2 ? '🥈'
                        : row._rank === 3 ? '🥉'
                        : `**${row._rank}.**`;
                    // 👑 (fix/owner-infinite Task B) صفوف الأونرز: ∞ للمستوى والـXP
                    const levelText = isOwner ? 'Level ∞' : `Level ${row.level}`;
                    return `${medal} ${display} — ${levelText} • ${isOwner ? '∞' : row.total_xp} XP`;
                }));

                const embed = new EmbedBuilder()
                    .setTitle(`🏆 لوحة المتصدرين — ${interaction.guild.name}`)
                    .setColor(0x8b5cf6)
                    .setDescription(lines.join('\n'))
                    .setFooter({ text: `إجمالي الأعضاء النشطين: ${countUsersInGuild(db, interaction.guild.id)}` })
                    .setTimestamp();
                return interaction.reply({ embeds: [embed] });
            },
        },
        {
            data: new SlashCommandBuilder()
                .setName('level-config')
                .setDescription('إعدادات الـLeveling (Admin only)')
                .addSubcommand(sc => sc
                    .setName('add')
                    .setDescription('إضافة رتبة تلقائية لمستوى معين')
                    .addIntegerOption(o => o.setName('level').setDescription('المستوى').setRequired(true))
                    .addRoleOption(o => o.setName('role').setDescription('الرتبة').setRequired(true)))
                .addSubcommand(sc => sc
                    .setName('remove')
                    .setDescription('إزالة رتبة تلقائية')
                    .addIntegerOption(o => o.setName('level').setDescription('المستوى').setRequired(true)))
                .addSubcommand(sc => sc
                    .setName('list')
                    .setDescription('عرض كل الـauto-roles'))
                .addSubcommand(sc => sc
                    .setName('boost-add')
                    .setDescription('تفعيل بونص XP لرتبة (مضاعف الـXP)')
                    .addRoleOption(o => o.setName('role').setDescription('الرتبة').setRequired(true))
                    .addNumberOption(o => o.setName('multiplier').setDescription('المضاعف (1.5 = +50%)').setRequired(true).setMinValue(1).setMaxValue(5)))
                .addSubcommand(sc => sc
                    .setName('boost-remove')
                    .setDescription('إيقاف بونص XP لرتبة')
                    .addRoleOption(o => o.setName('role').setDescription('الرتبة').setRequired(true)))
                .addSubcommand(sc => sc
                    .setName('boost-list')
                    .setDescription('عرض كل البونصات المفعّلة'))
                .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
            async execute(interaction) {
                const sub = interaction.options.getSubcommand();
                if (sub === 'add') {
                    const level = interaction.options.getInteger('level');
                    const role  = interaction.options.getRole('role');

                    // 🛡️ Role safety check: prevent linking dangerous or unreachable roles
                    const botMember = interaction.guild.members.me
                        ?? await interaction.guild.members.fetchMe().catch(() => null);
                    const botHighestPosition = botMember?.roles?.highest?.position ?? null;

                    const guard = validateRoleForAutoAssignment(role, {
                        highestBotRolePosition: botHighestPosition,
                    });
                    if (!guard.ok) {
                        return interaction.reply({ content: guard.reason, ephemeral: true });
                    }

                    setAutoRoleThreshold(db, interaction.guild.id, level, role.id);
                    return interaction.reply(`✅ سيتم منح ${role} عند الوصول للمستوى ${level}.`);
                }
                if (sub === 'remove') {
                    const level = interaction.options.getInteger('level');
                    removeAutoRoleThreshold(db, interaction.guild.id, level);
                    return interaction.reply(`✅ تم إزالة ربط المستوى ${level}.`);
                }
                if (sub === 'list') {
                    const rows = listAutoRoleThresholds(db, interaction.guild.id);
                    if (!rows.length) return interaction.reply({ content: 'لا توجد رتب تلقائية مضبوطة.', ephemeral: true });
                    const lines = rows.map(r => `<@&${r.role_id}> — Level ${r.level}`);
                    return interaction.reply({ embeds: [new EmbedBuilder().setTitle('🎖️ Auto Roles').setDescription(lines.join('\n')).setColor(0x8b5cf6)] });
                }
                // 🎖️ بونص XP للرتب (بند 87)
                if (sub === 'boost-add') {
                    const role = interaction.options.getRole('role');
                    const mult = interaction.options.getNumber('multiplier');
                    try {
                        setXpBoost(db, interaction.guild.id, role.id, mult);
                        const pct = Math.round((mult - 1) * 100);
                        return interaction.reply(
                            `✅ بونص XP مفعّل لـ ${role}: **×${mult}** (+${pct}% زيادة على كل النقاط).`,
                        );
                    } catch (err) {
                        return interaction.reply({ content: `❌ ${err.message}`, ephemeral: true });
                    }
                }
                if (sub === 'boost-remove') {
                    const role = interaction.options.getRole('role');
                    removeXpBoost(db, interaction.guild.id, role.id);
                    return interaction.reply(`✅ اتشال بونص الـXP من ${role}.`);
                }
                if (sub === 'boost-list') {
                    const rows = listXpBoosts(db, interaction.guild.id);
                    if (!rows.length) {
                        return interaction.reply({ content: 'لا توجد بونصات XP مفعّلة.', ephemeral: true });
                    }
                    const lines = rows.map(r => `<@&${r.role_id}> — **×${r.multiplier}** (${Math.round((r.multiplier - 1) * 100)}% زيادة)`);
                    return interaction.reply({
                        embeds: [new EmbedBuilder()
                            .setTitle('🎖️ بونصات XP المفعّلة')
                            .setDescription(lines.join('\n'))
                            .setColor(0xf59e0b)],
                    });
                }
            },
        },
        {
            data: new SlashCommandBuilder()
                .setName('reset-level')
                .setDescription('إعادة ضبط مستوى عضو (Admin only)')
                .addUserOption(o => o.setName('user').setDescription('العضو').setRequired(true))
                .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
            async execute(interaction) {
                const target = interaction.options.getUser('user');
                db.prepare('DELETE FROM leveling_users WHERE guild_id = ? AND user_id = ?')
                    .run(interaction.guild.id, target.id);
                return interaction.reply(`✅ تم إعادة ضبط مستوى ${target.username}.`);
            },
        },
        {
            data: new SlashCommandBuilder()
                .setName('set-level')
                .setDescription('تعيين مستوى محدد لعضو (Admin only)')
                .addUserOption(o => o.setName('user').setDescription('العضو').setRequired(true))
                .addIntegerOption(o => o
                    .setName('level')
                    .setDescription('المستوى المطلوب (1-100)')
                    .setRequired(true)
                    .setMinValue(1)
                    .setMaxValue(100))
                .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
            async execute(interaction) {
                const target = interaction.options.getUser('user');
                const level  = interaction.options.getInteger('level');
                const result = setUserLevel(db, interaction.guild.id, target.id, level);
                if (!result.ok) {
                    const msg = {
                        invalid_level: '❌ مستوى غير صالح. يجب أن يكون رقمًا صحيحًا.',
                        level_out_of_range: '❌ المستوى يجب أن يكون بين 1 و 100.',
                        level_roundtrip_mismatch: '❌ تعذر تثبيت المستوى المطلوب (منحنى XP).',
                    }[result.error] ?? `❌ فشل: ${result.error}`;
                    return interaction.reply({ content: msg, ephemeral: true });
                }
                return interaction.reply(
                    `✅ تم تعيين مستوى ${target.username} إلى ${result.record.level} (XP: ${result.record.total_xp}).`,
                );
            },
        },
        {
            data: new SlashCommandBuilder()
                .setName('add-xp')
                .setDescription('إضافة XP لعضو (Admin only) — الـOwners بدون حد أقصى')
                .addUserOption(o => o.setName('user').setDescription('العضو').setRequired(true))
                .addIntegerOption(o => o
                    .setName('amount')
                    .setDescription('كمية XP المراد إضافتها')
                    .setRequired(true)
                    .setMinValue(1)
                    .setMaxValue(1_000_000))
                .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
            async execute(interaction) {
                const target = interaction.options.getUser('user');
                const amount = interaction.options.getInteger('amount');

                // 👑 Owner users get no per-call cap so XP can climb freely.
                let member;
                try {
                    member = await interaction.guild.members.fetch(target.id).catch(() => null);
                } catch { member = null; }
                const isOwner = isUnlimitedLevelUser(member, unlimitedRoleIds, ownersFor(interaction.guild));
                const opts = isOwner ? { noCap: true } : {};

                const result = addUserXp(db, interaction.guild.id, target.id, amount, opts);
                const lvlUp = result.leveled_up ? ` 🎉 رفع مستوى! ${result.prev_level} → ${result.new_level}` : '';
                return interaction.reply(
                    `✅ تم إضافة ${result.gained} XP إلى ${target.username} (إجمالي: ${result.record.total_xp}).${lvlUp}`,
                );
            },
        },
        {
            data: new SlashCommandBuilder()
                .setName('remove-xp')
                .setDescription('خصم XP من عضو (Admin only) — لا يؤثر على رتبة الأونر')
                .addUserOption(o => o.setName('user').setDescription('العضو').setRequired(true))
                .addIntegerOption(o => o
                    .setName('amount')
                    .setDescription('كمية XP المراد خصمها')
                    .setRequired(true)
                    .setMinValue(1)
                    .setMaxValue(1_000_000))
                .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
            async execute(interaction) {
                const target = interaction.options.getUser('user');

                // 👑 Owner-role users are immune to XP deduction
                let member;
                try {
                    member = await interaction.guild.members.fetch(target.id).catch(() => null);
                } catch { member = null; }
                if (isUnlimitedLevelUser(member, unlimitedRoleIds, ownersFor(interaction.guild))) {
                    return interaction.reply({
                        content: `👑 لا يمكن خصم XP من ${target.username} لأنه من الأونرز.`,
                        ephemeral: true,
                    });
                }

                const amount = interaction.options.getInteger('amount');
                const result = removeUserXp(db, interaction.guild.id, target.id, amount);
                const lvlDown = result.leveled_down ? ` ⬇️ خفض مستوى ${result.prev_level} → ${result.new_level}` : '';
                return interaction.reply(
                    `✅ تم خصم ${result.removed} XP من ${target.username} (إجمالي: ${result.record.total_xp}).${lvlDown}`,
                );
            },
        },
        {
            data: new SlashCommandBuilder()
                .setName('level-debug')
                .setDescription('إحصائيات قاعدة بيانات المستوى لهذا السيرفر (Admin only)')
                .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
            async execute(interaction) {
                const stats = getDebugStats(db, interaction.guild.id);
                const recent = stats.recentUsers.length
                    ? stats.recentUsers.map((r, i) =>
                        `**${i + 1}.** <@${r.user_id}> — Level ${r.level} • ${r.total_xp} XP (${r.updated_at})`
                    ).join('\n')
                    : '_لا يوجد مستخدمين_';

                const embed = new EmbedBuilder()
                    .setTitle(`🔧 تشخيص المستوى — ${interaction.guild.name}`)
                    .setColor(stats.userCount > 0 ? 0x22c55e : 0xef4444)
                    .addFields(
                        { name: '👥 عدد المستخدمين', value: `${stats.userCount}`, inline: true },
                        { name: '📊 إجمالي XP', value: `${stats.totalXpInGuild}`, inline: true },
                        { name: '💾 مسار الـDB', value: `\`${join(dataDir, 'leveling.db')}\``, inline: false },
                        { name: '🆕 آخر 5 مستخدمين', value: recent, inline: false },
                        { name: '⏱️ الـCooldown', value: '15 ثانية لكل عضو + مهلة عامة ضد سبام النقاط (بند 86)', inline: false },
                    )
                    .setFooter({ text: stats.userCount === 0
                        ? '⚠️ الـDB فارغة لهذا السيرفر. أرسل رسائل لبدء الاحتساب.'
                        : '✅ البيانات سليمة.' })
                    .setTimestamp();
                return interaction.reply({ embeds: [embed], ephemeral: true });
            },
        },
        {
            data: new SlashCommandBuilder()
                .setName('simulate-xp')
                .setDescription('محاكاة منح XP كما لو أرسل المستخدم رسالة (Admin only) — بدون حد للـOwners')
                .addUserOption(o => o.setName('user').setDescription('العضو').setRequired(true))
                .addStringOption(o => o.setName('content').setDescription('نص الرسالة (سيتم احتساب XP منه)').setRequired(true))
                .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
            async execute(interaction) {
                const target  = interaction.options.getUser('user');
                const content = interaction.options.getString('content') ?? '';
                const trimmed = content.trim();
                const passes  = shouldCountMessage({ author: target, content, system: false });
                const gain    = passes ? xpForMessage(content, false) : 0;

                if (trimmed.length < 5) {
                    return interaction.reply({
                        content: `❌ النص قصير جدًا (${trimmed.length} حرف). الحد الأدنى 5 حروف.`,
                        ephemeral: true,
                    });
                }
                if (trimmed.startsWith('/')) {
                    return interaction.reply({
                        content: `❌ النص يبدأ بـ "/" لذا يُعتبر أمرًا ولا يُحسب.`,
                        ephemeral: true,
                    });
                }

                // 👑 Owners get no cap so they can climb freely.
                let member;
                try {
                    member = await interaction.guild.members.fetch(target.id).catch(() => null);
                } catch { member = null; }
                const isOwner = isUnlimitedLevelUser(member, unlimitedRoleIds, ownersFor(interaction.guild));
                const opts = isOwner ? { noCap: true } : {};

                const result = addUserXp(db, interaction.guild.id, target.id, gain, opts);
                return interaction.reply(
                    `✅ محاكاة: منحت ${target.username} ${result.gained} XP (نص: ${trimmed.length} حرف). ` +
                    `الإجمالي: ${result.record.total_xp} XP — Level ${result.record.level}.` +
                    (isOwner ? ' 👑 (لا حد أقصى)' : ''),
                    { ephemeral: true },
                );
            },
        },
    ];

    for (const cmd of commands) {
        client.slashCommands.set(cmd.data.name, cmd);
    }

    // ── 🧭 (ux/polish Task P) للـhub: قراءة الحالة الحالية لعضو — عشان
    //  رسالة تأكيد تصفير المستوى تعرض المستوى/الـXP الحاليين. قراءة بس
    //  من نفس الـdb بتاع الـcog — مش بتكتب حاجة. الـclient هو اللي بيشيلها
    //  عشان الاختبارات تعرف تحط بديل وهمي بدالها (نفس نمط client.commandChannels).
    client.levelingPeek = (guildId, userId) => peekMemberLevel(guildId, userId);

    // ── 🎖️ بند 87: تفعيل بونص XP الافتراضي لرتب الإدارة (مرة واحدة — لو مفيش بونصات مظبوطة) ──
    const guildCache = client.guilds?.cache;
    if (typeof guildCache?.values === 'function') {
        for (const guild of guildCache.values()) {
            if (hasAnyXpBoost(db, guild.id)) continue;
            for (const b of DEFAULT_XP_BOOSTS) {
                try { setXpBoost(db, guild.id, b.roleId, b.multiplier); } catch {}
            }
            console.log(`  🏆 [Leveling] default XP boosts seeded (${DEFAULT_XP_BOOSTS.length} roles)`);
        }

        // ── 👑 فحص الأونرز عند الإقلاع (fix/owner-infinite Task A) — بلوك واحد لكل سيرفر ──
        //  بيقارن مالك السيرفر (guild.ownerId) بـOWNER_IDS من الـenv، وبفحص
        //  إن رتب "غير المحدودة" موجودة فعلًا. تحذيرات بس — مفيش crash.
        for (const guild of guildCache.values()) {
            const owners = resolveOwnerIds(client, guild);
            const envIds = (process.env.OWNER_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean);
            const guildOwner = String(guild.ownerId ?? '');
            const matched = !!guildOwner && envIds.includes(guildOwner);
            console.log('─'.repeat(60));
            console.log(`👑 [Owners] فحص الأونرز — ${guild.name ?? guild.id}`);
            console.log(`   🏰 مالك السيرفر (guild.ownerId) : ${guildOwner || '(مش معروف)'}`);
            console.log(`   📋 OWNER_IDS من الـenv         : ${envIds.length ? envIds.join('، ') : '(فاضي)'}`);
            console.log(`   👑 قائمة الأونرز النهائية       : ${owners.length ? owners.join('، ') : '(فاضية!)'}`);
            if (!matched) {
                console.log('   ⚠️ مالك السيرفر مش موجود في OWNER_IDS — بيتعامل كأونر تلقائيًا من guild.ownerId. ظبّط OWNER_IDS عشان التوحيد.');
            } else {
                console.log('   ✅ مالك السيرفر موجود في OWNER_IDS — المصدرين متطابقين.');
            }
            for (const roleId of unlimitedRoleIds) {
                const exists = guild.roles?.cache?.has?.(roleId) ?? false;
                console.log(`   ${exists ? '✅' : '⚠️'} رتبة غير-المحدودة ${roleId} ${exists ? 'موجودة' : 'مش موجودة'} في السيرفر`);
            }
        }
    }

    // ── MessageCreate: grant XP ──
    client.on('messageCreate', async (message) => {
        const passesFilter = shouldCountMessage(message);
        if (!passesFilter) return; // البوتات/الأوامر/system مالهاش XP (بنوفّر fetch كمان)

        const content = message.content ?? '';
        const trimmed = content.trim();
        const baseGain = xpForMessage(content, message.attachments?.size > 0);

        // 🎖️ بونص XP حسب رتب العضو (بند 87) — أعلى مضاعف بين رتبه
        let gain = baseGain;
        let boost = 1;
        try {
            // الـmember الموجودة في الرسالة نفسها (بتيجي مجهزة مع GuildMembers intent) —
            // نتجنب الـREST fetch لكل رسالة
            const member = message.member ?? await message.guild.members.fetch(message.author.id).catch(() => null);
            if (member) {
                boost = maxBoostForRoles(db, message.guild.id, [...member.roles.cache.keys()]);
                gain = Math.max(1, Math.round(baseGain * boost));
            }
        } catch {}

        // لوج تشخيصي — يتفعّل بس لو LEVELING_DEBUG=true (عشان مايغرقش اللوجات)
        if (process.env.LEVELING_DEBUG === 'true') {
            console.log(`[leveling] msg author=${message.author?.id} guild=${message.guild?.id} len=${trimmed.length} gain=${gain} boost=${boost} content=${JSON.stringify(trimmed.slice(0, 50))}`);
        }

        if (gain <= 0) return; // too short

        const result = addMessageXp(db, message.guild.id, message.author.id, gain, message.channel.id);
        if (result.gained <= 0) return; // on cooldown

        if (result.leveled_up) {
            const crossed = rolesToAddForLevelUp(db, message.guild.id, result.prev_level ?? 0, result.new_level);
            // نجيب الـmember مرة واحدة برا الحلقة — مكان fetch لكل رتبة
            const member = message.member ?? await message.guild.members.fetch(message.author.id).catch(() => null);
            const roleMentions = [];
            for (const r of crossed) {
                try {
                    const role = await message.guild.roles.fetch(r.role_id).catch(() => null);
                    if (!role || !member) continue;
                    if (!member.roles.cache.has(role.id)) {
                        await member.roles.add(role).catch(() => {});
                        roleMentions.push(`<@&${role.id}>`);
                    }
                } catch {}
            }
            // 🧠 رسالة ترقية ذكية (بند 88): إنجاز + مكافآت + تقدم للمستوى اللي بعده
            try {
                const milestone = result.new_level % 5 === 0;
                const progress = progressInLevel(result.total_xp);
                const fields = [
                    { name: 'المستوى الجديد', value: `**${result.new_level}**`, inline: true },
                    { name: 'إجمالي XP', value: `${result.total_xp}`, inline: true },
                    { name: 'تقدم المستوى', value: `${Math.round(progress * 100)}%`, inline: true },
                ];
                if (roleMentions.length) {
                    fields.push({ name: '🎖️ رتب جديدة انفتحت', value: roleMentions.join(' '), inline: false });
                }
                const embed = new EmbedBuilder()
                    .setTitle(milestone ? '🏆 إنجاز كبير!' : '🎉 ترقية!')
                    .setColor(milestone ? 0xffd700 : 0x22c55e)
                    .setDescription(`${message.author} وصل للمستوى **${result.new_level}**${milestone ? ' — مستوى يُحتفى به 🎊✨' : ''}`)
                    .setThumbnail(message.author.displayAvatarURL())
                    .addFields(fields)
                    .setTimestamp();
                await message.channel.send({ embeds: [embed], allowedMentions: { parse: ['users'] } });
            } catch {}
        }
    });

    // ── voiceStateUpdate: track voice XP ──
    client.on('voiceStateUpdate', (oldState, newState) => {
        const guildId = newState.guild?.id || oldState.guild?.id;
        if (!guildId) return;
        const userId = newState.id;
        const key = `${guildId}:${userId}`;

        const wasInVoice = !!oldState.channelId;
        const isInVoice = !!newState.channelId;

        // joined a voice channel → start tracking
        if (!wasInVoice && isInVoice) {
            const boost = newState?.member
                ? maxBoostForRoles(db, guildId, [...newState.member.roles.cache.keys()])
                : 1;
            voiceSessions.set(key, { joinedAt: Date.now(), lastAwarded: Date.now(), isStreaming: !!newState.streaming, boost });
        }
        // left voice channel → flush pending minutes
        else if (wasInVoice && !isInVoice) {
            const session = voiceSessions.get(key);
            if (session) {
                const elapsed = Date.now() - session.lastAwarded;
                const minutes = Math.floor(elapsed / VOICE_MIN_INTERVAL_MS);
                if (minutes > 0) {
                    addVoiceXp(db, guildId, userId, minutes, Math.round(xpForVoiceMinute(session.isStreaming) * (session.boost ?? 1)));
                }
                voiceSessions.delete(key);
            }
        }
        // still in voice → award every minute
        else if (wasInVoice && isInVoice) {
            const session = voiceSessions.get(key);
            if (!session) {
                const boost = newState?.member
                    ? maxBoostForRoles(db, guildId, [...newState.member.roles.cache.keys()])
                    : 1;
                voiceSessions.set(key, { joinedAt: Date.now(), lastAwarded: Date.now(), isStreaming: !!newState.streaming, boost });
                return;
            }
            const elapsed = Date.now() - session.lastAwarded;
            if (elapsed >= VOICE_MIN_INTERVAL_MS) {
                const minutes = Math.floor(elapsed / VOICE_MIN_INTERVAL_MS);
                addVoiceXp(db, guildId, userId, minutes, Math.round(xpForVoiceMinute(session.isStreaming) * (session.boost ?? 1)));
                session.lastAwarded += minutes * VOICE_MIN_INTERVAL_MS;
            }
        }
    });

    // ── periodic flush of voice sessions (in case of crashes) ──
    setInterval(() => {
        const now = Date.now();
        for (const [key, session] of voiceSessions.entries()) {
            const [guildId, userId] = key.split(':');
            const elapsed = now - session.lastAwarded;
            const minutes = Math.floor(elapsed / VOICE_MIN_INTERVAL_MS);
            if (minutes > 0) {
                addVoiceXp(db, guildId, userId, minutes, Math.round(xpForVoiceMinute(session.isStreaming) * (session.boost ?? 1)));
                session.lastAwarded += minutes * VOICE_MIN_INTERVAL_MS;
            }
        }
    }, 60_000).unref();

    console.log('  🏆 Leveling Cog loaded');
}

// ── Helper: rank position (1-based) — بنفس ترتيب لوحة المتصدرين بالظبط ──
// (fix/owner-infinite Task C): الأونرز مثبتين فوق — guild.ownerId أولًا
//  ثم باقي OWNER_IDS بالترتيب، والباقي حسب total_xp تنازلي. والأونر
//  اللي ملوش صف في الـDB بياخد مكانًا برضه (حقن صف XP صفر).
function ordinalFor(guildId, userId, ownerIds = []) {
    const board = pinOwnersToBoard(getLeaderboard(db, guildId, 1000), ownerIds);
    const idx = board.findIndex(r => String(r.user_id) === String(userId));
    return idx === -1 ? board.length + 1 : idx + 1;
}
