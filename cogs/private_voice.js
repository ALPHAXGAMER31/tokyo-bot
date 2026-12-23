// ═══════════════════════════════════════════════════════════════
//  🎙️  Private Voice Cog — Join-to-Create private voice rooms
//     - When a member joins the "create" channel, a private room is made
//     - A control panel is DM'd with buttons:
//         🔒 Lock/Unlock Room  •  🚧 User Limit
//         ✏️ Rename            •  🚪 Kick
//     - The room is auto-deleted once it becomes empty
// ═══════════════════════════════════════════════════════════════

import {
    ChannelType,
    PermissionFlagsBits,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    MessageFlags,
} from 'discord.js';
import { openDb } from '../lib/db-common.js';
import { join } from 'node:path';
import { ensureDataDir } from '../lib/data-dir.js';

const dataDir = ensureDataDir();

const db = openDb(join(dataDir, 'private_voice.db'));
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS rooms (
    guild_id   TEXT NOT NULL,
    channel_id TEXT PRIMARY KEY,
    owner_id   TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// قناة الإنشاء: env أو اكتشاف تلقائي بالاسم
const TRIGGER_CHANNEL_ID = process.env.PRIVATE_VOICE_CHANNEL_ID
    ? String(process.env.PRIVATE_VOICE_CHANNEL_ID).trim()
    : null;

const ROOM_SUFFIX = "'s VC";
const activeRooms = new Map(); // channelId → { guildId, ownerId }
const ownerRooms  = new Map(); // ownerId → channelId

const IDS = Object.freeze({
    lock:   'pv_lock',
    limit:  'pv_limit',
    rename: 'pv_rename',
    kick:   'pv_kick',
});

const LIMIT_OPTIONS = [2, 3, 4, 5, 6, 8, 10, 15];

// ── Storage helpers ──

function isLocked(channel) {
    const overwrite = channel?.permissionOverwrites?.cache?.get(channel.guild.roles.everyone.id);
    return overwrite?.deny?.has?.(PermissionFlagsBits.Connect) ?? false;
}

async function setLocked(channel, locked) {
    const everyone = channel.guild.roles.everyone;
    if (locked) {
        await channel.permissionOverwrites.edit(everyone, { Connect: false }).catch(() => {});
    } else {
        // نشيل زرار الـ deny عشان يرجع زي أصله
        await channel.permissionOverwrites.edit(everyone, { Connect: null }).catch(() => {});
    }
}

function registerRoom(guildId, channelId, ownerId) {
    activeRooms.set(channelId, { guildId, ownerId });
    ownerRooms.set(ownerId, channelId);
    db.prepare('INSERT OR REPLACE INTO rooms (guild_id, channel_id, owner_id) VALUES (?, ?, ?)')
        .run(guildId, channelId, ownerId);
}

function unregisterRoom(channelId, ownerId) {
    activeRooms.delete(channelId);
    if (ownerId) ownerRooms.delete(ownerId);
    db.prepare('DELETE FROM rooms WHERE channel_id = ?').run(channelId);
}

// ── Panel build ──

function buildPanelEmbed(guild, channel, ownerId) {
    const owner = guild.members.cache.get(ownerId);
    const locked = isLocked(channel);
    return new EmbedBuilder()
        .setTitle(`🎙️ Your Private Room — Control Panel`)
        .setDescription(
            `Room: **${channel.name}**\n` +
            `Members: **${channel.members.size}**\n\n` +
            'Use the buttons below to control your private room:\n' +
            '🔒 **Lock/Unlock** — Prevent or allow others from joining\n' +
            '🚧 **User Limit** — Set the maximum number of members\n' +
            '✏️ **Rename** — Change the room name\n' +
            '🚪 **Kick** — Remove a member from the room\n\n' +
            '_If you leave the room empty, it will be automatically deleted._'
        )
        .setColor(locked ? 0xef4444 : 0x22c55e)
        .addFields(
            { name: '🔒 Status', value: locked ? 'Locked 🔒' : 'Unlocked ✅', inline: true },
            { name: '👤 Owner', value: owner ? owner.user.username : '<@' + ownerId + '>', inline: true },
        )
        .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • Private Voice' })
        .setTimestamp();
}

function buildPanelRows(channel) {
    const locked = isLocked(channel);
    return [
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(IDS.lock)
                .setLabel(locked ? '🔓 Unlock Room' : '🔒 Lock Room')
                .setStyle(locked ? ButtonStyle.Success : ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(IDS.limit).setLabel('🚧 User Limit').setStyle(ButtonStyle.Secondary),
        ),
        new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(IDS.rename).setLabel('✏️ Rename').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(IDS.kick).setLabel('🚪 Kick').setStyle(ButtonStyle.Secondary),
        ),
    ];
}

async function sendPanel(guild, channel, ownerId) {
    const owner = await guild.members.fetch(ownerId).catch(() => null);
    if (!owner) return;
    try {
        const msg = await owner.send({
            embeds: [buildPanelEmbed(guild, channel, ownerId)],
            components: buildPanelRows(channel),
        });
        return msg;
    } catch {
        return null; // الـ DM مقفول
    }
}

// ── Room lifecycle ──

async function createRoom(member, triggerChannel) {
    const guild = member.guild;

    // لو ليه روم شغال أصلًا — نرجّعهله بدل ما نعمل روم تاني
    const existingId = ownerRooms.get(member.user.id);
    if (existingId) {
        const ch = guild.channels.cache.get(existingId);
        if (ch?.isVoiceBased?.()) {
            await member.voice.setChannel(ch).catch(() => {});
            return;
        }
        unregisterRoom(existingId, member.user.id);
    }

    const channel = await guild.channels.create({
        name: `${member.displayName}${ROOM_SUFFIX}`.slice(0, 100),
        type: ChannelType.GuildVoice,
        parent: triggerChannel.parentId ?? undefined,
        userLimit: 0,
        reason: `Private room for ${member.user.tag}`,
    }).catch((err) => {
        console.error('[private_voice] room create failed:', err.message);
        return null;
    });

    if (!channel) return;

    registerRoom(guild.id, channel.id, member.user.id);

    // ننقل المالك جواه فوراً
    await member.voice.setChannel(channel).catch(() => {});

    await sendPanel(guild, channel, member.user.id);

    channel.send?.({ content: `🎉 <@${member.user.id}> — Your private room is ready! Check your DMs for the control panel.` }).catch(() => {});
}

async function deleteRoom(roomChannel) {
    const room = activeRooms.get(roomChannel.id);
    const ownerId = room?.ownerId ?? null;
    await roomChannel.delete('Room emptied').catch(() => {});
    if (room) unregisterRoom(roomChannel.id, ownerId);
}

async function cleanupEmptyRoom(channel) {
    if (!channel?.isVoiceBased?.()) return;
    if (!activeRooms.has(channel.id)) return;
    if (channel.members.size === 0) await deleteRoom(channel);
}

// ── Owner lookup (للأزرار اللي جاية من DM أو من الروم نفسه) ──

function ownerChannelFor(interaction) {
    const room = interaction.channel?.id ? activeRooms.get(interaction.channel.id) : null;
    if (room) return { room, channel: interaction.channel };
    const channelId = ownerRooms.get(interaction.user.id);
    if (!channelId) return null;
    // ملاحظة: Collection.flatMap في @discordjs/collection بيتوقّع إن الـcallback
    // يرجّع Collection (مش عنصر واحد) — فبنستخدم .map().find() بدالها عشان
    // نتجنّب خطأ "coll is not iterable" وقت الضغط على أزرار اللوحة من الـDM.
    const ch = interaction.client.channels?.cache?.get(channelId)
        ?? interaction.guild?.channels?.cache?.get(channelId)
        ?? interaction.client.guilds.cache
            .map((g) => g.channels.cache.get(channelId))
            .find((c) => c);
    if (!ch) return null;
    return { room: activeRooms.get(channelId), channel: ch };
}

function getOwnerGuild(interaction, channelId) {
    // لزوم حالات الـ DM: نلاقي الجيلد من الروم
    return interaction.client.guilds.cache.find((g) => g.channels.cache.has(channelId)) ?? interaction.guild;
}

// ── Cog setup ──

export function setup(client) {
    let triggerChannel = null;

    function resolveTrigger(guild) {
        if (TRIGGER_CHANNEL_ID) return guild.channels.cache.get(TRIGGER_CHANNEL_ID) ?? null;
        return guild.channels.cache.find(
            (c) => c.isVoiceBased?.() &&
                (c.name.includes('انشئ') || c.name.toLowerCase().includes('create')
                    || c.name.toLowerCase().includes('generator')),
        ) ?? null;
    }

    // استرجاع الرومات اللي شغالة بعد إعادة التشغيل + تنظيف الفاضي
    async function restore(guild) {
        triggerChannel = resolveTrigger(guild);
        const rows = db.prepare('SELECT * FROM rooms WHERE guild_id = ?').all(guild.id);
        for (const row of rows) {
            const ch = guild.channels.cache.get(row.channel_id);
            if (!ch?.isVoiceBased?.()) {
                db.prepare('DELETE FROM rooms WHERE channel_id = ?').run(row.channel_id);
                continue;
            }
            activeRooms.set(row.channel_id, { guildId: row.guild_id, ownerId: row.owner_id });
            if (row.owner_id) ownerRooms.set(row.owner_id, row.channel_id);
            // الرومات اللي فاضية وقت الرستارت تتحذف
            if (ch.members.size === 0) queueMicrotask(() => deleteRoom(ch));
        }
        if (triggerChannel) console.log(`✅ [private_voice] trigger channel: "${triggerChannel.name}"`);
        else console.warn('⚠️ [private_voice] no trigger channel found (env PRIVATE_VOICE_CHANNEL_ID or name انشئ/create/generator)');
    }

    async function onReady() {
        const guild = client.guilds.cache.get(process.env.GUILD_ID)
            ?? client.guilds.cache.first();
        if (guild) await restore(guild);
    }
    if (client.isReady()) setTimeout(() => onReady(), 1500);
    else client.once('ready', () => setTimeout(() => onReady(), 1500));

    // ── الدخول للقناة = إنشاء روم؛ وخروج/فضاء = حذف ──
    client.on('voiceStateUpdate', async (oldState, newState) => {
        try {
            // دخل قناة الإنشاء؟ انشئ روم
            if (newState.channelId && newState.channelId === (triggerChannel?.id ?? TRIGGER_CHANNEL_ID)) {
                const t = newState.guild.channels.cache.get(newState.channelId)
                    ?? await newState.guild.channels.fetch(newState.channelId).catch(() => null);
                if (t?.isVoiceBased?.()) await createRoom(newState.member, t);
            }
            // ساب روم خاص وقعد فاضي؟ نحذفه
            if (oldState.channelId && activeRooms.has(oldState.channelId)) {
                const ch = oldState.guild.channels.cache.get(oldState.channelId);
                if (ch && ch.members.size === 0) await deleteRoom(ch);
            }
        } catch (err) {
            console.error('[private_voice] voiceStateUpdate error:', err.message);
        }
    });

    // ── أزرار لوحة التحكم (من DM أو من أي مكان) ──
    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isButton?.()) return;
        // نلتقط أي pv_* قديم كمان (مثل زر "كتم الضيوف" المحذوف) عشان ما
        // يطلّعش "interaction failed" — الـ default تحت يردّ عليه بالمعقول.
        if (!interaction.customId?.startsWith('pv_')) return;

        // أي خطأ قبل تأكيد الضغطة لازم يتردّ عليه فورًا، وإلا ديسكورد يطلّع
        // "The application didn't respond in time".
        const fail = (err) => {
            console.error('[private_voice] panel action error:', err?.message ?? err);
            const payload = { content: '❌ Something went wrong — please try again.', flags: MessageFlags.Ephemeral };
            return interaction.reply(payload).catch(() => interaction.editReply?.(payload).catch(() => {}));
        };

        try {
            const found = ownerChannelFor(interaction);
            if (!found?.channel || found.room?.ownerId !== interaction.user.id) {
                return interaction.reply({
                    content: '❌ These buttons only control your private room — you do not have permission to use them.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            const channel = found.channel;
            const guild = getOwnerGuild(interaction, channel.id);
            if (!channel.isVoiceBased?.() || !guild) {
                return interaction.reply({ content: '❌ This room no longer exists.', flags: MessageFlags.Ephemeral });
            }

            switch (interaction.customId) {
                case IDS.lock: {
                    const locked = isLocked(channel);
                    await setLocked(channel, !locked);
                    // نحدّث لوحة الروم (DM أو في الروم)
                    // skip updating panel message (DM message objects can be partial in some cases)
                    return interaction.reply({
                        content: locked ? '✅ Room unlocked — anyone can join now.' : '🔒 Room locked — no one new can join.',
                        flags: MessageFlags.Ephemeral,
                    });
                }
                case IDS.rename: {
                    const modal = new ModalBuilder()
                        .setCustomId('pv_rename_modal')
                        .setTitle('✏️ Rename Your Private Room');
                    modal.addComponents(
                        new ActionRowBuilder().addComponents(
                            new TextInputBuilder()
                                .setCustomId('pv_room_name')
                                .setLabel('New name')
                                .setStyle(TextInputStyle.Short)
                                .setValue(channel.name.replace(/'s VC$/, ''))
                                .setMaxLength(100)
                                .setRequired(true),
                        ),
                    );
                    return interaction.showModal(modal);
                }
                case IDS.limit: {
                    const select = new StringSelectMenuBuilder()
                        .setCustomId('pv_limit_select')
                        .setPlaceholder('🚧 Select the max user limit')
                        .addOptions(LIMIT_OPTIONS.map((n) => ({
                            label: `${n} members`,
                            value: String(n),
                            default: channel.userLimit === n,
                        })));
                    // update بيستبدل محتوى رسالة اللوحة نفسها
                    return interaction.update({
                        content: `**Current limit:** ${channel.userLimit || 'Unlimited'}\nSelect new limit:`,
                        embeds: [buildPanelEmbed(guild, channel, interaction.user.id)],
                        components: [new ActionRowBuilder().addComponents(select)],
                    });
                }
                case IDS.kick: {
                    const members = [...channel.members.values()].filter((m) => m.id !== interaction.user.id);
                    if (members.length === 0) {
                        return interaction.reply({ content: 'ℹ️ There is no one else in the room.', flags: MessageFlags.Ephemeral });
                    }
                    const select = new StringSelectMenuBuilder()
                        .setCustomId('pv_kick_select')
                        .setPlaceholder('🚪 Select a member to kick')
                        .setMinValues(1)
                        .setMaxValues(members.length)
                        .addOptions(members.slice(0, 25).map((m) => ({
                            label: m.user.username.slice(0, 80),
                            value: m.id,
                        })));
                    return interaction.update({
                        content: '🚪 Select the members to kick (you can pick more than one):',
                        embeds: [buildPanelEmbed(guild, channel, interaction.user.id)],
                        components: [new ActionRowBuilder().addComponents(select)],
                    });
                }
                default:
                    return interaction.reply({ content: 'ℹ️ ...', flags: MessageFlags.Ephemeral });
            }
        } catch (err) {
            return fail(err);
        }
    });

    // ── المودال + الإختيارات (تسمية / سعة / طرد) ──

    client.on('componentInteraction', async (interaction) => {
        const ownerId = interaction.user.id;

        // تسمية
        if (interaction.isModalSubmit?.() && interaction.customId === 'pv_rename_modal') {
            const channelId = ownerRooms.get(ownerId);
            const channel = channelId ? interaction.client.channels.cache.get(channelId) : null;
            if (!channel?.isVoiceBased?.()) {
                return interaction.reply({ content: '❌ Your room no longer exists.', flags: MessageFlags.Ephemeral });
            }
            const name = interaction.fields.getTextInputValue('pv_room_name').trim().slice(0, 30) || 'Room';
            await channel.setName(name.slice(0, 100)).catch(() => {});
            return interaction.reply({ content: `✏️ Room renamed to **${name}**`, flags: MessageFlags.Ephemeral });
        }

        // سعة
        if (interaction.isStringSelectMenu?.() && interaction.customId === 'pv_limit_select') {
            const channelId = ownerRooms.get(ownerId);
            const channel = channelId ? interaction.client.channels.cache.get(channelId) : null;
            if (!channel?.isVoiceBased?.()) {
                return interaction.reply({ content: '❌ Your room no longer exists.', flags: MessageFlags.Ephemeral });
            }
            // القيمة جاية من العميل، فلازم تكون واحدة من الاختيارات المعروضة
            // وإلا تظهر "NaN" في رسالة التأكيد ويفشل setUserLimit بصمت.
            const limit = Number(interaction.values?.[0]);
            if (!LIMIT_OPTIONS.includes(limit)) {
                return interaction.reply({ content: '❌ Invalid user limit.', flags: MessageFlags.Ephemeral });
            }
            await channel.setUserLimit(limit).catch(() => {});
            // نرجّع لوحة التحكم تاني مع رسالة التأكيد
            const guild = getOwnerGuild(interaction, channel.id);
            return interaction.update({
                content: `🚧 User limit set to **${limit} members**.`,
                embeds: guild ? [buildPanelEmbed(guild, channel, ownerId)] : undefined,
                components: buildPanelRows(channel),
            });
        }

        // طرد
        if (interaction.isStringSelectMenu?.() && interaction.customId === 'pv_kick_select') {
            const channelId = ownerRooms.get(ownerId);
            const channel = channelId ? interaction.client.channels.cache.get(channelId) : null;
            if (!channel?.isVoiceBased?.()) {
                return interaction.reply({ content: '❌ Your room no longer exists.', flags: MessageFlags.Ephemeral });
            }
            const targets = interaction.values ?? [];
            let kicked = 0;
            for (const id of targets) {
                const m = channel.members.get(id);
                if (!m) continue;
                const ok = await m.voice.disconnect().then(() => true).catch(() => false);
                if (ok) kicked += 1;
            }
            const guild = getOwnerGuild(interaction, channel.id);
            return interaction.update({
                content: kicked ? `🚪 Kicked **${kicked}** member(s) from your room.` : 'ℹ️ No one was kicked (the room may have changed).',
                embeds: guild ? [buildPanelEmbed(guild, channel, ownerId)] : undefined,
                components: buildPanelRows(channel),
            });
        }
    });
}