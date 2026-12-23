// ════════════════════════════════════════════════
//  🛡️  Security Cog
//     - Rate-limit listener على channel/role/member changes
//     - Auto-action: strip_roles / kick / ban
//     - /security-config set|view
//     - /backup create|restore|list|delete
//     - /lockdown enable|disable
// ════════════════════════════════════════════════

import {
    EmbedBuilder,
    AuditLogEvent,
    PermissionFlagsBits,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
} from 'discord.js';
import { openDb } from '../lib/db-common.js';
import { join } from 'node:path';
import { ensureDataDir } from '../lib/data-dir.js';

import {
    ActionType,
    createRateLimiter,
    stripDangerousPermissions,
    snapshotChannelPermissions,
    computeRestorePlan,
    applyLockdownRoles,
    isVoiceLikeChannelType,
    classifyEveryoneVisibility,
    stripLockdownBits,
    SEND_MESSAGES,
    CONNECT,
    VIEW_CHANNEL,
} from '../lib/security.js';
import { toBits } from '../lib/perm-utils.js';
import {
    initSecuritySchema,
    getSecurityConfig,
    setSecurityConfig,
    recordSecurityEvent,
    isLockdownEnabled,
    setLockdown,
    clearLockdown,
    saveBackup,
    listBackups,
    saveLockdownSnapshot,
    getLatestLockdownSnapshot,
    clearLockdownSnapshots,
    recordLockdownOverwrite,
    getLockdownOverwrites,
    clearLockdownOverwrites,
    recordLockdownExcluded,
    listLockdownExcluded,
    isLockdownExcluded,
    clearLockdownExcluded,
} from '../lib/security-db.js';
import { createMenuRegistry } from '../lib/menu-registry.js';
import { styledLog, LOG_COLOR } from '../lib/logstyle.js';

const dataDir = ensureDataDir();

const db = openDb(join(dataDir, 'security.db'));
db.pragma('journal_mode = WAL');
initSecuritySchema(db);

// ── One limiter per guild ──
const limiters = new Map();
function getLimiter(guildId) {
    if (!limiters.has(guildId)) limiters.set(guildId, createRateLimiter());
    return limiters.get(guildId);
}

// ── Per-guild join tracker for raid detection ──
const joinTracker = new Map();
const RAID_THRESHOLD = 8;
const RAID_WINDOW_MS = 10_000;

function trackJoin(guildId, now) {
    if (!joinTracker.has(guildId)) joinTracker.set(guildId, []);
    const arr = joinTracker.get(guildId);
    arr.push(now);
    const cutoff = now - RAID_WINDOW_MS;
    while (arr.length && arr[0] < cutoff) arr.shift();
    return arr.length;
}

async function getAuditActor(guild, actionType) {
    try {
        const fetched = await guild.fetchAuditLogs({ limit: 1, type: actionType });
        return fetched.entries.first()?.executor?.id ?? null;
    } catch { return null; }
}

async function enforceAction(guild, actor, action, logChannelId) {
    const cfg = getSecurityConfig(db, guild.id);
    const chosen = cfg?.action ?? 'strip_roles';

    if (chosen === 'ban' || chosen === 'kick') {
        try {
            const member = await guild.members.fetch(actor).catch(() => null);
            if (!member) return;
            const reason = `Anti-Nuke: ${action} threshold exceeded`;
            if (chosen === 'ban' && member.bannable) {
                await member.ban({ reason });
            } else if (chosen === 'kick' && member.kickable) {
                await member.kick(reason);
            }
        } catch (err) {
            console.error('[security] ban/kick failed:', err.message);
        }
    } else {
        // Default: strip dangerous roles
        try {
            const member = await guild.members.fetch(actor).catch(() => null);
            if (!member) return;
            for (const role of member.roles.cache.values()) {
                if (role.id === guild.id) continue;
                const rp = role.permissions;
                if (rp && (rp.has?.('Administrator') || rp.has?.('ManageRoles')
                    || rp.has?.('ManageChannels') || rp.has?.('BanMembers'))) {
                    try { await member.roles.remove(role, `Anti-Nuke: ${action}`); }
                    catch { /* ignore */ }
                }
            }
        } catch (err) {
            console.error('[security] strip failed:', err.message);
        }
    }

    if (logChannelId) {
        try {
            const ch = await guild.channels.fetch(logChannelId);
            if (ch?.isTextBased?.()) {
                const actionLabels = {
                    channel_create:  'إنشاء قناة',
                    channel_delete:  'حذف قناة',
                    channel_update:  'تعديل قناة',
                    role_create:     'إنشاء رتبة',
                    role_delete:     'حذف رتبة',
                    role_update:     'تعديل رتبة',
                    member_ban:      'حظر عضو',
                    member_kick:     'طرد عضو',
                    member_role_update:'تعديل رتب عضو',
                    webhook_create:  'إنشاء ويب هوك',
                };
                const embed = new EmbedBuilder()
                    .setAuthor({ name: '🛡️ نظام الحماية — Anti-Nuke' })
                    .setTitle('⚠️ تم إيقاف هجوم محتمل')
                    .setDescription(`تم تجاوز حد العمليات خلال وقت قصير وتم التعامل تلقائياً.`)
                    .setColor(0xef4444)
                    .addFields(
                        { name: '👤 العضو',     value: `<@${actor}>`,        inline: true },
                        { name: '⚙️ العملية',   value: actionLabels[action] ?? action, inline: true },
                        { name: '🛠️ الإجراء',   value: chosen,              inline: true },
                    )
                    .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • سجل الأمان' })
                    .setTimestamp();
                await ch.send({ embeds: [embed] });
            }
        } catch { /* ignore */ }
    }
}

async function recordAndCheck(guild, action, actor) {
    const cfg = getSecurityConfig(db, guild.id);
    if (!cfg?.enabled) return false;

    const who = actor ?? 'unknown';
    const now = Date.now();
    const limiter = getLimiter(guild.id);
    const result = limiter.recordAndCheck(who, action, now);

    recordSecurityEvent(db, {
        guild_id: guild.id,
        actor_id: who,
        action_type: action,
        triggered: result.over,
        details: `count=${result.count} max=${result.limit.max}`,
    });

    if (result.over) {
        await enforceAction(guild, who, action, cfg.log_channel_id);
        if (typeof limiter.reset === 'function') limiter.reset(who);
        return true;
    }
    return false;
}

async function snapshotGuild(guild) {
    const roles = await guild.roles.fetch();
    const channels = await guild.channels.fetch();
    // discord.js v14: roles.fetch() / channels.fetch() return Collections
    return {
        guild_id: guild.id,
        name: guild.name,
        roles: [...(roles?.values?.() ?? roles?.cache?.values?.() ?? [])].map(r => ({
            id: r.id, name: r.name, color: r.color, hoist: r.hoist,
            permissions: r.permissions?.bitfield?.toString?.() ?? '0',
            position: r.position, mentionable: r.mentionable,
        })),
        channels: [...(channels?.values?.() ?? channels?.cache?.values?.() ?? [])].map(c => ({
            id: c.id, name: c.name, type: c.type, parentId: c.parentId,
            position: c.position, topic: c.topic,
        })),
        captured_at: new Date().toISOString(),
    };
}

// ── ROLES that should be locked down when lockdown is enabled ──
// We lock every role EXCEPT bot-managed roles (Administrator, etc.) and
// except @everyone (handled separately). The intent is to prevent regular
// members (Member, Verified, Boost, etc.) from sending messages.
function pickLockdownRoles(guild) {
    const roles = [...guild.roles.cache.values()];
    return roles.filter(r => {
        if (r.id === guild.id) return false; // @everyone handled separately
        if (r.managed) return false;          // bot-managed roles
        if (r.permissions?.has?.('Administrator')) return false;
        return true;
    });
}

// ── Apply lockdown: ROLE-BASED ──
//
// Old approach (per-channel @everyone deny edits) was fragile: any
// channel where the admin had pre-configured ViewChannel: false on
// @everyone was at risk of the bot's edits wiping that deny.
//
// New approach:
//   1. Find or create a "Lockdown" role
//   2. Set the role's permission overwrites on EVERY channel to deny
//      ViewChannel + SendMessages + Connect
//   3. Add that role to every non-administrator member
//
// Channels' own @everyone overwrites are NEVER touched, so admin-
// configured privacy is preserved exactly. The role is the lock.
// Restoration is the inverse: remove the role from members, delete
// the role.
async function applyGuildLockdown(guild, reason, byUserId) {
    // 1. Find or create the Lockdown role.
    let lockdownRole = guild.roles.cache.find(
        r => r.name === 'Lockdown' && !r.managed
    );

    if (!lockdownRole) {
        lockdownRole = await guild.roles.create({
            name: 'Lockdown',
            colors: { primaryColor: 0x808080 }, // discord.js v14 uses 'colors'
            hoist: false,
            mentionable: false,
            permissions: 0n,
            reason: `Lockdown: ${reason ?? 'no reason'}`,
        }).catch(err => {
            console.error('[lockdown] role create failed:', err.message);
            return null;
        });
        if (!lockdownRole) {
            throw new Error('فشل إنشاء رتبة Lockdown. تأكد أن البوت لديه صلاحية Manage Roles.');
        }
        // Force the role into the guild's roles cache. Without this
        // step, member.roles.add() may throw "Unknown Role" because
        // the just-created role hasn't been seen by the gateway yet.
        if (!guild.roles.cache.has(lockdownRole.id)) {
            guild.roles.cache.set(lockdownRole.id, lockdownRole);
        }
    }

    // 2. Lock every channel by setting the role's overwrite to deny
    //    ViewChannel + SendMessages + Connect. Use the FULL bitfield
    //    so we never clobber anything else.
    const channels = await guild.channels.fetch();
    const channelList = [...(channels?.values?.() ?? [])];
    let channelsLocked = 0;
    let channelsSkipped = 0;

    for (const ch of channelList) {
        // Lockable types: text (0), voice (2), stage (13), announcement
        // (5), forum (15), news-thread (10, 11, 12).
        const lockable = [0, 2, 5, 10, 11, 12, 13, 15].includes(ch.type);
        if (!lockable) {
            channelsSkipped++;
            continue;
        }
        try {
            await ch.permissionOverwrites.edit(lockdownRole.id, {
                ViewChannel: false,
                SendMessages: false,
                Connect: false,
                // The role is per-channel so its type on every
                // overwrite is 0 (role).
            }, { reason: `Lockdown: ${reason ?? 'no reason'}` });
            channelsLocked++;
        } catch (err) {
            console.error(`[lockdown] lock ${ch.id}:`, err.message);
        }
    }

    // 3. Add the role to every member that isn't an Administrator.
    //    Skip the bot itself so it doesn't lock itself out.
    //    Process in parallel batches of 5 to avoid hammering the
    //    gateway, which causes MemberCacheMiss errors on large guilds.
    let membersLocked = 0;
    let membersSkipped = 0;
    let membersFailed = 0;

    const members = await guild.members.fetch().catch(() => null);
    if (members) {
        const targets = [];
        for (const member of members.values()) {
            if (member.user?.bot) {
                membersSkipped++;
                continue;
            }
            if (member.permissions?.has?.('Administrator')) {
                membersSkipped++;
                continue;
            }
            if (member.id === guild.ownerId) {
                membersSkipped++;
                continue;
            }
            if (member.roles.cache.has(lockdownRole.id)) {
                membersSkipped++;
                continue;
            }
            targets.push(member);
        }

        const BATCH_SIZE = 5;
        for (let i = 0; i < targets.length; i += BATCH_SIZE) {
            const batch = targets.slice(i, i + BATCH_SIZE);
            const results = await Promise.allSettled(
                batch.map(m =>
                    m.roles.add(
                        lockdownRole,
                        `Lockdown: ${reason ?? 'no reason'}`
                    ).then(() => ({ ok: true, id: m.id }))
                     .catch(err => ({ ok: false, id: m.id, msg: err.message }))
                )
            );
            for (const r of results) {
                if (r.value?.ok) {
                    membersLocked++;
                } else {
                    membersFailed++;
                    console.error(`[lockdown] role add ${r.value?.id}:`, r.value?.msg);
                }
            }
        }
    }

    // 4. Persist the role id so disable can find and delete it.
    db.prepare(`
        INSERT INTO lockdown_meta (guild_id, role_id, created_at)
        VALUES (?, ?, datetime('now'))
        ON CONFLICT(guild_id) DO UPDATE SET
            role_id = excluded.role_id,
            created_at = excluded.created_at
    `).run(String(guild.id), String(lockdownRole.id));

    return {
        channelsLocked,
        channelsSkipped,
        membersLocked,
        membersSkipped,
        membersFailed,
        roleId: lockdownRole.id,
    };
}

// ── Restore from the Lockdown role ──
//
// Inverse of applyGuildLockdown:
//   1. Find the role id from lockdown_meta
//   2. Remove it from every member that has it
//   3. Delete the role itself
// Channel-level overwrites the role had were scoped to the role, so
// deleting the role removes all of them in one step. We never touch
// any channel's @everyone overwrite.
async function restoreGuildLockdown(guild) {
    const meta = db.prepare(
        'SELECT role_id FROM lockdown_meta WHERE guild_id = ?'
    ).get(String(guild.id));

    if (!meta?.role_id) {
        // No role recorded — try to find a stale "Lockdown" role
        // that might be hanging around from an older enable path.
        const stale = guild.roles.cache.find(
            r => r.name === 'Lockdown' && !r.managed
        );
        if (!stale) {
            throw new Error('لا توجد بيانات lockdown. تم تعطيل الحالة بدون استعادة.');
        }
        // Clean it up so state stays consistent.
        await stale.delete('Lockdown: stale cleanup').catch(() => {});
        return { roleRemoved: 0, roleDeleted: true, failed: [] };
    }

    const roleId = meta.role_id;
    const role = await guild.roles.fetch(roleId).catch(() => null);

    let roleRemoved = 0;
    let membersFailed = 0;

    if (role) {
        // 1. Pull the role off every member that has it.
        //    Batched and parallel like applyGuildLockdown.
        const members = await guild.members.fetch().catch(() => null);
        if (members) {
            const targets = [];
            for (const member of members.values()) {
                if (!member.roles.cache.has(roleId)) continue;
                targets.push(member);
            }

            const BATCH_SIZE = 5;
            for (let i = 0; i < targets.length; i += BATCH_SIZE) {
                const batch = targets.slice(i, i + BATCH_SIZE);
                const results = await Promise.allSettled(
                    batch.map(m =>
                        m.roles.remove(role, 'Lockdown: restore')
                            .then(() => ({ ok: true, id: m.id }))
                            .catch(err => ({ ok: false, id: m.id, msg: err.message }))
                    )
                );
                for (const r of results) {
                    if (r.value?.ok) {
                        roleRemoved++;
                    } else {
                        membersFailed++;
                        console.error(`[restore] role remove ${r.value?.id}:`, r.value?.msg);
                    }
                }
            }
        }

        // 2. Delete the role itself. Discord cascades the per-channel
        //    overwrites automatically when a role is deleted.
        await role.delete('Lockdown: restore').catch(err => {
            console.error('[restore] role delete:', err.message);
        });
    }

    // 3. Clear meta row.
    db.prepare('DELETE FROM lockdown_meta WHERE guild_id = ?')
        .run(String(guild.id));

    return {
        roleRemoved,
        roleDeleted: !!role,
        membersFailed,
        failed: [],
    };
}

// ── Force-disable lockdown: clean up both legacy @everyone edits AND
//    the Lockdown role, whichever may be present.
//
// Used as a fallback when there's no role_id in lockdown_meta (older
// enable path, or a bot crash mid-enable). Tries to find and delete
// a stale Lockdown role too.
async function forceDisableLockdown(guild) {
    const channels = await guild.channels.fetch().catch(() => null);
    const channelList = [...(channels?.values?.() ?? [])];
    let removed = 0;
    let modified = 0;
    let skipped = 0;
    let excludedUntouched = 0;
    let excludedRestored = 0;
    const failed = [];

    const excludedIds = new Set(
        listLockdownExcluded(db, guild.id).map(r => r.channel_id)
    );

    // Try to clean up a stale Lockdown role.
    let roleDeleted = false;
    let roleRemoved = 0;
    const meta = db.prepare(
        'SELECT role_id FROM lockdown_meta WHERE guild_id = ?'
    ).get(String(guild.id));
    let lockdownRole = null;
    if (meta?.role_id) {
        lockdownRole = await guild.roles.fetch(meta.role_id).catch(() => null);
    }
    if (!lockdownRole) {
        lockdownRole = guild.roles.cache.find(
            r => r.name === 'Lockdown' && !r.managed
        );
    }
    if (lockdownRole) {
        try {
            const members = await guild.members.fetch().catch(() => null);
            if (members) {
                for (const member of members.values()) {
                    if (!member.roles.cache.has(lockdownRole.id)) continue;
                    try {
                        await member.roles.remove(lockdownRole, 'Lockdown: force disable');
                        roleRemoved++;
                    } catch (err) {
                        failed.push(`role-remove ${member.id}: ${err.message ?? err}`);
                    }
                }
            }
            await lockdownRole.delete('Lockdown: force disable').catch(() => {});
            roleDeleted = true;
            db.prepare('DELETE FROM lockdown_meta WHERE guild_id = ?')
                .run(String(guild.id));
        } catch (err) {
            failed.push(`role-delete: ${err.message ?? err}`);
        }
    }

    for (const ch of channelList) {
        try {
            const existing = [...(ch.permissionOverwrites?.values?.() ?? [])];
            const everyone = existing.find(o => o.id === guild.id);

            // ── Excluded channel (was private before enable) ──
            if (excludedIds.has(ch.id)) {
                if (!everyone || !everyone.deny?.has?.(VIEW_CHANNEL)) {
                    // Safety net: if an admin/sync wiped the @everyone
                    // overwrite, restore a minimal ViewChannel deny so
                    // the channel stays private.
                    try {
                        await ch.permissionOverwrites.edit(guild.id, {
                            ViewChannel: false,
                        }, { reason: 'Lockdown: restore private channel baseline' });
                        excludedRestored++;
                    } catch (err) {
                        failed.push(`restore-baseline ${ch.id}: ${err.message ?? err}`);
                    }
                } else {
                    excludedUntouched++;
                }
                continue;
            }

            // ── Non-excluded channel ──
            if (!everyone) {
                skipped++;
                continue;
            }
            const denyBits = toBits(everyone.deny);
            const { newDeny } = stripLockdownBits(denyBits);
            if (newDeny === denyBits) {
                skipped++;
                continue;
            }

            // discord.js `permissionOverwrites.edit` takes a flat
            // { flag: true|false|null } map (not {allow,deny}). `null`
            // removes the bit from both allow and deny, so this strips
            // exactly the lockdown bits while preserving ViewChannel and
            // every other deny the channel already had.
            await ch.permissionOverwrites.edit(guild.id, {
                SendMessages: null,
                Connect: null,
            }, { reason: 'Lockdown: force disable (preserve overwrite)' });
            modified++;
        } catch (err) {
            failed.push(`${ch.id}: ${err.message ?? err}`);
            console.error(`[force-disable] failed ${ch.id}:`, err.message ?? err);
        }
    }

    return {
        removed, modified, skipped,
        excludedUntouched, excludedRestored,
        roleDeleted, roleRemoved,
        failed,
    };
}

export async function setup(client) {
    if (!client.menuRegistry) client.menuRegistry = createMenuRegistry();
    const reg = client.menuRegistry;

    // ═══════════════════════════════════════════════════════════
    //  🛡️ security-config (set|view) — modal-based editor
    // ═══════════════════════════════════════════════════════════
    reg.register({
        scope: 'mod', section: 'moderation',
        id: 'security-config',
        label: '🛡️ إعدادات نظام الحماية',
        emoji: '🛡️',
        description: 'تفعيل/تعطيل، حد المعدل، نافذة الوقت، الإجراء التلقائي، قناة السجل',
        usage: '/tokyo-admin → "إعدادات الحماية" → تعديل',
        button: { customId: 'security:config:open', label: '🛡️ تعديل', style: 'Primary' },
        handler: async (ctx) => {
            const interaction = ctx.interaction;
            if (!interaction) return { ok: false, error: 'no interaction' };
            try { await interaction.deferReply({ ephemeral: true }); } catch {}
            const cfg = getSecurityConfig(db, interaction.guild.id);
            await interaction.editReply({
                embeds: [renderSecurityConfigEmbed(cfg)],
                components: [securityConfigEditRow],
            });
            return { ok: true };
        },
    });

    const securityConfigEditRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('security:config:edit')
            .setLabel('✏️ تعديل إعدادات الحماية')
            .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
            .setCustomId('security:backups:list')
            .setLabel('📦 النسخ الاحتياطية')
            .setStyle(ButtonStyle.Secondary),
    );

    function renderSecurityConfigEmbed(cfg) {
        return new EmbedBuilder()
            .setTitle('🛡️ إعدادات الحماية')
            .setColor(0x8b5cf6)
            .addFields(
                { name: 'الحالة', value: cfg?.enabled ? '✅ مفعّل' : '⛔ معطّل', inline: true },
                { name: 'الحد', value: `${cfg?.rate_limit ?? 5} عملية`, inline: true },
                { name: 'النافذة', value: `${((cfg?.time_window ?? 10000)/1000)}s`, inline: true },
                { name: 'الإجراء', value: cfg?.action ?? 'strip_roles', inline: true },
                { name: 'روم اللوج', value: cfg?.log_channel_id ? `<#${cfg.log_channel_id}>` : '—', inline: true },
                { name: 'Lockdown', value: cfg?.lockdown ? `🛑 مفعّل (${cfg.lockdown_reason ?? ''})` : '✅ معطّل', inline: true },
            )
            .setTimestamp();
    }

    // ═══════════════════════════════════════════════════════════
    //  📦 backup create | list | restore | delete
    // ═══════════════════════════════════════════════════════════
    reg.register({
        scope: 'mod', section: 'staff',
        id: 'backup-create',
        label: '📦 إنشاء نسخة احتياطية',
        emoji: '📦',
        description: 'يلتقط snapshot من الرتب والقنوات ويخزنها في DB (للمالك)',
        usage: '/tokyo-admin → "إنشاء نسخة احتياطية"',
        button: { customId: 'security:backups:create', label: '📦 نسخة جديدة', style: 'Primary' },
        handler: async (ctx) => {
            const interaction = ctx.interaction;
            if (!interaction) return { ok: false, error: 'no interaction' };
            try { await interaction.deferReply({ ephemeral: true }); } catch {}
            try {
                const snapshot = await snapshotGuild(interaction.guild);
                const id = saveBackup(db, {
                    guild_id: interaction.guild.id,
                    name: `backup-${Date.now()}`,
                    data: snapshot,
                    created_by: interaction.user.id,
                });
                await interaction.editReply(
                    `✅ تم إنشاء النسخة \`backup-${id}\` (ID: ${id}) — ${snapshot.roles.length} رتبة و ${snapshot.channels.length} قناة.`
                );
            } catch (err) {
                await interaction.editReply(`❌ فشل: ${err.message}`);
            }
            return { ok: true };
        },
    });

    reg.register({
        scope: 'mod', section: 'staff',
        id: 'backup-list',
        label: '📦 عرض النسخ الاحتياطية',
        emoji: '📦',
        description: 'يعرض قائمة بكل الـ backups المتاحة للسيرفر',
        usage: '/tokyo-admin → "عرض النسخ الاحتياطية"',
        button: { customId: 'security:backups:list', label: '📦 قائمة النسخ', style: 'Secondary' },
        handler: async (ctx) => {
            const interaction = ctx.interaction;
            if (!interaction) return { ok: false, error: 'no interaction' };
            try { await interaction.deferReply({ ephemeral: true }); } catch {}
            const list = listBackups(db, interaction.guild.id);
            if (!list.length) {
                await interaction.editReply({ content: '⚠️ لا توجد نسخ.' });
                return { ok: true };
            }
            const lines = list.map(b =>
                `**#${b.id}** \`${b.name}\` — ${b.created_at} (${(b.data.length / 1024).toFixed(1)} KB)`
            );
            const embed = new EmbedBuilder()
                .setTitle(`📦 النسخ الاحتياطية (${list.length})`)
                .setColor(0x8b5cf6)
                .setDescription(lines.join('\n'))
                .setTimestamp();
            await interaction.editReply({ embeds: [embed] });
            return { ok: true };
        },
    });

    // ═══════════════════════════════════════════════════════════
    //  🔒 lockdown enable/disable
    // ═══════════════════════════════════════════════════════════
    reg.register({
        scope: 'mod', section: 'staff',
        id: 'lockdown-enable',
        label: '🔒 تفعيل قفل السيرفر',
        emoji: '🔒',
        description: 'يُغلق الكتابة ويمنع غير الأدمن من الوصول للقنوات',
        usage: '/tokyo-admin → "تفعيل قفل السيرفر" → ادخل السبب',
        button: { customId: 'security:lockdown:enable', label: '🔒 تفعيل', style: 'Danger' },
        handler: async (ctx) => {
            const interaction = ctx.interaction;
            if (!interaction) return { ok: false, error: 'no interaction' };
            const modal = new ModalBuilder()
                .setCustomId('security:lockdown:enable:modal')
                .setTitle('🔒 تفعيل قفل السيرفر');
            const reasonField = new TextInputBuilder()
                .setCustomId('reason')
                .setLabel('السبب (اختياري)')
                .setStyle(TextInputStyle.Short)
                .setRequired(false);
            modal.addComponents(new ActionRowBuilder().addComponents(reasonField));
            try { await interaction.showModal(modal); } catch {}
            return { ok: true };
        },
    });

    reg.register({
        scope: 'mod', section: 'staff',
        id: 'lockdown-disable',
        label: '🔓 إنهاء قفل السيرفر',
        emoji: '🔓',
        description: 'يرفع الإغلاق عن السيرفر ويستعيد الحالة السابقة',
        usage: '/tokyo-admin → "إنهاء قفل السيرفر"',
        button: { customId: 'security:lockdown:disable', label: '🔓 إنهاء', style: 'Success' },
        handler: async (ctx) => {
            const interaction = ctx.interaction;
            if (!interaction) return { ok: false, error: 'no interaction' };
            try { await interaction.deferReply({ ephemeral: true }); } catch {}
            let result = { roleRemoved: 0, roleDeleted: false, membersFailed: 0, failed: [] };
            try {
                result = await restoreGuildLockdown(interaction.guild);
                clearLockdown(db, interaction.guild.id);
                clearLockdownSnapshots(db, interaction.guild.id);
                clearLockdownOverwrites(db, interaction.guild.id);
            } catch (err) {
                await interaction.editReply(`❌ فشل الاستعادة: ${err?.message ?? err}`);
                return { ok: false, error: err.message };
            }
            const fields = [
                { name: 'أعضاء تم فك القفل',     value: `${result.roleRemoved}`, inline: true },
                { name: 'رتبة Lockdown محذوفة', value: result.roleDeleted ? '✅' : '❌', inline: true },
            ];
            if (result.membersFailed > 0) fields.push({ name: 'أعضاء فشلوا', value: `${result.membersFailed}`, inline: true });
            if (result.failed.length > 0) fields.push({ name: 'أخطاء', value: `${result.failed.length}`, inline: true });
            await interaction.editReply({
                embeds: [
                    new EmbedBuilder()
                        .setTitle('✅ تم إنهاء الإغلاق')
                        .setColor(0x22c55e)
                        .addFields(fields)
                        .setTimestamp(),
                ],
            });
            return { ok: true };
        },
    });

    // ═══════════════════════════════════════════════════════════
    //  Modal + button routers — only the security-related patterns
    // ═══════════════════════════════════════════════════════════
    client.on('interactionCreate', async (interaction) => {
        if (interaction.isButton?.() && interaction.customId === 'security:config:edit') {
            const cfg = getSecurityConfig(db, interaction.guild.id);
            const modal = new ModalBuilder()
                .setCustomId('security:config:modal')
                .setTitle('🛡️ تعديل إعدادات الحماية');
            const enabled = new TextInputBuilder()
                .setCustomId('enabled')
                .setLabel('1=مفعّل، 0=معطّل')
                .setStyle(TextInputStyle.Short)
                .setValue(`${cfg?.enabled ? 1 : 0}`)
                .setRequired(true);
            const rate = new TextInputBuilder()
                .setCustomId('rate_limit')
                .setLabel('حد المعدل (1-20)')
                .setStyle(TextInputStyle.Short)
                .setValue(`${cfg?.rate_limit ?? 5}`)
                .setRequired(true);
            const win = new TextInputBuilder()
                .setCustomId('time_window')
                .setLabel('نافذة الوقت بالثواني (1-300)')
                .setStyle(TextInputStyle.Short)
                .setValue(`${Math.round((cfg?.time_window ?? 10000) / 1000)}`)
                .setRequired(true);
            const action = new TextInputBuilder()
                .setCustomId('action')
                .setLabel('الإجراء: strip_roles / kick / ban')
                .setStyle(TextInputStyle.Short)
                .setValue(`${cfg?.action ?? 'strip_roles'}`)
                .setRequired(true);
            const logch = new TextInputBuilder()
                .setCustomId('log_channel')
                .setLabel('ID قناة السجل (اختياري)')
                .setStyle(TextInputStyle.Short)
                .setValue(`${cfg?.log_channel_id ?? ''}`)
                .setRequired(false);
            modal.addComponents(
                new ActionRowBuilder().addComponents(enabled),
                new ActionRowBuilder().addComponents(rate),
                new ActionRowBuilder().addComponents(win),
                new ActionRowBuilder().addComponents(action),
                new ActionRowBuilder().addComponents(logch),
            );
            return interaction.showModal(modal);
        }
        if (interaction.isModalSubmit?.() && interaction.customId === 'security:config:modal') {
            try { await interaction.deferReply({ ephemeral: true }); } catch {}
            const enabled = interaction.fields.getTextInputValue('enabled') === '1';
            const rate    = Math.min(20, Math.max(1, parseInt(interaction.fields.getTextInputValue('rate_limit'), 10) || 5));
            const winSec  = Math.min(300, Math.max(1, parseInt(interaction.fields.getTextInputValue('time_window'), 10) || 10));
            const action  = interaction.fields.getTextInputValue('action').trim();
            const logch   = interaction.fields.getTextInputValue('log_channel').trim().replace(/[<>#]/g, '');
            setSecurityConfig(db, interaction.guild.id, {
                enabled,
                rate_limit: rate,
                time_window: winSec * 1000,
                action,
                log_channel_id: logch || null,
            });
            await interaction.editReply({ content: '✅ تم تحديث إعدادات الحماية.' });
            return;
        }

        if (interaction.isModalSubmit?.() && interaction.customId === 'security:lockdown:enable:modal') {
            try { await interaction.deferReply(); } catch {}
            const reason = interaction.fields.getTextInputValue('reason') ?? null;
            try {
                const result = await applyGuildLockdown(interaction.guild, reason, interaction.user.id);
                setLockdown(db, interaction.guild.id, reason, interaction.user.id);
                await interaction.editReply({
                    embeds: [
                        new EmbedBuilder()
                            .setTitle('🛑 تم تفعيل الإغلاق')
                            .setColor(0xf59e0b)
                            .setDescription('تم إضافة رتبة Lockdown لمنع غير الأدمن من الكتابة والوصول إلى القنوات.')
                            .addFields(
                                { name: 'السبب', value: reason ?? '—' },
                                { name: 'قنوات مقفلة', value: `${result.channelsLocked}`, inline: true },
                                { name: 'أعضاء تم قفلهم', value: `${result.membersLocked}`, inline: true },
                                { name: 'أعضاء تم تجاوزهم', value: `${result.membersSkipped}`, inline: true },
                                { name: 'رتبة Lockdown', value: `<@&${result.roleId}>`, inline: true },
                            )
                            .setTimestamp(),
                    ],
                });
            } catch (err) {
                await interaction.editReply(`❌ فشل: ${err.message}`);
            }
            return;
        }
    });

    // Original `componentInteraction` listeners continue to fire for
    // any non-`interactionCreate` event handling the cog provides.

    // ── Event listeners ──
    client.on('channelDelete', async (channel) => {
        if (!channel.guild) return;
        const actor = await getAuditActor(channel.guild, AuditLogEvent.ChannelDelete);
        await recordAndCheck(channel.guild, ActionType.CHANNEL_DELETE, actor);
    });
    client.on('channelCreate', async (channel) => {
        if (!channel.guild) return;
        const actor = await getAuditActor(channel.guild, AuditLogEvent.ChannelCreate);
        await recordAndCheck(channel.guild, ActionType.CHANNEL_CREATE, actor);
    });
    client.on('roleDelete', async (role) => {
        const actor = await getAuditActor(role.guild, AuditLogEvent.RoleDelete);
        await recordAndCheck(role.guild, ActionType.ROLE_DELETE, actor);
    });
    client.on('roleCreate', async (role) => {
        const actor = await getAuditActor(role.guild, AuditLogEvent.RoleCreate);
        await recordAndCheck(role.guild, ActionType.ROLE_CREATE, actor);
    });
    client.on('guildMemberRemove', async (member) => {
        if (!member.guild) return;
        const audit = await member.guild.fetchAuditLogs({ limit: 1 }).catch(() => null);
        const entry = audit?.entries?.first();
        if (entry?.action === AuditLogEvent.MemberKick) {
            await recordAndCheck(member.guild, ActionType.MEMBER_KICK, entry.executor?.id);
        } else if (entry?.action === AuditLogEvent.MemberBanAdd) {
            await recordAndCheck(member.guild, ActionType.MEMBER_BAN, entry.executor?.id);
        }
    });
    client.on('guildMemberAdd', async (member) => {
        const now = Date.now();
        const recent = trackJoin(member.guild.id, now);
        if (recent >= RAID_THRESHOLD) {
            setLockdown(db, member.guild.id, `Raid: ${recent} joins in ${RAID_WINDOW_MS/1000}s`, 'auto');
            const cfg = getSecurityConfig(db, member.guild.id);
            if (cfg?.log_channel_id) {
                const ch = await member.guild.channels.fetch(cfg.log_channel_id).catch(() => null);
                if (ch?.isTextBased?.()) {
                    await ch.send({
                        embeds: [
                            styledLog({
                                color: LOG_COLOR.danger,
                                title: '🚨 Raid Detected — Auto-Lockdown',
                                description: `${recent} members joined in the last ${RAID_WINDOW_MS/1000}s.`,
                            }),
                        ],
                    });
                }
            }
        }
    });
    client.on('webhookUpdate', async (channel) => {
        if (!channel.guild) return;
        const audit = await channel.guild.fetchAuditLogs({ limit: 1, type: AuditLogEvent.WebhookCreate }).catch(() => null);
        const actor = audit?.entries?.first()?.executor?.id;
        if (actor) await recordAndCheck(channel.guild, ActionType.WEBHOOK_CREATE, actor);
    });
}
