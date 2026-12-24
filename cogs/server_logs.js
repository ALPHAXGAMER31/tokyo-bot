// ═══════════════════════════════════════════════════════════════
//  📋  cogs/server_logs.js — سجلات منفصلة لكل تصنيف
//
//  القنوات (env):
//    MEMBER_ROLE_LOG_CHANNEL_ID    → منح/سحب الرتب من الأعضاء
//    CHANNEL_CREATE_LOG_CHANNEL_ID → إنشاء الرومات
//    CHANNEL_DELETE_LOG_CHANNEL_ID → حذف الرومات
//    CHANNEL_UPDATE_LOG_CHANNEL_ID → تعديل الرومات
//    VOICE_LOG_CHANNEL_ID          → السحب/الفصل الإداري في الرومات الصوتية
//    ROLE_LOG_CHANNEL_ID           → إنشاء/تعديل/حذف الرتب
//    SERVER_LOG_CHANNEL_ID         → تعديلات السيرفر
// ═══════════════════════════════════════════════════════════════

import { Events, AuditLogEvent, PermissionFlagsBits, ChannelType } from 'discord.js';
import { styledLog, LOG_COLOR } from '../lib/logstyle.js';

const CHANNEL_ENV = {
    memberRole:    'MEMBER_ROLE_LOG_CHANNEL_ID',
    channelCreate: 'CHANNEL_CREATE_LOG_CHANNEL_ID',
    channelDelete: 'CHANNEL_DELETE_LOG_CHANNEL_ID',
    channelUpdate: 'CHANNEL_UPDATE_LOG_CHANNEL_ID',
    voice:         'VOICE_LOG_CHANNEL_ID',
    role:          'ROLE_LOG_CHANNEL_ID',
    server:        'SERVER_LOG_CHANNEL_ID',
    punishment:    'PUNISHER_LOG_CHANNEL_ID',
};

const PERM_FLAGS = Object.entries(PermissionFlagsBits).filter(([, v]) => typeof v === 'bigint');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function channelTypeName(type) {
    switch (type) {
        case ChannelType.GuildText: return 'نصي';
        case ChannelType.GuildVoice: return 'صوتي';
        case ChannelType.GuildCategory: return 'تصنيف';
        case ChannelType.GuildAnnouncement: return 'إعلانات';
        case ChannelType.GuildStageVoice: return 'مسرح';
        case ChannelType.GuildForum: return 'منتدى';
        case ChannelType.GuildDirectory: return 'دليل';
        default: return `نوع ${type}`;
    }
}

function actorValue(id) {
    return id ? `<@${id}> · \`${id}\`` : 'غير معروف';
}

function permList(bitfield) {
    const bits = BigInt(bitfield ?? 0);
    return PERM_FLAGS.filter(([, bit]) => (bits & bit) === bit).map(([name]) => name);
}

// ── البحث عن منفذ العملية في سجل التدقيق ──
async function findAuditEntry(guild, type, targetId, { tries = 3, delayMs = 350, maxAgeMs = 15000, match = null } = {}) {
    for (let i = 0; i < tries; i++) {
        try {
            const fetched = await guild.fetchAuditLogs({ limit: 6, type });
            const now = Date.now();
            const entries = [...(fetched?.entries?.values?.() ?? [])];
            const isFresh = (e) => now - (Number(e?.createdTimestamp) || 0) <= maxAgeMs;
            const sameTarget = (e) => String(e?.targetId) === String(targetId);
            let hit = entries.find((e) => sameTarget(e) && isFresh(e) && (!match || match(e)));
            if (!hit && match && i === tries - 1) hit = entries.find((e) => sameTarget(e) && isFresh(e));
            if (hit) return hit;
        } catch {
            return null;
        }
        if (i < tries - 1) await sleep(delayMs);
    }
    return null;
}

async function sendLog(guild, envKey, { color = LOG_COLOR.info, title, description, fields = [], thumbnail } = {}) {
    const channelId = String(process.env[envKey] || '').trim();
    if (!channelId) return;
    const channel = guild.channels?.cache?.get(channelId)
        ?? await guild.channels?.fetch?.(channelId).catch(() => null);
    if (!channel?.isTextBased?.()) return;
    const client = guild.client;
    const embed = styledLog({
        color,
        title,
        description,
        fields,
        thumbnail,
        author: {
            name: client?.user?.username ?? 'Tokyo',
            iconURL: client?.user?.displayAvatarURL?.() ?? undefined,
        },
    });
    await channel.send({ embeds: [embed] }).catch(() => {});
}

function reasonField(entry) {
    return entry?.reason ? [{ name: 'السبب المسجل', value: String(entry.reason).slice(0, 1000) }] : [];
}

// ═══════════════════════════════════════════════════════════════
//  🎭  منح/سحب الرتب من الأعضاء
// ═══════════════════════════════════════════════════════════════

function registerMemberRoles(client) {
    client.on(Events.GuildMemberUpdate, async (before, after) => {
        try {
            const guild = after?.guild;
            if (!guild) return;
            const beforeIds = new Set(before.roles?.cache?.keys?.() ?? []);
            const afterIds = new Set(after.roles?.cache?.keys?.() ?? []);
            const added = [...afterIds].filter((id) => !beforeIds.has(id));
            const removed = [...beforeIds].filter((id) => !afterIds.has(id));
            if (!added.length && !removed.length) return;

            const entry = await findAuditEntry(guild, AuditLogEvent.MemberRoleUpdate, after.id);
            const roleLabel = (id) => {
                const role = guild.roles?.cache?.get?.(id);
                return `<@&${id}>${role ? ` · ${role.name}` : ''}`;
            };

            const fields = [
                { name: 'المنفذ', value: actorValue(entry?.executor?.id) },
                { name: 'العضو', value: `<@${after.id}> · \`${after.id}\`` },
            ];
            if (removed.length) fields.push({ name: 'الرتب المسحوبة', value: removed.map(roleLabel).join('\n').slice(0, 1024) });
            if (added.length) fields.push({ name: 'الرتب الممنوحة', value: added.map(roleLabel).join('\n').slice(0, 1024) });
            fields.push(...reasonField(entry));

            const title = removed.length && added.length
                ? 'تعديل رتبة عضو'
                : (removed.length ? 'سحب رتبة من عضو' : 'منح رتبة لعضو');
            const color = removed.length && added.length
                ? LOG_COLOR.warn
                : (removed.length ? LOG_COLOR.danger : LOG_COLOR.success);

            await sendLog(guild, CHANNEL_ENV.memberRole, {
                color,
                title,
                fields,
                thumbnail: entry?.executor?.displayAvatarURL?.() ?? after.user?.displayAvatarURL?.(),
            });
        } catch { /* تجاهل */ }
    });
}

// ═══════════════════════════════════════════════════════════════
//  📁  إنشاء / حذف / تعديل الرومات
// ═══════════════════════════════════════════════════════════════

function channelFields(channel, entry) {
    return [
        { name: 'المنفذ', value: actorValue(entry?.executor?.id) },
        { name: 'الروم', value: `#${channel.name} · \`${channel.id}\`` },
        { name: 'الاسم', value: String(channel.name ?? '—') },
        { name: 'النوع', value: channelTypeName(channel.type) },
        { name: 'التصنيف', value: channel.parent?.name ? `${channel.parent.name} · \`${channel.parent.id}\`` : 'بدون' },
        ...reasonField(entry),
    ];
}

function registerChannels(client) {
    client.on(Events.ChannelCreate, async (channel) => {
        try {
            const guild = channel?.guild;
            if (!guild || channel.isThread?.()) return;
            const entry = await findAuditEntry(guild, AuditLogEvent.ChannelCreate, channel.id);
            await sendLog(guild, CHANNEL_ENV.channelCreate, {
                color: LOG_COLOR.success,
                title: 'إنشاء روم',
                fields: channelFields(channel, entry),
                thumbnail: entry?.executor?.displayAvatarURL?.(),
            });
        } catch { /* تجاهل */ }
    });

    client.on(Events.ChannelDelete, async (channel) => {
        try {
            const guild = channel?.guild;
            if (!guild || channel.isThread?.()) return;
            const entry = await findAuditEntry(guild, AuditLogEvent.ChannelDelete, channel.id);
            await sendLog(guild, CHANNEL_ENV.channelDelete, {
                color: LOG_COLOR.danger,
                title: 'حذف روم',
                fields: channelFields(channel, entry),
                thumbnail: entry?.executor?.displayAvatarURL?.(),
            });
        } catch { /* تجاهل */ }
    });

    client.on(Events.ChannelUpdate, async (oldCh, newCh) => {
        try {
            const guild = newCh?.guild;
            if (!guild || newCh.isThread?.() || oldCh?.isThread?.()) return;

            const changes = [];
            if (oldCh.name !== newCh.name) changes.push(['الاسم', oldCh.name, newCh.name]);
            if ((oldCh.topic ?? null) !== (newCh.topic ?? null)) changes.push(['الموضوع', oldCh.topic || '—', newCh.topic || '—']);
            if (oldCh.nsfw !== newCh.nsfw) changes.push(['NSFW', oldCh.nsfw ? 'مفعّل' : 'مقفول', newCh.nsfw ? 'مفعّل' : 'مقفول']);
            if ((oldCh.rateLimitPerUser ?? 0) !== (newCh.rateLimitPerUser ?? 0)) {
                changes.push(['الإنضمام البطيء', `${oldCh.rateLimitPerUser ?? 0} ث`, `${newCh.rateLimitPerUser ?? 0} ث`]);
            }
            if ((oldCh.bitrate ?? null) !== (newCh.bitrate ?? null)) changes.push(['جودة الصوت', `${oldCh.bitrate ?? 0}`, `${newCh.bitrate ?? 0}`]);
            if ((oldCh.userLimit ?? null) !== (newCh.userLimit ?? null)) changes.push(['حد الأعضاء', `${oldCh.userLimit ?? 0}`, `${newCh.userLimit ?? 0}`]);
            if ((oldCh.parentId ?? null) !== (newCh.parentId ?? null)) {
                changes.push(['التصنيف', oldCh.parent?.name ?? 'بدون', newCh.parent?.name ?? 'بدون']);
            }
            if (oldCh.type !== newCh.type) changes.push(['النوع', channelTypeName(oldCh.type), channelTypeName(newCh.type)]);

            const overwritesChanged = (() => {
                const a = oldCh.permissionOverwrites?.cache;
                const b = newCh.permissionOverwrites?.cache;
                if (!a || !b) return false;
                if (a.size !== b.size) return true;
                for (const [id, ov] of a) {
                    const other = b.get(id);
                    if (!other) return true;
                    if (String(ov.allow) !== String(other.allow) || String(ov.deny) !== String(other.deny)) return true;
                }
                return false;
            })();

            if (!changes.length && !overwritesChanged) return;

            const entry = await findAuditEntry(guild, AuditLogEvent.ChannelUpdate, newCh.id);
            const fields = [
                { name: 'المنفذ', value: actorValue(entry?.executor?.id) },
                { name: 'الروم', value: `<#${newCh.id}> · \`${newCh.id}\`` },
                { name: 'الاسم', value: String(newCh.name ?? '—') },
            ];
            for (const [label, from, to] of changes) {
                fields.push({ name: label, value: `قبل: ${String(from).slice(0, 300)}\nبعد: ${String(to).slice(0, 300)}` });
            }
            if (overwritesChanged) fields.push({ name: 'الصلاحيات', value: 'تم تعديل صلاحيات الروم' });
            fields.push(...reasonField(entry));

            await sendLog(guild, CHANNEL_ENV.channelUpdate, {
                color: LOG_COLOR.warn,
                title: 'تعديل روم',
                fields,
                thumbnail: entry?.executor?.displayAvatarURL?.(),
            });
        } catch { /* تجاهل */ }
    });
}

// ═══════════════════════════════════════════════════════════════
//  🏷️  إنشاء / تعديل / حذف الرتب
// ═══════════════════════════════════════════════════════════════

function colorHex(n) {
    return `#${Number(n ?? 0).toString(16).padStart(6, '0')}`;
}

function registerRoles(client) {
    client.on(Events.GuildRoleCreate, async (role) => {
        try {
            const guild = role?.guild;
            if (!guild) return;
            const entry = await findAuditEntry(guild, AuditLogEvent.RoleCreate, role.id);
            await sendLog(guild, CHANNEL_ENV.role, {
                color: LOG_COLOR.success,
                title: 'إنشاء رتبة',
                fields: [
                    { name: 'المنفذ', value: actorValue(entry?.executor?.id) },
                    { name: 'الرتبة', value: `<@&${role.id}> · \`${role.id}\`` },
                    { name: 'الاسم', value: String(role.name ?? '—') },
                    ...reasonField(entry),
                ],
                thumbnail: entry?.executor?.displayAvatarURL?.(),
            });
        } catch { /* تجاهل */ }
    });

    client.on(Events.GuildRoleDelete, async (role) => {
        try {
            const guild = role?.guild;
            if (!guild) return;
            const entry = await findAuditEntry(guild, AuditLogEvent.RoleDelete, role.id);
            await sendLog(guild, CHANNEL_ENV.role, {
                color: LOG_COLOR.danger,
                title: 'حذف رتبة',
                fields: [
                    { name: 'المنفذ', value: actorValue(entry?.executor?.id) },
                    { name: 'الرتبة', value: `@${role.name} · \`${role.id}\`` },
                    { name: 'الاسم', value: String(role.name ?? '—') },
                    ...reasonField(entry),
                ],
                thumbnail: entry?.executor?.displayAvatarURL?.(),
            });
        } catch { /* تجاهل */ }
    });

    client.on(Events.GuildRoleUpdate, async (oldRole, newRole) => {
        try {
            const guild = newRole?.guild;
            if (!guild) return;

            const changes = [];
            if (oldRole.name !== newRole.name) changes.push({ label: 'الاسم', from: oldRole.name, to: newRole.name });
            if (oldRole.color !== newRole.color) changes.push({ label: 'اللون', from: colorHex(oldRole.color), to: colorHex(newRole.color) });
            if (oldRole.hoist !== newRole.hoist) {
                changes.push({ label: 'ظاهر بشكل منفصل', from: oldRole.hoist ? 'نعم' : 'لا', to: newRole.hoist ? 'نعم' : 'لا' });
            }
            if (oldRole.mentionable !== newRole.mentionable) {
                changes.push({ label: 'قابل للمنشن', from: oldRole.mentionable ? 'نعم' : 'لا', to: newRole.mentionable ? 'نعم' : 'لا' });
            }

            const oldBits = BigInt(oldRole.permissions?.bitfield ?? 0);
            const newBits = BigInt(newRole.permissions?.bitfield ?? 0);
            let permText = '';
            if (oldBits !== newBits) {
                const before = new Set(permList(oldBits));
                const after = new Set(permList(newBits));
                const added = [...after].filter((n) => !before.has(n));
                const removed = [...before].filter((n) => !after.has(n));
                permText = [
                    ...added.map((n) => `🟢 ${n}`),
                    ...removed.map((n) => `🔴 ${n}`),
                ].join('\n');
            }

            if (!changes.length && !permText) return;

            const entry = await findAuditEntry(guild, AuditLogEvent.RoleUpdate, newRole.id);
            const fields = [
                { name: 'المنفذ', value: actorValue(entry?.executor?.id) },
                { name: 'الرتبة', value: `<@&${newRole.id}> · \`${newRole.id}\`` },
                { name: 'الاسم', value: String(newRole.name ?? '—') },
            ];
            for (const c of changes) {
                fields.push({ name: c.label, value: `قبل: ${String(c.from).slice(0, 300)}\nبعد: ${String(c.to).slice(0, 300)}` });
            }
            if (permText) fields.push({ name: 'الصلاحيات', value: permText.slice(0, 1024) });
            fields.push(...reasonField(entry));

            await sendLog(guild, CHANNEL_ENV.role, {
                color: LOG_COLOR.warn,
                title: 'تعديل رتبة',
                fields,
                thumbnail: entry?.executor?.displayAvatarURL?.(),
            });
        } catch { /* تجاهل */ }
    });
}

// ═══════════════════════════════════════════════════════════════
//  🎙️  السحب والفصل الإداري في الرومات الصوتية
// ═══════════════════════════════════════════════════════════════

function registerVoice(client) {
    client.on(Events.VoiceStateUpdate, async (oldState, newState) => {
        try {
            const guild = newState?.guild || oldState?.guild;
            if (!guild) return;
            const member = newState.member || oldState.member;
            if (!member || member.user?.bot) return;

            const oldCh = oldState.channelId;
            const newCh = newState.channelId;
            if (!oldCh || oldCh === newCh) return;

            if (newCh) {
                const entry = await findAuditEntry(guild, AuditLogEvent.MemberMove, member.id, { tries: 2, delayMs: 300, maxAgeMs: 10000 });
                if (!entry) return;
                await sendLog(guild, CHANNEL_ENV.voice, {
                    color: LOG_COLOR.violet,
                    title: 'سحب بين الرومات الصوتية',
                    fields: [
                        { name: 'المنفذ', value: actorValue(entry?.executor?.id) },
                        { name: 'العضو', value: `<@${member.id}> · \`${member.id}\`` },
                        { name: 'من الروم', value: `<#${oldCh}> · \`${oldCh}\`` },
                        { name: 'إلى الروم', value: `<#${newCh}> · \`${newCh}\`` },
                        ...reasonField(entry),
                    ],
                    thumbnail: entry?.executor?.displayAvatarURL?.(),
                });
            } else {
                const entry = await findAuditEntry(guild, AuditLogEvent.MemberDisconnect, member.id, { tries: 2, delayMs: 300, maxAgeMs: 10000 });
                if (!entry) return;
                await sendLog(guild, CHANNEL_ENV.voice, {
                    color: LOG_COLOR.warn,
                    title: 'فصل إداري من الروم الصوتي',
                    fields: [
                        { name: 'المنفذ', value: actorValue(entry?.executor?.id) },
                        { name: 'العضو', value: `<@${member.id}> · \`${member.id}\`` },
                        { name: 'الروم', value: `<#${oldCh}> · \`${oldCh}\`` },
                        ...reasonField(entry),
                    ],
                    thumbnail: entry?.executor?.displayAvatarURL?.(),
                });
            }
        } catch { /* تجاهل */ }
    });
}

// ═══════════════════════════════════════════════════════════════
//  ⛔  العقوبات (تقييد وقتي / كتم صوتي إداري)
// ═══════════════════════════════════════════════════════════════

function registerPunishments(client) {
    // تقييد عضو مؤقتاً (Timeout)
    client.on(Events.GuildMemberUpdate, async (before, after) => {
        try {
            const guild = after?.guild;
            if (!guild) return;
            const beforeUntil = Number(before.communicationDisabledUntilTimestamp ?? 0);
            const afterUntil = Number(after.communicationDisabledUntilTimestamp ?? 0);
            if (beforeUntil === afterUntil) return;
            const now = Date.now();
            let statusText = '';
            if (afterUntil > now) {
                statusText = `مفعّل حتى <t:${Math.floor(afterUntil / 1000)}:F>`;
            } else if (beforeUntil > now) {
                statusText = 'تم إلغاء التقييد';
            } else {
                return;
            }
            const entry = await findAuditEntry(guild, AuditLogEvent.MemberUpdate, after.id, {
                match: (e) => (e?.changes ?? []).some((c) => c.key === 'communication_disabled_until'),
            });
            await sendLog(guild, CHANNEL_ENV.punishment, {
                color: LOG_COLOR.warn,
                title: 'تعديل قيود عضو',
                fields: [
                    { name: 'المنفذ', value: actorValue(entry?.executor?.id) },
                    { name: 'العضو', value: `<@${after.id}> · \`${after.id}\`` },
                    { name: 'التقييد المؤقت', value: statusText },
                    ...reasonField(entry),
                ],
                thumbnail: entry?.executor?.displayAvatarURL?.() ?? after.user?.displayAvatarURL?.(),
            });
        } catch { /* تجاهل */ }
    });

    // كتم/إلغاء كتم الميكروفون أو السماعات إدارياً في الرومات الصوتية
    client.on(Events.VoiceStateUpdate, async (oldState, newState) => {
        try {
            const guild = newState?.guild || oldState?.guild;
            if (!guild) return;
            const member = newState.member || oldState.member;
            if (!member || member.user?.bot) return;
            const muteChanged = oldState.serverMute !== newState.serverMute;
            const deafChanged = oldState.serverDeaf !== newState.serverDeaf;
            if (!muteChanged && !deafChanged) return;

            const entry = await findAuditEntry(guild, AuditLogEvent.MemberUpdate, member.id, {
                tries: 2, delayMs: 300, maxAgeMs: 10000,
                match: (e) => (e?.changes ?? []).some((c) => c.key === 'mute' || c.key === 'deaf'),
            });
            const fields = [
                { name: 'المنفذ', value: actorValue(entry?.executor?.id) },
                { name: 'العضو', value: `<@${member.id}> · \`${member.id}\`` },
            ];
            if (muteChanged) fields.push({ name: 'كتم الميكروفون بالسيرفر', value: newState.serverMute ? 'مفعّل' : 'مقفول' });
            if (deafChanged) fields.push({ name: 'كتم السماعات بالسيرفر', value: newState.serverDeaf ? 'مفعّل' : 'مقفول' });
            fields.push(...reasonField(entry));

            await sendLog(guild, CHANNEL_ENV.punishment, {
                color: LOG_COLOR.warn,
                title: 'تعديل قيود عضو',
                fields,
                thumbnail: entry?.executor?.displayAvatarURL?.() ?? member.user?.displayAvatarURL?.(),
            });
        } catch { /* تجاهل */ }
    });
}

// ═══════════════════════════════════════════════════════════════
//  ⚙️  تعديلات السيرفر
// ═══════════════════════════════════════════════════════════════

const VERIFICATION_LABELS = ['مقفل', 'منخفض', 'متوسط', 'عالي', 'أعلى'];
const NOTIFICATION_LABELS = ['الكل', 'الإشارات فقط'];

function registerGuild(client) {
    client.on(Events.GuildUpdate, async (oldGuild, newGuild) => {
        try {
            const guild = newGuild;
            if (!guild) return;
            const changes = [];
            if (oldGuild.name !== newGuild.name) changes.push(['اسم السيرفر', oldGuild.name, newGuild.name]);
            if (oldGuild.icon !== newGuild.icon) changes.push(['الأيقونة', oldGuild.icon ? 'قديمة' : 'بدون', newGuild.icon ? 'جديدة' : 'بدون']);
            if (oldGuild.banner !== newGuild.banner) changes.push(['البانر', oldGuild.banner ? 'قديم' : 'بدون', newGuild.banner ? 'جديد' : 'بدون']);
            if (oldGuild.verificationLevel !== newGuild.verificationLevel) {
                changes.push([
                    'التحقق التلقائي للإدارة',
                    VERIFICATION_LABELS[oldGuild.verificationLevel] ?? String(oldGuild.verificationLevel),
                    VERIFICATION_LABELS[newGuild.verificationLevel] ?? String(newGuild.verificationLevel),
                ]);
            }
            if (oldGuild.defaultMessageNotifications !== newGuild.defaultMessageNotifications) {
                changes.push([
                    'إشعارات الرسائل',
                    NOTIFICATION_LABELS[oldGuild.defaultMessageNotifications] ?? String(oldGuild.defaultMessageNotifications),
                    NOTIFICATION_LABELS[newGuild.defaultMessageNotifications] ?? String(newGuild.defaultMessageNotifications),
                ]);
            }
            if (oldGuild.afkChannelId !== newGuild.afkChannelId) {
                changes.push(['روم AFK', oldGuild.afkChannelId ? `<#${oldGuild.afkChannelId}>` : 'بدون', newGuild.afkChannelId ? `<#${newGuild.afkChannelId}>` : 'بدون']);
            }
            if (oldGuild.systemChannelId !== newGuild.systemChannelId) {
                changes.push(['روم النظام', oldGuild.systemChannelId ? `<#${oldGuild.systemChannelId}>` : 'بدون', newGuild.systemChannelId ? `<#${newGuild.systemChannelId}>` : 'بدون']);
            }
            if (!changes.length) return;

            const entry = await findAuditEntry(guild, AuditLogEvent.GuildUpdate, guild.id);
            const fields = [{ name: 'المنفذ', value: actorValue(entry?.executor?.id) }];
            for (const [label, from, to] of changes) {
                fields.push({ name: label, value: `قبل: ${String(from).slice(0, 300)}\nبعد: ${String(to).slice(0, 300)}` });
            }
            fields.push(...reasonField(entry));

            await sendLog(guild, CHANNEL_ENV.server, {
                color: LOG_COLOR.warn,
                title: 'تعديل إعدادات السيرفر',
                fields,
                thumbnail: entry?.executor?.displayAvatarURL?.(),
            });
        } catch { /* تجاهل */ }
    });

    // إضافة بوت للسيرفر
    client.on(Events.GuildMemberAdd, async (member) => {
        try {
            const guild = member?.guild;
            if (!guild || !member.user?.bot) return;
            if (member.id === guild.client?.user?.id) return;
            const entry = await findAuditEntry(guild, AuditLogEvent.BotAdd, member.id);
            await sendLog(guild, CHANNEL_ENV.server, {
                color: LOG_COLOR.info,
                title: 'إضافة بوت',
                fields: [
                    { name: 'المنفذ', value: actorValue(entry?.executor?.id) },
                    { name: 'البوت', value: `<@${member.id}> · \`${member.id}\`` },
                    ...reasonField(entry),
                ],
                thumbnail: member.user?.displayAvatarURL?.(),
            });
        } catch { /* تجاهل */ }
    });
}

export function setup(client) {
    registerMemberRoles(client);
    registerChannels(client);
    registerRoles(client);
    registerVoice(client);
    registerPunishments(client);
    registerGuild(client);
    console.log('  📋 server_logs loaded');
}
