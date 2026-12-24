// ═══════════════════════════════════════════════════════════════
//  🛡️  Security Phase 3 — الأمان المتقدم (البنود 31–50)
//     A) الشات:   32 سبام • 33 فلتر الروابط • 43 منشن مفرط
//     B) العضو:   34 الألت • 39 طرد البوتات • 44 زالغو • 45 سبام أسماء
//     C) Anti-Nuke: 31 حماية الصلاحيات • 36 مسح القنوات • 37 استرجاع
//                  الرتب • 38 حد البان • 46 وضع الطوارئ • 47 استعادة
//                  القنوات المحمية • 42 نسخ احتياطي تلقائي
//     D) بنية:    35 ويب هوك • 41 تنظيف الـDB • 49 فحص اللوجات
//     كل التنبيهات بتمر عبر lib/logstyle.js (البند 50).
// ═══════════════════════════════════════════════════════════════

import {
    ChannelType,
    PermissionFlagsBits,
    AuditLogEvent,
    SlashCommandBuilder,
    EmbedBuilder,
} from 'discord.js';
import { openDb } from '../lib/db-common.js';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ensureDataDir } from '../lib/data-dir.js';

import { styledLog, LOG_COLOR } from '../lib/logstyle.js';
import { checkToxicity } from '../lib/ai.js';
import {
    initSecuritySchema,
    recordSecurityEvent,
    saveBackup,
} from '../lib/security-db.js';
import {
    initPhase3Schema,
    saveRoleSnapshot,
    getRoleSnapshot,
    deleteRoleSnapshot,
    saveChannelSnapshot,
    serializeOverwrites,
    getChannelSnapshot,
    isBotWhitelisted,
    savePanicOverwrite,
    listPanicOverwrites,
    clearPanicOverwrites,
    getRestoredChannel,
    recordRestoredChannel,
} from '../lib/security-phase3-db.js';

const dataDir = ensureDataDir();

const db = openDb(join(dataDir, 'security.db'));
db.pragma('journal_mode = WAL');
initSecuritySchema(db);
initPhase3Schema(db);

// ── استخراج bitfield كـ BigInt بشكل آمن ──
// في discord.js v14 القيمة إما bigint أو number أو PermissionsBitField (فيه .bitfield).
// لو حاولنا BigInt(كائن) بناخد: Cannot convert [object Object] to a BigInt.
import { toBits as bits } from '../lib/perm-utils.js';

// ── Environment ──
const OWNER_IDS = (process.env.OWNER_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const BOT_WHITELIST_ENV = (process.env.BOT_WHITELIST_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const SECURITY_LOG_CHANNEL_ID = String(process.env.SECURITY_LOG_CHANNEL_ID || '1558936639731015763').trim();
const MAIN_LOG_CHANNEL_ID = String(process.env.BACKUP_LOG_CHANNEL_ID || '1558936639731015763').trim();
const VERIFICATION_ENABLED = process.env.VERIFICATION_ENABLED !== 'false';
const DAILY_MS = 24 * 60 * 60 * 1000;

// ── Helpers ──

// مصادر الأونرز: مالك السيرفر + env + client.ownerIds + جدول bot_owners (punisher.db)
// (حتى الأونرز المضافة يدوياً عبر /make_owner بيتعرفون هنا)
function isOwnerId(userId, guild) {
    const id = String(userId ?? '').trim();
    if (!id) return false;
    if (guild?.ownerId && String(guild.ownerId) === id) return true;
    if (OWNER_IDS.map((x) => String(x).trim()).includes(id)) return true;
    const client = guild?.client;
    if (client?.ownerIds && (client.ownerIds instanceof Set ? client.ownerIds.has(id) : Array.isArray(client.ownerIds) && client.ownerIds.includes(id))) return true;
    if ((process.env.OWNER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean).includes(id)) return true;
    // الأونرز المضافة يدوياً (punisher.db → bot_owners)
    try {
        const p = join(dataDir, 'punisher.db');
        if (existsSync(p)) {
            const d = openDb(p);
            const row = d.prepare('SELECT 1 FROM bot_owners WHERE user_id = ? LIMIT 1').get(id);
            d.close();
            if (row) return true;
        }
    } catch { /* تجاهل */ }
    return false;
}

function isStaffMember(member) {
    if (!member) return false;
    return isOwnerId(member.id, member.guild) || member.permissions?.has?.(PermissionFlagsBits.Administrator);
}

async function getAuditActor(guild, actionType, targetId = null) {
    try {
        const fetched = await guild.fetchAuditLogs({ limit: 10, type: actionType });
        const entries = [...(fetched?.entries?.values?.() ?? [])];
        if (targetId) {
            const match = entries.find((e) => String(e?.targetId) === String(targetId));
            if (match) return match.executor ?? null;
        }
        return entries[0]?.executor ?? fetched?.entries?.first?.()?.executor ?? null;
    } catch {
        return null;
    }
}

async function logSecurity(guild, { color = LOG_COLOR.danger, title, description = '', fields = [], author } = {}) {
    try {
        const channel = await guild.client.channels.fetch(SECURITY_LOG_CHANNEL_ID).catch(() => null);
        if (!channel?.isTextBased?.()) return;
        const embed = styledLog({
            color,
            title: `🛡️ ${title}`,
            description,
            fields,
            author: author ?? { name: 'نظام الأمان', iconURL: guild.client.user?.displayAvatarURL?.() },
        });
        await channel.send({ embeds: [embed] });
        recordSecurityEvent(db, {
            guild_id: guild.id,
            actor_id: 'system',
            action_type: 'phase3_alert',
            triggered: true,
            details: title,
        });
    } catch (err) {
        console.error('[security-p3] log failed:', err.message);
    }
}

// ═══════════════════════════════════════════════════════════════
//  A) Auto-Mod للشات (32 / 33 / 43)
// ═══════════════════════════════════════════════════════════════

// بند 32: السبام
const SPAM_WINDOW_MS = 3000;
const SPAM_TRIGGER = 5;
const SPAM_MUTE_MS = 60 * 1000;
const spamTimes = new Map(); // userId -> [timestamps]

export function spamHit(userId) {
    const arr = spamTimes.get(userId) ?? [];
    const now = Date.now();
    arr.push(now);
    const cutoff = now - SPAM_WINDOW_MS;
    while (arr.length && arr[0] < cutoff) arr.shift();
    spamTimes.set(userId, arr);
    return arr.length >= SPAM_TRIGGER;
}

// بند 43: المنشن المفرط
const MENTION_MAX = 5;

// بند 33: فلتر الروابط
const URL_RE = /(https?:\/\/[^\s<>"')\]]+)/gi;
const TRUSTED_DOMAINS = [
    'discord.com', 'discord.gg', 'discordapp.com', 'discord.new', 'discord.me',
    'canary.discord.com', 'cdn.discordapp.com', 'media.discordapp.net',
    'youtube.com', 'youtu.be', 'twitch.tv', 'tenor.com', 'giphy.com',
    'spotify.com', 'soundcloud.com', 'github.com', 'reddit.com', 'google.com',
];
const BAD_TLDS = ['zip', 'mov', 'xyz', 'top', 'ru', 'su', 'gift', 'date', 'click', 'link', 'site', 'icu', 'tk', 'ml', 'ga', 'cf', 'quest', 'rest', 'stream', 'work', 'cyou'];
const SCAM_WORDS = ['nitro', 'gift', 'free', 'claim', 'verify', 'reward', 'robux', 'steam', 'giveaway', 'password', 'login', 'bonus', '✓claim', 'gift code'];

export function hostFromUrl(rawUrl) {
    try {
        return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
        const bare = rawUrl.toLowerCase().match(/^([a-z0-9.-]+\.[a-z]{2,})/)?.[1];
        return bare ? bare.replace(/^www\./, '') : null;
    }
}

export function isTrustedHost(host) {
    return TRUSTED_DOMAINS.some((t) => host === t || host.endsWith(`.${t}`));
}

export function classifyLink(content) {
    const urls = content.match(URL_RE) ?? [];
    if (!urls.length) return null;
    const lower = content.toLowerCase();
    for (const raw of urls) {
        const host = hostFromUrl(raw);
        if (!host) continue;
        if (isTrustedHost(host)) continue;
        // شبيه ديسكورد — ممنوع
        if (/discord/i.test(host) || /disc[o0]rd|dlscord|discoard/i.test(host)) {
            return { allowed: false, reason: `رابط شبيه بديسكورد: ${host}` };
        }
        // كلمات احتيال جوار الرابط
        if (SCAM_WORDS.some((w) => lower.includes(w))) {
            return { allowed: false, reason: `كلمات احتيال بجوار الرابط (${host})` };
        }
        // TLD مشبوه
        const tld = host.split('.').pop();
        if (BAD_TLDS.includes(tld)) {
            return { allowed: false, reason: `نطاق مشبوه (.${tld}): ${host}` };
        }
    }
    return null;
}

// ═══════════════════════════════════════════════════════════════
//  C) Anti-Nuke (31 / 36 / 37 / 38 / 46 / 47 / 42)
// ═══════════════════════════════════════════════════════════════

const DANGEROUS_BITS = [
    PermissionFlagsBits.Administrator,
    PermissionFlagsBits.ManageGuild,
    PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.BanMembers,
    PermissionFlagsBits.KickMembers,
    PermissionFlagsBits.ManageWebhooks,
    PermissionFlagsBits.ManageThreads,
    PermissionFlagsBits.MentionEveryone,
    PermissionFlagsBits.ViewAuditLog,
];
const DANGEROUS_BITFIELD = DANGEROUS_BITS.reduce((acc, b) => acc | b, 0n);

function dangerousName(bit) {
    const names = {
        [String(PermissionFlagsBits.Administrator)]: 'Administrator',
        [String(PermissionFlagsBits.ManageGuild)]: 'إدارة السيرفر',
        [String(PermissionFlagsBits.ManageRoles)]: 'إدارة الرتب',
        [String(PermissionFlagsBits.ManageChannels)]: 'إدارة القنوات',
        [String(PermissionFlagsBits.BanMembers)]: 'حظر الأعضاء',
        [String(PermissionFlagsBits.KickMembers)]: 'طرد الأعضاء',
        [String(PermissionFlagsBits.ManageWebhooks)]: 'إدارة الويب هوك',
        [String(PermissionFlagsBits.ManageThreads)]: 'إدارة الخيوط',
        [String(PermissionFlagsBits.MentionEveryone)]: 'منشن الكل',
        [String(PermissionFlagsBits.ViewAuditLog)]: 'عرض سجل الإجراءات',
    };
    return names[String(bit)] ?? 'صلاحية حساسة';
}

async function snapshotAllRoles(guild) {
    for (const role of guild.roles.cache.values()) {
        if (role.id === guild.id) continue;
        // بذر فقط (لا نستبدل baseline موجوداً) — التحديثات المشروعة تتم عبر roleUpdate.
        if (getRoleSnapshot(db, guild.id, role.id)) continue;
        try { saveRoleSnapshot(db, guild.id, role); } catch {}
    }
}

async function snapshotProtectedChannels(guild) {
    for (const ch of guild.channels.cache.values()) {
        if (!ch.isTextBased?.()) continue;
        if (PROTECTED_CHANNEL_NAMES.some((n) => ch.name.includes(n))) {
            // بذر فقط — لا نستبدل baseline موجوداً (منع فساد baseline عند maintenance).
            if (getChannelSnapshot(db, guild.id, ch.id)) continue;
            try { saveChannelSnapshot(db, guild.id, ch); } catch {}
        }
    }
}

// بند 44: قنوات محمية — بنقبل الاسم العربي والإنجليزي مع بعض
const PROTECTED_CHANNEL_NAMES = [
    'التحقق', 'verify',
    'البداية', 'start',
    'القوانين', 'rules',
    'اختر-لعبتك', 'choose-game',
    'افتح-تذكرة', 'open-ticket',
    'الترحيب', 'welcome',
];

// بند 46 + 42: وضع الطوارئ مع نسخ احتياطي
function snapshotGuildData(guild) {
    const channels = [...guild.channels.cache.values()].map((ch) => ({
        id: ch.id, type: ch.type, name: ch.name, parentId: ch.parentId, position: ch.position,
    }));
    const roles = [...guild.roles.cache.values()]
        .filter((r) => r.id !== guild.id)
        .map((r) => ({
            id: r.id, name: r.name, permissions: String(r.permissions.bitfield ?? 0),
            color: r.color ?? 0, hoist: r.hoist, mentionable: r.mentionable, position: r.position,
        }));
    return { channels, roles, capturedAt: new Date().toISOString() };
}

async function autoBackup(guild, trigger) {
    const data = snapshotGuildData(guild);
    try {
        const id = saveBackup(db, {
            guild_id: guild.id,
            name: `auto-${trigger}-${Date.now()}`,
            data,
            created_by: 'system',
        });
        return id;
    } catch (err) {
        console.error('[security-p3] auto-backup failed:', err.message);
        return null;
    }
}

function isPanicActive(guildId) {
    return listPanicOverwrites(db, guildId).length > 0;
}

// ── 🔒 القفل الذكي (بند 96): تغطية كاملة نصوص + صوت + فتح تلقائي ──
const SMART_LOCK_UNLOCK_MINUTES = Number(process.env.SMART_LOCK_UNLOCK_MINUTES) || 30;
const smartLockTimers = new Map(); // guildId -> timer handle
const smartLockUntil = new Map();  // guildId -> Date unlock


function isLockableTextChannel(ch) {
    return ch.type === ChannelType.GuildText || ch.type === ChannelType.GuildAnnouncement || ch.type === ChannelType.GuildForum;
}

function isLockableVoiceChannel(ch) {
    return ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice;
}

async function enablePanic(guild, reason) {
    if (isPanicActive(guild.id)) return null;
    clearPanicOverwrites(db, guild.id);
    let textLocked = 0;
    let voiceLocked = 0;
    for (const ch of guild.channels.cache.values()) {
        const isText = isLockableTextChannel(ch);
        const isVoice = isLockableVoiceChannel(ch);
        if (!isText && !isVoice) continue;
        const everyone = ch.permissionOverwrites.cache.get(guild.id);
        savePanicOverwrite(
            db, guild.id, ch.id,
            !!everyone,
            everyone ? bits(everyone.allow).toString() : null,
            everyone ? bits(everyone.deny).toString() : null,
        );
        try {
            if (isVoice) {
                await ch.permissionOverwrites.edit(guild.roles.everyone, { Connect: false, Speak: false }).catch(() => {});
                voiceLocked += 1;
            } else {
                await ch.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: false }).catch(() => {});
                textLocked += 1;
            }
        } catch { /* نتجاوز */ }
    }
    if (textLocked + voiceLocked === 0) {
        clearPanicOverwrites(db, guild.id);
        return null;
    }

    // 🕐 فتح تلقائي بعد المدة (القفل الذكي النهائي)
    const unlockAt = new Date(Date.now() + SMART_LOCK_UNLOCK_MINUTES * 60 * 1000);
    smartLockUntil.set(guild.id, unlockAt);
    const prevTimer = smartLockTimers.get(guild.id);
    if (prevTimer) clearTimeout(prevTimer);
    smartLockTimers.set(guild.id, setTimeout(async () => {
        const wasOn = await disablePanic(guild);
        if (wasOn) {
            await logSecurity(guild, {
                color: LOG_COLOR.success,
                title: '🔓 الفتح التلقائي — القفل الذكي',
                description: 'انتهت مدة القفل الذكي واتفتحت الرومات (نصية وصوتية) تلقائياً — الوضع الطبيعي رجع.',
            });
        }
    }, SMART_LOCK_UNLOCK_MINUTES * 60 * 1000));

    await logSecurity(guild, {
        color: LOG_COLOR.danger,
        title: '🔒 القفل الذكي — مفعّل',
        description:
            `**السبب:** ${reason}\n` +
            `• 🔇 اتقفلت الكتابة في **${textLocked}** روم نصي\n` +
            `• 🔇 اتقفل الصوت (دخول/تكلم) في **${voiceLocked}** روم صوتي\n` +
            `• 🕐 فتح تلقائي: <t:${Math.floor(unlockAt.getTime() / 1000)}:R>\n` +
            `• ⏹️ فتح يدوي: \`/panic disable\``,
    });

    return { ok: true, textLocked, voiceLocked, unlockAt };
}

async function disablePanic(guild) {
    const timer = smartLockTimers.get(guild.id);
    if (timer) clearTimeout(timer);
    smartLockTimers.delete(guild.id);
    smartLockUntil.delete(guild.id);
    const rows = listPanicOverwrites(db, guild.id);
    if (!rows.length) return false;
    for (const row of rows) {
        const ch = guild.channels.cache.get(row.channel_id);
        if (!ch) continue;
        if (Number(row.had_overwrite)) {
            await ch.permissionOverwrites.edit(guild.roles.everyone, {
                allow: bits(row.prev_allow),
                deny: bits(row.prev_deny),
            }).catch(() => {});
        } else {
            await ch.permissionOverwrites.delete(guild.roles.everyone).catch(() => {});
        }
    }
    clearPanicOverwrites(db, guild.id);
    return true;
}

// بند 36: مسح جماعي للقنوات
const chDelTracker = new Map(); // guildId -> [timestamps]
const CHANNEL_DELETE_THRESHOLD = 2;
const CHANNEL_DELETE_WINDOW_MS = 60_000;

function channelDeleteCount(guildId) {
    const arr = chDelTracker.get(guildId) ?? [];
    const now = Date.now();
    arr.push(now);
    const cutoff = now - CHANNEL_DELETE_WINDOW_MS;
    while (arr.length && arr[0] < cutoff) arr.shift();
    chDelTracker.set(guildId, arr);
    return arr.length;
}

// بند 38: حد الحظر الجماعي لكل مشرف
const banTracker = new Map(); // guildId -> Map<executorId, timestamps[]>
const BAN_LIMIT = 3;
const BAN_WINDOW_MS = 10 * 60 * 1000;
const strippedAdmins = new Map(); // guildId -> Map<executorId, { roles: [], timer }>

function adminBanCount(guildId, executorId) {
    if (!banTracker.has(guildId)) banTracker.set(guildId, new Map());
    const perGuild = banTracker.get(guildId);
    const arr = perGuild.get(executorId) ?? [];
    const now = Date.now();
    arr.push(now);
    const cutoff = now - BAN_WINDOW_MS;
    while (arr.length && arr[0] < cutoff) arr.shift();
    perGuild.set(executorId, arr);
    return arr.length;
}

// بند 42/45: تتبع تغيير الأسماء (بند 45)
const nameChangeTracker = new Map(); // userId -> [timestamps]
const NAME_CHANGE_LIMIT = 3;
const NAME_CHANGE_WINDOW_MS = 60 * 60 * 1000;

// ═══════════════════════════════════════════════════════════════
//  D) بنية (35 / 41 / 49)
// ═══════════════════════════════════════════════════════════════

// بند 49: فحص قنوات اللوجات + إعادة إنشاء المحذوفة
const LOG_CHANNEL_PLANS = [
    { envKey: 'SECURITY_LOG_CHANNEL_ID', name: '📋│logs' },
    { envKey: 'BACKUP_LOG_CHANNEL_ID',   name: '📋│logs' },
    { envKey: 'TICKET_LOG_CHANNEL_ID',   name: '🎫│ticket-logs' },
    { envKey: 'HEARTBEAT_CHANNEL_ID',    name: '📋│logs' },
];

async function healthCheckLogChannels(guild) {
    let recreated = 0;
    for (const plan of LOG_CHANNEL_PLANS) {
        const envId = String(process.env[plan.envKey] || '').trim();
        if (!envId) continue;
        // ممكن يكون ات-restore قبل كده ب ID جديد
        const restored = getRestoredChannel(db, guild.id, envId);
        const resolvedId = restored?.new_id ?? envId;
        let existing = guild.channels.cache.get(resolvedId);
        if (!existing) {
            existing = await guild.channels.fetch(resolvedId).catch(() => null);
        }
        if (existing && existing.isTextBased?.()) continue;

        // مش موجود — نعملها تاني
        try {
            const parent = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory);
            const created = await guild.channels.create({
                name: plan.name,
                type: ChannelType.GuildText,
                parent: parent?.id,
                topic: '🛡️ أُعيد إنشاؤه تلقائياً بواسطة فحص صحة اللوجات',
                reason: 'Webhook/Log Health Check — auto recreate',
            });
            recordRestoredChannel(db, guild.id, envId, created.id, plan.name);
            await created.send({
                embeds: [styledLog({ color: LOG_COLOR.info, title: '🩺 لوحة اللوجات شغالة', description: 'اتأكدنا إن القناة دي موجودة بعد إعادة إنشائها تلقائياً.' })],
            }).catch(() => {});
            recreated += 1;
        } catch (err) {
            console.error('[security-p3] log channel recreate failed:', err.message);
        }
    }
    if (recreated > 0) {
        await logSecurity(guild, {
            title: 'إعادة إنشاء قنوات لوجات',
            description: `اتعاد إنشاء **${recreated}** قناة لوجات كانت اتحذفت أو ضاعت.`,
        });
    }
}

// بند 41: تنظيف البيانات الأقدم من 90 يوم
// Item 41: drop security data older than 90 days.
//
// Only history/event tables are swept. The previous behaviour auto-discovered
// every table that has a `created_at` column, which also hit CONFIG and STATE
// tables whose very *existence* drives behaviour, so they were wiped
// silently once they aged past 90 days:
//   security_bot_whitelist (whitelist entries revoked),
//   private_categories     (private-channel registry lost),
//   private_voice.rooms    (active-room ownership records lost),
//   lockdown_meta / lockdown_excluded (active lockdown state lost),
//   security_channel_restore (id-remap lost),
//   honeypot `quarantine`  (a row == an active quarantine => members released),
//   `pardon_requests`      (a row == a pending pardon request).
const PURGEABLE_TABLES = new Set([
    'security_events',       // audit trail (already in purgeOldSecurityData's list)
    'security_panic',        // tamper log
    'security_backups',      // channel snapshots kept for rollback
    'lockdown_snapshots',    // already in purgeOldSecurityData's list
    'lockdown_overwrites',   // already in purgeOldSecurityData's list
    'verification_attempts', // history of verification attempts
    'owner_actions',         // history of owner commands
]);

function purgeAllDatabases() {
    let total = 0;
    for (const file of readdirSync(dataDir)) {
        if (!file.endsWith('.db') || file.endsWith('-wal') || file.endsWith('-shm')) continue;
        if (file.endsWith('.db-wal') || file.endsWith('.db-shm')) continue;
        const full = join(dataDir, file);
        try {
            const dbFile = openDb(full);
            dbFile.pragma('journal_mode = WAL');
            const tables = dbFile.prepare(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
            ).all().map((r) => r.name);
            let fileCleaned = 0;
            for (const table of tables) {
                try {
                    if (!PURGEABLE_TABLES.has(table)) continue;
                    const cols = dbFile.prepare(`PRAGMA table_info("${table}")`).all().map((c) => c.name);
                    if (!cols.includes('created_at')) continue;
                    const before = dbFile.prepare(`SELECT COUNT(*) c FROM "${table}"`).get().c;
                    if (!before) continue;
                    const { changes } = dbFile.prepare(
                        `DELETE FROM "${table}" WHERE datetime(created_at) < datetime('now', '-90 days')`
                    ).run();
                    fileCleaned += changes;
                } catch { /* جدول تاني — نتجاوزه */ }
            }
            dbFile.close();
            if (fileCleaned > 0) {
                total += fileCleaned;
                console.log(`🗑️ [security-p3] purged ${fileCleaned} rows from ${file}`);
            }
        } catch { /* ملف مكسور/مقفول — نتجاوز */ }
    }
    return total;
}

// ── الحصر التام: الـ Unverified يشوف ✅│التحقق بس + ممنوع يكتب فيها ──
const LOCKDOWN_UNVERIFIED_ROLE = process.env.UNVERIFIED_ROLE_ID || '1558925400384733264'; // ❌ | Unverified
const LOCKDOWN_VERIFY_CHANNEL = (process.env.VERIFY_CHANNEL_ID || '1560463454039711875').trim(); // ✅│التحقق
const VIEW_CHANNEL_BIT = 1024n;   // 1 << 10
const SEND_MESSAGES_BIT = 2048n;  // 1 << 11

export async function enforceUnverifiedLockdown(guild) {
    if (!guild) return 0;
    await guild.roles.fetch?.().catch(() => {});
    const role = guild.roles.cache.get(LOCKDOWN_UNVERIFIED_ROLE);
    if (!role) return 0;
    await guild.channels.fetch?.().catch(() => {});
    const channels = [...guild.channels.cache.values()];
    // الحصر التام: قناة التحقق فقط هي المرئية لغير المتحققين
    const visible = new Set([LOCKDOWN_VERIFY_CHANNEL]);

    let changed = 0;
    for (const ch of channels) {
        const isVisible = visible.has(ch.id);
        const ov = ch.permissionOverwrites?.cache?.get(LOCKDOWN_UNVERIFIED_ROLE);
        const allow = ov ? bits(ov.allow) : 0n;
        const deny = ov ? bits(ov.deny) : 0n;
        let wantAllow = allow;
        let wantDeny = deny;
        if (isVisible) {
            // مرئية + ممنوع الكتابة فيها نهائياً
            wantAllow |= VIEW_CHANNEL_BIT;
            wantDeny &= ~VIEW_CHANNEL_BIT;
            wantAllow &= ~SEND_MESSAGES_BIT;
            wantDeny |= SEND_MESSAGES_BIT;
        } else {
            wantAllow &= ~VIEW_CHANNEL_BIT;
            wantDeny |= VIEW_CHANNEL_BIT;
        }
        if (wantAllow === allow && wantDeny === deny) continue;
        try {
            const perms = isVisible
                ? { ViewChannel: true, SendMessages: false }
                : { ViewChannel: false };
            await ch.permissionOverwrites.edit(LOCKDOWN_UNVERIFIED_ROLE, perms);
            changed++;
        } catch { /* قناة/صلاحيات مش متاحة — نتجاوز */ }
    }
    return changed;
}

// ── حماية قناة التحقق: @everyone ممنوع يشوفها/يكتب + البوت يستمر يشوفها ──
// الفكرة: إحنا بس عايزين الـ Unverified يشوف قناة التحقق؛ المتحققون بعد كده ميشوفوهاش.
export async function enforceVerifyChannelGuard(guild) {
    if (!guild) return 0;
    await guild.roles.fetch?.().catch(() => {});
    await guild.channels.fetch?.().catch(() => {});
    const ch = guild.channels.cache.get(LOCKDOWN_VERIFY_CHANNEL);
    if (!ch || !ch.permissionOverwrites) return 0;
    let changed = 0;
    const everyone = guild.roles?.everyone;

    // @everyone: منع الرؤية + منع الكتابة
    if (everyone) {
        try {
            const eo = ch.permissionOverwrites.cache.get(everyone.id);
            const eAllow = bits(eo?.allow);
            const eDeny = bits(eo?.deny);
            const wantAllow = eAllow & ~VIEW_CHANNEL_BIT & ~SEND_MESSAGES_BIT;
            const wantDeny = eDeny | VIEW_CHANNEL_BIT | SEND_MESSAGES_BIT;
            if (wantAllow !== eAllow || wantDeny !== eDeny) {
                await ch.permissionOverwrites.edit(everyone, { ViewChannel: false, SendMessages: false });
                changed++;
            }
        } catch { /* نتجاوز */ }
    }

    // دور البوت: لازم يفضل يشوف/يدير القناة حتى بعد رفض @everyone
    const botRole = guild.members?.me?.roles?.highest;
    if (botRole && botRole.id !== everyone?.id) {
        try {
            const bo = ch.permissionOverwrites.cache.get(botRole.id);
            const bAllow = bits(bo?.allow);
            const bDeny = bits(bo?.deny);
            const wantAllow = bAllow | VIEW_CHANNEL_BIT;
            const wantDeny = bDeny & ~VIEW_CHANNEL_BIT;
            if (wantAllow !== bAllow || wantDeny !== bDeny) {
                await ch.permissionOverwrites.edit(botRole, { ViewChannel: true });
                changed++;
            }
        } catch { /* نتجاوز */ }
    }
    return changed;
}

// ── Cog setup ──

export function setup(client) {
    const guildId = process.env.GUILD_ID;

    // ══ snapshot دوري للرتب + القنوات المحمية + فحص اللوجات + تنقية ══
    async function maintenance(guild) {
        await guild.roles.fetch().catch(() => {});
        await guild.channels.fetch().catch(() => {});
        await snapshotAllRoles(guild);
        await snapshotProtectedChannels(guild);
        await healthCheckLogChannels(guild);
        if (!VERIFICATION_ENABLED) return;
        const relocked = await enforceUnverifiedLockdown(guild);
        const guarded = await enforceVerifyChannelGuard(guild);
        if (relocked > 0 || guarded > 0) {
            await logSecurity(guild, {
                title: 'تعزيز الحصر التام (✅│التحقق بس)',
                description: `اتعدل **${relocked}** قناة في الحصر + **${guarded}** إعداد على قناة التحقق — الوضع الآمن: غير المتحقق يشوف ✅│التحقق بس وممنوع يكتب، والمتحقق ميشوفهاش.`,
            });
        }
    }

    async function onReady() {
        const guild = client.guilds.cache.get(guildId) ?? client.guilds.cache.first();
        if (!guild) return;
        await maintenance(guild);
        const purged = purgeAllDatabases();
        if (purged > 0) {
            await logSecurity(guild, {
                title: 'تنظيف قواعد البيانات',
                description: `اتحذفت **${purged}** سجل قديم (أقدم من 90 يوم).`,
                color: LOG_COLOR.info,
            });
        }
        setInterval(() => { maintenance(guild); }, 60 * 60 * 1000).unref();
        setInterval(() => { purgeAllDatabases(); }, DAILY_MS).unref();
    }
    if (client.isReady()) setTimeout(() => onReady(), 4000);
    else client.once('ready', () => setTimeout(() => onReady(), 4000));

    // ── A) Message auto-mod ──
    // تنبيه لمرة واحدة كل دقيقتين لكل عضو (منع السبام) لو حاول يكتب في قناة التحقق
    const verifyWriteWarned = new Map();
    client.on('messageCreate', async (message) => {
        if (!message.guild || message.author.bot) return;

        // 🔒 الحصر التام: قناة التحقق ممنوع الكتابة فيها — أي رسالة بشرية تتمسح فورًا
        if (VERIFICATION_ENABLED && message.channelId === LOCKDOWN_VERIFY_CHANNEL) {
            await message.delete().catch(() => {});
            const now = Date.now();
            const last = verifyWriteWarned.get(message.author.id) ?? 0;
            if (now - last > 120_000) {
                verifyWriteWarned.set(message.author.id, now);
                await message.author
                    .send('👋 قناة التحقق مخصّصة **لزر التحقق بس** — من فضلك اضغط على زر ✅ بدل الكتابة.')
                    .catch(() => {});
                await logSecurity(message.guild, {
                    title: 'رسالة في قناة التحقق',
                    description: `العضو ${message.author} حاول يكتب في ✅│التحقق — اتمسحت الرسالة وأخدناه بالتنبيه.`,
                    color: LOG_COLOR.warn,
                }).catch(() => {});
            }
            return;
        }

        if (isStaffMember(message.member)) return;

        // بند 43: منشن مفرط
        const mentions =
            message.mentions.users.size +
            message.mentions.roles.size +
            (message.mentions.everyone ? 1 : 0);
        if (mentions > MENTION_MAX) {
            await message.delete().catch(() => {});
            await message.member?.timeout(30_000, 'Anti-Mass-Mention').catch(() => {});
            await logSecurity(message.guild, {
                title: 'منشن مفرط',
                description: `<@${message.author.id}> بعت رسالة فيها **${mentions}** منشن. اتحذفت الرسالة واتقيّد 30 ثانية.`,
            });
            return;
        }

        // بند 33: فلتر الروابط الخبيثة
        const linkVerdict = classifyLink(message.content);
        if (linkVerdict) {
            await message.delete().catch(() => {});
            await message.author.send({
                embeds: [styledLog({
                    color: LOG_COLOR.danger,
                    title: '🚫 رسالتك اتحذفت',
                    description: `الرسالة دي فيها رابط محظور:\n> ${linkVerdict.reason}\n\nلو ده غلط، تواصل مع أي مشرف.`,
                })],
            }).catch(() => {});
            await logSecurity(message.guild, {
                title: 'رابط خبيث محظور',
                description: `<@${message.author.id}> بعت رابط محظور (${linkVerdict.reason}) — اتحذف واتنبّه.`,
                fields: [{ name: 'الرابط', value: message.content.slice(0, 1000) || '—' }],
            });
            return;
        }

        // بند 32: سبام سريع
        if (spamHit(message.author.id)) {
            await message.delete().catch(() => {});
            await message.member?.timeout(SPAM_MUTE_MS, 'Anti-Spam').catch(() => {});
            await logSecurity(message.guild, {
                title: 'سبام متكرر',
                description: `<@${message.author.id}> بعت **+5 رسائل** في 3 ثوانٍ — اتعمل له كتم كتابي دقيقة.`,
            });
            spamTimes.set(message.author.id, []);
        }

        // بند إضافي: الرقابة الذكية بالسياق (AI Contextual Auto-Moderation)
        if (process.env.OPENROUTER_API_KEY && message.content && message.content.length > 5) {
            void (async () => {
                try {
                    const check = await checkToxicity(message.content);
                    if (check && check.toxic) {
                        await message.delete().catch(() => {});
                        await message.member?.timeout(60_000, `AI Auto-Mod: ${check.reason || 'محتوى مخالف'}`).catch(() => {});
                        await logSecurity(message.guild, {
                            title: '🤖 كشف ذكاء اصطناعي لمحتوى مخالف',
                            description: `<@${message.author.id}> بعت رسالة تم حذفها ومعاقبته كتم دقيقة:\n> **السبب:** ${check.reason || 'محتوى غير لائق'}`,
                            color: LOG_COLOR.danger,
                            fields: [{ name: 'مقتطف من الرسالة', value: message.content.slice(0, 300) }],
                        });
                    }
                } catch (aiErr) {
                    console.error('[AI-Mod] Error checking message:', aiErr?.message ?? aiErr);
                }
            })();
        }
    });

    // ══ B) Join/Identity ══
    client.on('guildMemberAdd', async (member) => {
        if (member.user.bot) {
            // بند 39: طرد البوتات غير الموثوقة
            const allowed =
                member.id === client.user.id ||
                BOT_WHITELIST_ENV.includes(member.id) ||
                isBotWhitelisted(db, member.guild.id, member.id);
            if (!allowed) {
                await member.kick('Anti-Bot: بوت غير مأذون').catch(() => {});
                await logSecurity(member.guild, {
                    title: 'بوت غير مأذون اتطرد',
                    description: `البوت **${member.user.tag}** (<@${member.id}>) اتحاول يدخل السيرفر — اتطرد تلقائياً.`,
                });
            }
            return;
        }
        // بند 34: حساب أقل من 7 أيام
        const accountAge = Date.now() - (member.user.createdTimestamp ?? Date.now());
        if (accountAge < 7 * 24 * 60 * 60 * 1000) {
            const days = Math.max(0, Math.floor(accountAge / (24 * 60 * 60 * 1000)));
            await logSecurity(member.guild, {
                title: 'حساب حديث (Alt)',
                description: `<@${member.id}> انضم بحساب عمره **${days} يوم** — راقب النشاط.`,
                color: LOG_COLOR.warn,
            });
        }
    });

    client.on('guildMemberUpdate', async (oldMember, newMember) => {
        const guild = newMember.guild;
        if (!guild) return;

        const oldName = oldMember.nickname ?? oldMember.user.username;
        const newName = newMember.nickname ?? newMember.user.username;

        // بند 44: زالغو
        if (newMember.nickname && ZALGO_RE.test(newMember.nickname)) {
            const cleaned = newMember.nickname.replace(ZALGO_RE, '').trim() || 'عضو';
            await newMember.setNickname(cleaned, 'Anti-Zalgo').catch(() => {});
            await logSecurity(guild, {
                title: 'اسم زالغو اتعدل',
                description: `اتشال الزغرفة (الأحرف الخفية) من اسم **${newMember.user.username}** — وبقى **${cleaned}**.`,
                color: LOG_COLOR.warn,
            });
            return;
        }

        // بند 45: تغيير الاسم المتكرر
        if (oldName !== newName && !isStaffMember(newMember)) {
            const arr = nameChangeTracker.get(newMember.id) ?? [];
            arr.push(Date.now());
            const cutoff = Date.now() - NAME_CHANGE_WINDOW_MS;
            while (arr.length && arr[0] < cutoff) arr.shift();
            nameChangeTracker.set(newMember.id, arr);
            if (arr.length > NAME_CHANGE_LIMIT) {
                await logSecurity(guild, {
                    title: 'تغيير اسم متكرر',
                    description: `<@${newMember.id}> غيّر اسمه **${arr.length} مرات** خلال ساعة.\nالأسماء: **${oldName}** ← **${newName}**`,
                    color: LOG_COLOR.warn,
                });
                nameChangeTracker.delete(newMember.id);
            }
        }

        // بند 31 (نصف): اتنشن رتبة خطيرة للعضو
        const added = [...newMember.roles.cache.keys()].filter(
            (id) => !oldMember.roles.cache.has(id),
        );
        if (added.length) {
            const executor = await getAuditActor(guild, AuditLogEvent.MemberRoleUpdate, newMember.id);
            if (executor && !isOwnerId(executor.id, guild) && executor.id !== client.user.id) {
                for (const roleId of added) {
                    const role = guild.roles.cache.get(roleId);
                    if (!role) continue;
                    const dangerous = DANGEROUS_BITS.filter((b) => role.permissions.has(b));
                    if (dangerous.length) {
                        await newMember.roles.remove(role, 'Permission Guard: role خطيرة').catch(() => {});
                        await logSecurity(guild, {
                            title: 'رتبة خطيرة اتنزعت',
                            description: `<@${executor.id}> حاول يدي <@${newMember.id}> رتبة **${role.name}** فيها صلاحيات حساسة — اتنزعت فوراً.`,
                            fields: [{ name: 'الصلاحيات', value: dangerous.map(dangerousName).join('، ') }],
                        });
                    }
                }
            }
        }
    });

    // ══ C) Anti-Nuke ══

    // بند 31 (نصف): إضافة Administrator لرتبة بالخطأ
    client.on('roleUpdate', async (oldRole, newRole) => {
        const guild = newRole.guild;
        if (!guild) return;
        const gained = DANGEROUS_BITS.filter(
            (b) => newRole.permissions.has(b) && !oldRole.permissions.has(b),
        );
        if (!gained.length) {
            try { saveRoleSnapshot(db, guild.id, newRole); } catch {}
            return;
        }
        const executor = await getAuditActor(guild, AuditLogEvent.RoleUpdate, newRole.id);
        if (executor && (isOwnerId(executor.id, guild) || executor.id === client.user.id)) {
            try { saveRoleSnapshot(db, guild.id, newRole); } catch {}
            return;
        }
        // نسحب الصلاحيات الخطيرة من الرتبة
        try {
            const cleanBitfield = newRole.permissions.bitfield & ~DANGEROUS_BITFIELD;
            await newRole.setPermissions(cleanBitfield, 'Permission Guard');
            saveRoleSnapshot(db, guild.id, newRole);
            await logSecurity(guild, {
                title: 'صلاحية خطيرة اتنزعت من رتبة',
                description: `الرتبة **${newRole.name}** اتضافلها صلاحيات حساسة — اتسحبت فوراً.`,
                fields: [{ name: 'الصلاحيات', value: gained.map(dangerousName).join('، ') }],
            });
        } catch (err) {
            console.error('[security-p3] permission guard failed:', err.message);
        }
    });

    // بند 36: مسح جماعي للقنوات → طوارئ + نسخ احتياطي
    client.on('channelDelete', async (channel) => {
        if (!channel.guild) return;
        const guild = channel.guild;
        if (channelDeleteCount(guild.id) > CHANNEL_DELETE_THRESHOLD && !isPanicActive(guild.id)) {
            const executor = await getAuditActor(guild, AuditLogEvent.ChannelDelete, channel.id);
            if (!executor || !isOwnerId(executor.id, guild)) {
                await autoBackup(guild, 'mass-channel-delete');
                await enablePanic(guild, `مسح جماعي للقنوات${executor ? ` بواسطة <@${executor.id}>` : ''}`);
                await logSecurity(guild, {
                    title: '🚨 مسح جماعي للقنوات — وضع الطوارئ',
                    description: `اتحذف أكتر من **2 قناة** في دقيقة واحدة${executor ? ` بواسطة <@${executor.id}>` : ''}.\nاتعمل نسخة احتياطية + اتقفلت الكتابة في كل الرومات.`,
                });
                if (executor) {
                    const member = await guild.members.fetch(executor.id).catch(() => null);
                    if (member && !isOwnerId(member.id, guild)) {
                        for (const role of member.roles.cache.values()) {
                            if (DANGEROUS_BITS.some((b) => role.permissions.has(b))) {
                                await member.roles.remove(role, 'Anti-Nuke: mass channel delete').catch(() => {});
                            }
                        }
                    }
                }
            }
        }
    });

    // بند 37: استرجاع الرتب المحذوفة
    client.on('roleDelete', async (role) => {
        const guild = role.guild;
        if (!guild) return;
        const snap = getRoleSnapshot(db, guild.id, role.id);
        if (!snap) return;
        const executor = await getAuditActor(guild, AuditLogEvent.RoleDelete, role.id);
        if (executor && isOwnerId(executor.id, guild)) {
            deleteRoleSnapshot(db, guild.id, role.id);
            return;
        }
        try {
            const created = await guild.roles.create({
                name: snap.name,
                permissions: bits(snap.permissions),
                color: Number(snap.color ?? 0),
                hoist: !!Number(snap.hoist ?? 0),
                mentionable: !!Number(snap.mentionable ?? 0),
                reason: 'Anti-Mass Role Delete — auto restore',
            });
            saveRoleSnapshot(db, guild.id, created);
            await logSecurity(guild, {
                title: 'رتبة محذوفة اتسترجعت',
                description: `الرتبة **${snap.name}** اتحذفت${executor ? ` بواسطة <@${executor.id}>` : ''} — اتعاد إنشاؤها بصلاحياتها.`,
            });
        } catch (err) {
            console.error('[security-p3] role restore failed:', err.message);
        }
    });

    // بند 38: حد الحظر لكل مشرف
    client.on('guildMemberRemove', async (member) => {
        if (!member.guild) return;
        const guild = member.guild;
        const audit = await guild.fetchAuditLogs({ limit: 1 }).catch(() => null);
        const entry = audit?.entries?.first();
        if (entry?.action === AuditLogEvent.MemberBanAdd && entry.executor?.id) {
            const executorId = entry.executor.id;
            if (isOwnerId(executorId, guild)) return;
            if (adminBanCount(guild.id, executorId) > BAN_LIMIT) {
                const executor = await guild.members.fetch(executorId).catch(() => null);
                if (!executor) return;
                const dangerousRoles = [...executor.roles.cache.values()].filter(
                    (r) => r.permissions.has(PermissionFlagsBits.BanMembers) || r.permissions.has(PermissionFlagsBits.KickMembers),
                );
                if (!dangerousRoles.length) return;
                // ⚠️ نسجّل الصلاحيات الأصلية الأول قبل السحب عشان الإرجاع يبقى دقيق
                const savedPerms = dangerousRoles.map((r) => ({ id: r.id, perms: String(r.permissions.bitfield) }));
                // نسحب صلاحية الحظر/الطرد مؤقتاً
                for (const role of dangerousRoles) {
                    const clean = role.permissions.bitfield &
                        ~(PermissionFlagsBits.BanMembers | PermissionFlagsBits.KickMembers);
                    await role.setPermissions(clean, 'Anti-Mass Ban').catch(() => {});
                }
                if (!strippedAdmins.has(guild.id)) strippedAdmins.set(guild.id, new Map());
                const restoreTimer = setTimeout(async () => {
                    // إعادة الصلاحيات بعد 10 دقايق
                    const entry2 = strippedAdmins.get(guild.id)?.get(executorId);
                    if (!entry2) return;
                    for (const saved of entry2.roles) {
                        const role = guild.roles.cache.get(saved.id);
                        if (role) await role.setPermissions(bits(saved.perms), 'Restore after anti-mass-ban').catch(() => {});
                    }
                    strippedAdmins.get(guild.id)?.delete(executorId);
                }, BAN_WINDOW_MS);
                restoreTimer.unref?.();
                strippedAdmins.get(guild.id).set(executorId, { roles: savedPerms, timer: restoreTimer });
                await logSecurity(guild, {
                    title: 'حد الحظر اتعبر — صلاحيات اتسحبت',
                    description: `<@${executorId}> عمِل **${BAN_LIMIT} بانات** خلال 10 دقائق — اتسحبت صلاحيات الحظر/الطرد من رتبه مؤقتاً، وترجع بعد 10 دقايق.`,
                });
            }
        }
    });

    // بند 47: استعادة القنوات المحمية
    const channelRestoreInProgress = new Set();
    client.on('channelUpdate', async (oldChannel, newChannel) => {
        const guild = newChannel.guild;
        if (!guild || !newChannel.isTextBased?.()) return;
        const protectedNow = PROTECTED_CHANNEL_NAMES.some((n) => newChannel.name.includes(n));
        if (!protectedNow) return;
        // تجاهل الأحداث أثناء استعادة البوت (منع حلقة)
        if (channelRestoreInProgress.has(newChannel.id)) return;

        const snap = getChannelSnapshot(db, guild.id, newChannel.id);

        // جلب منفّذ الإجراء من سجل الإجراءات (مع تأخير بسيط لتوفره)
        let executor = await getAuditActor(guild, AuditLogEvent.ChannelUpdate, newChannel.id);
        if (!executor) {
            await new Promise((r) => setTimeout(r, 600));
            executor = await getAuditActor(guild, AuditLogEvent.ChannelUpdate, newChannel.id);
        }
        const clientUser = guild.client?.user ?? client?.user;
        const authorized = !!executor && (executor.id === clientUser?.id || isOwnerId(executor.id, guild));

        // لا يوجد baseline: بذر بس إذا كان التغيير مخوّلاً
        if (!snap) {
            if (authorized) saveChannelSnapshot(db, guild.id, newChannel);
            return;
        }

        // تغيير مخوّل (المالك/الأونر/البوت): حفظ كوضع أصلي جديد
        if (authorized) {
            const current = serializeOverwrites(newChannel);
            if (current !== snap.overwrites) saveChannelSnapshot(db, guild.id, newChannel);
            return;
        }

        // قارن overwrites الحالية بالـ snapshot
        const current = serializeOverwrites(newChannel);
        if (current === snap.overwrites) return;

        // استرجاع
        let saved;
        try { saved = JSON.parse(snap.overwrites); } catch { saved = null; }
        const validSaved = Array.isArray(saved) && saved.every((o) =>
            /^\d+$/.test(String(o?.allow ?? '0')) && /^\d+$/.test(String(o?.deny ?? '0')));
        if (!validSaved) {
            // snapshot فاسد: لا نستبدله بحالة غير مخوّلة
            return;
        }

        channelRestoreInProgress.add(newChannel.id);
        try {
            const savedIds = new Set(saved.map((o) => String(o.id)));
            // إزالة overwrites غير موجودة في الـ baseline
            for (const ow of [...newChannel.permissionOverwrites.cache.values()]) {
                if (!savedIds.has(String(ow.id))) {
                    await newChannel.permissionOverwrites.delete(ow.id).catch(() => {});
                }
            }
            // استعادة allow/deny لكل overwrite في الـ baseline
            for (const o of saved) {
                await newChannel.permissionOverwrites.edit(o.id, {
                    allow: bits(o.allow),
                    deny: bits(o.deny),
                }).catch(() => {});
            }
            saveChannelSnapshot(db, guild.id, newChannel);
            await logSecurity(guild, {
                title: 'قناة محمية اتسترجعت',
                description: `القناة **${newChannel.name}** اتعالجت صلاحياتها — رجعناها للوضع الأصلي.`,
            });
            const changes = recordPermissionChange(guild.id, executor?.id);
            if (changes >= 5 && !isPanicActive(guild.id)) {
                await autoBackup(guild, 'permission-escalation');
                await enablePanic(guild, 'تغييرات صلاحيات متكررة');
                await logSecurity(guild, {
                    title: '🚨 تصعيد حماية: تغييرات صلاحيات متكررة',
                    description: `اتنفّذ **${changes}** تغيير صلاحيات خلال 10 دقايق — فعّلنا وضع الطوارئ.`,
                });
            }
        } finally {
            // إبقاء العلم لفترة قصيرة لامتصاص الأحداث المتأخرة
            setTimeout(() => channelRestoreInProgress.delete(newChannel.id), 1200);
        }
    });

    // ══ D) بنية ══

    // بند 35: حذف الويب هوك غير المصرح
    client.on('webhookCreate', async (webhook) => {
        const guild = webhook.guild;
        if (!guild) return;
        const executor = webhook.executor
            ?? (await getAuditActor(guild, AuditLogEvent.WebhookCreate, webhook.id));
        const allowed = executor === null
            ? false
            : executor.id === client.user.id
            || isOwnerId(executor.id, guild)
            || isBotWhitelisted(db, guild.id, executor.id);
        if (!allowed) {
            await webhook.delete('Auto-Webhook Purge').catch(() => {});
            const by = executor ? `<@${executor.id}>` : 'شخص مجهول';
            await logSecurity(guild, {
                title: 'ويب هوك غير مأذون اتشال',
                description: `الويب هوك **${webhook.name}** اتعمل${executor ? ` بواسطة ${by}` : ''} — اتشال فوراً.`,
            });
        }
    });

    // ── أمر /audit-permissions (تقرير drift للقنوات المحمية) ──
    try {
        if (!client.slashCommands) client.slashCommands = new Map();
        const auditCmd = {
            data: new SlashCommandBuilder()
                .setName('audit-permissions')
                .setDescription('📋 تقرير drift لصلاحيات القنوات المحمية')
                .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
            async execute(interaction, c) {
                const guild = interaction.guild ?? c.guilds.cache.first();
                const rows = auditChannelPermissions(guild);
                const changed = rows.filter((r) => r.changed);
                const embed = new EmbedBuilder()
                    .setTitle('📋 تقرير صلاحيات القنوات المحمية')
                    .setColor(changed.length ? 0xef4444 : 0x22c55e)
                    .setDescription(changed.length ? `اتغيّرت **${changed.length}** قناة` : '✅ ماكو drift — كل القنوات بوضعها الأصلي')
                    .addFields(rows.slice(0, 10).map((r) => ({ name: r.channelName, value: r.changed ? '⚠️ تغيّرت' : '✅ أصلي', inline: true })))
                    .setTimestamp();
                return interaction.reply({ embeds: [embed], ephemeral: true });
            },
        };
        client.slashCommands.set('audit-permissions', auditCmd);
    } catch { /* ignore */ }

    // ── قفل تعزيزي: أي قناة جديدة تتقفل على Unverified (الحصر التام) ──
    client.on('channelCreate', async (channel) => {
        if (!channel.guild) return;
        try {
            const isVisible = channel.id === LOCKDOWN_VERIFY_CHANNEL;
            await channel.permissionOverwrites.edit(
                LOCKDOWN_UNVERIFIED_ROLE,
                isVisible ? { ViewChannel: true, SendMessages: false } : { ViewChannel: false }
            );
            if (isVisible) await enforceVerifyChannelGuard(channel.guild);
        } catch { /* نتجاوز */ }
    });

}

// ── Audit permissions (baseline vs current) ──
const permissionChangeTracker = new Map();

export function recordPermissionChange(guildId, actorId = 'unknown', nowMs = Date.now()) {
    const key = String(guildId ?? 'global');
    const windowMs = 10 * 60 * 1000;
    const arr = permissionChangeTracker.get(key) ?? [];
    arr.push(nowMs);
    while (arr.length && arr[0] < nowMs - windowMs) arr.shift();
    permissionChangeTracker.set(key, arr);
    return arr.length;
}

export function getPermissionChangeCount(guildId, nowMs = Date.now()) {
    const key = String(guildId ?? 'global');
    const arr = permissionChangeTracker.get(key) ?? [];
    const windowMs = 10 * 60 * 1000;
    return arr.filter((t) => nowMs - t <= windowMs).length;
}

export function shouldEscalatePermissions(guildId, threshold = 5, nowMs = Date.now()) {
    return getPermissionChangeCount(guildId, nowMs) >= threshold;
}

export function auditChannelPermissions(guild, dbInstance = db) {
    const results = [];
    if (!guild) return results;
    for (const ch of guild.channels?.cache?.values?.() ?? []) {
        if (!ch?.isTextBased?.()) continue;
        const protectedNow = PROTECTED_CHANNEL_NAMES.some((n) => ch.name?.includes?.(n));
        if (!protectedNow) continue;
        let snap = null;
        try { snap = getChannelSnapshot(dbInstance, guild.id, ch.id); } catch { snap = null; }
        let current = null;
        try { current = serializeOverwrites(ch); } catch { current = null; }
        results.push({
            channelId: ch.id,
            channelName: ch.name,
            hasBaseline: !!snap,
            changed: !!snap && !!current && snap.overwrites !== current,
            baseline: snap?.overwrites ?? null,
            current,
        });
    }
    return results;
}

export const auditPermissions = auditChannelPermissions;
export const getPermissionDrift = auditChannelPermissions;

// ── Regex الزالغو (بند 44) ──
const ZALGO_RE = /[\u0300-\u036f\u0489\u0610-\u0615\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF\u20D0-\u20FF\uFE00-\uFE0F\uFE20-\uFE2F\u1AB0-\u1AFF\u1DC0-\u1DFF]/g;