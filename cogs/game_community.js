// ═══════════════════════════════════════════════════════════════
//  🎮  Game Community Cog — المرحلة 4 (بنود 51–70)
//
//  1) شاتات الألعاب 🗨️ — شات نصي لكل لعبة مقفول على رتبتها
//     (بيتأكدوا تلقائياً عند التشغيل، وبيتخلقوا لو اتشالوا)
//  2) إخفاء الرومات الصوتية الفاضية 🎧
//     — الروم بيظهر لرتبة اللعبة بس، وبيختفي تلقائياً لو فضل فاضي 5 دقايق
//  3) إشعارات تجمع اللاعبين 🏟️
//     — زر "افتح تجمع" في شات اللعبة + إشعار حي بعدد اللاعبين + زر انضمام
//  4) الروم يظهر فقط للي معاه رتبة اللعبة 🔒 (تحقق المرحلة 4)
// ═══════════════════════════════════════════════════════════════

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../lib/data-dir.js';
import {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    PermissionFlagsBits,
} from 'discord.js';

import { toBits as bits } from '../lib/perm-utils.js';

const EPHEMERAL = 1 << 6; // MessageFlags.Ephemeral

// ── معرفات وأسماء ──
export const GATHER_PREFIX = 'game_gather_';
export const JOIN_PREFIX = 'game_join_';
const GAME_CHAT_CATEGORY = '🎮│GAME-CHATS';
const GAME_CHAT_CATEGORY_ALIASES = [GAME_CHAT_CATEGORY, 'شاتات الألعاب 🎮'];
const GAME_CHAT_PREFIX = '🎮│';
const GAME_CHAT_SUFFIX = '-chat';
export const OPEN_BANNER_TITLE = '🎮 افتح تجمع';
const HIDE_EMPTY_DELAY = 5 * 60 * 1000; // إخفاء الروم الفاضي بعد 5 دقايق
// إخفاء الرومات الفاضية متعطّل افتراضيًا — الرومات الصوتية تفضل ظاهرة لرتبة اللعبة
const HIDE_EMPTY = process.env.GAME_VOICE_HIDE_EMPTY === 'true';

const UNVERIFIED_ROLE_ID = process.env.UNVERIFIED_ROLE_ID || '1558925400384733264'; // ❌ | Unverified

// ستاف يقدروا يشوفوا شاتات الألعاب (مودريشن)
const STAFF_ROLE_IDS = [
    '1558925098000449739', // 👑 Owner
    '1558925116585549884', // 👑 Co Owner
    '1558925206863610068', // 🛡️ Executive
    '1558925243400069190', // ⚔️ Senior Moderator
    '1558925258851885067', // 🛡️ Moderator
    '1558925272085176330', // 🤝 Helper
    '1558925197795532801', // 🤖 Bots
];

const SLUGS = {
    valorant: 'valorant',
    minecraft: 'minecraft',
    fortnite: 'fortnite',
    'gta v': 'gta-v',
    gta: 'gta-v',
    pubg: 'pubg',
    'call of duty': 'cod',
    'rocket league': 'rocket-league',
    'counter-strike 2': 'cs2',
    'counter strike 2': 'cs2',
    'rainbow six siege': 'r6',
};

const GAME_EMOJI = {
    valorant: '🎯', minecraft: '⛏️', fortnite: '🏗️', 'gta-v': '🚗',
    pubg: '🪂', cod: '🎖️', 'rocket-league': '⚽', cs2: '🧨', r6: '🎭',
};

function dataDir() {
    return DATA_DIR;
}

export function loadGameRooms() {
    try {
        const file = join(dataDir(), 'game_rooms.json');
        if (!existsSync(file)) return { games: [] };
        return JSON.parse(readFileSync(file, 'utf8'));
    } catch (err) {
        console.error('[Game Community] load config failed:', err.message);
        return { games: [] };
    }
}

function saveGameRooms(data) {
    try {
        const file = join(dataDir(), 'game_rooms.json');
        writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
        return true;
    } catch (err) {
        console.error('[Game Community] save config failed:', err.message);
        return false;
    }
}

// ── دوال نقية (مختبرة) ──

export function gameSlug(name) {
    const k = String(name ?? '').trim().toLowerCase();
    if (SLUGS[k]) return SLUGS[k];
    return k.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export function gameChatName(game) {
    return `${GAME_CHAT_PREFIX}${gameSlug(game.name)}${GAME_CHAT_SUFFIX}`;
}

function gameVoiceName(game) {
    return `${gameEmoji(game)}│${game.name}`.slice(0, 100);
}

export function gameEmoji(game) {
    return GAME_EMOJI[gameSlug(game.name)] ?? '🎮';
}

// أوفر رايت روم اللعبة: visible = View+Connect، مخفي = Connect بس (View=1024, Connect=1048576)
export function roomOverwrite(visible) {
    return visible
        ? { allow: 1024 | 1048576, deny: 0 }
        : { allow: 1048576, deny: 1024 };
}

const CHAT_PERMS = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.AddReactions,
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.AttachFiles,
];

// أوفر رايتس شات اللعبة: @everyone مخفي + رتبة اللعبة كاملة + Unverified مخفي + ستاف مودريشن
export function chatOverwrites(everyoneId, roleId) {
    return [
        { id: everyoneId, deny: [PermissionFlagsBits.ViewChannel] },
        { id: roleId, allow: CHAT_PERMS },
        { id: UNVERIFIED_ROLE_ID, deny: [PermissionFlagsBits.ViewChannel] },
        ...STAFF_ROLE_IDS.map((id) => ({
            id,
            allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.ReadMessageHistory,
            ],
        })),
    ];
}

// صلاحيات الروم الصوتي: رتبة اللعبة بس تقدر تدخل (View + Connect + Speak)
const VOICE_PERMS = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.Connect,
    PermissionFlagsBits.Speak,
    PermissionFlagsBits.Stream,
];

function voiceOverwrites(everyoneId, roleId) {
    return [
        { id: everyoneId, deny: [PermissionFlagsBits.ViewChannel] },
        { id: roleId, allow: VOICE_PERMS },
        { id: UNVERIFIED_ROLE_ID, deny: [PermissionFlagsBits.ViewChannel] },
        ...STAFF_ROLE_IDS.map((id) => ({
            id,
            allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.Connect,
                PermissionFlagsBits.Speak,
            ],
        })),
    ];
}

export function buildGatherEmbed(game, openerName, count, ended = false) {
    const emo = gameEmoji(game);
    const title = ended
        ? `${emo} انتهى التجمع — ${game.name}`
        : `${emo} تجمع لاعبين — ${game.name}`;
    const description = ended
        ? 'الروم الصوتي اتقفل لأنه فضل فاضي 🎧\n> افتح تجمع جديد من زر **🎮 افتح تجمع** اللي فوق.'
        : `**${openerName}** بدأ تجمع في **${game.name}** 🏟️\n\n` +
          `> 👥 **${count}** لاعب في الروم دلوقتي\n` +
          `> اضغط **🎧 انضم للروم** وقابل أصحابك`;
    return new EmbedBuilder()
        .setTitle(title)
        .setColor(ended ? 0xed4245 : 0x57f287)
        .setDescription(description)
        .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • نظام الألعاب' })
        .setTimestamp();
}

export function buildGatherRow(game) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`${JOIN_PREFIX}${gameSlug(game.name)}`)
            .setLabel('🎧 انضم للروم')
            .setStyle(ButtonStyle.Success)
    );
}

export function buildOpenBanner(game) {
    const embed = new EmbedBuilder()
        .setTitle(`${OPEN_BANNER_TITLE} — ${game.name}`)
        .setColor(0x8b5cf6)
        .setDescription(
            `اضغط الزر تحت عشان تفتح تجمع في **${game.name}** 🏟️\n\n` +
            '• الروم الصوتي بيظهر لأعضاء رتبة اللعبة بس 🔒\n' +
            '• بيختفي تلقائياً لو فضل فاضي 5 دقايق 🎧\n' +
            '• إشعار التجمع بيتنشر هنا مع زر انضمام سريع 🚀'
        )
        .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • نظام الألعاب' })
        .setTimestamp();
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`${GATHER_PREFIX}${gameSlug(game.name)}`)
            .setLabel('🎮 افتح تجمع')
            .setStyle(ButtonStyle.Primary)
    );
    return { embeds: [embed], components: [row] };
}

// ── مساعدي الرومات ──

async function roomIsVisible(channel, roleId) {
    if (!channel) return false;
    const ov = channel.permissionOverwrites?.cache?.get(roleId);
    if (!ov) return false;
    return Boolean(bits(ov.allow) & 1024n);
}

async function setRoomVisible(channel, roleId, visible) {
    if (!channel) return;
    if (!visible && !HIDE_EMPTY) return; // الرومات تفضل ظاهرة لرتبة اللعبة
    try {
        await channel.permissionOverwrites.edit(roleId, { ViewChannel: visible });
    } catch (err) {
        console.error(`[Game Community] setRoomVisible failed (${channel.name}):`, err.message);
    }
}

async function findChatChannel(guild, game) {
    return guild.channels.cache.find(
        (c) => c.type === ChannelType.GuildText && c.name === gameChatName(game)
    ) ?? null;
}

// ── Cog setup ──

export function setup(client) {
    console.log('🎮 [Game Community] شاتات الألعاب + إخفاء الرومات الفاضية + تجمعات → loaded');
    if (!client) return;

    const hideTimers = new Map();   // gameChannelId → setTimeout
    const gatherRefs = new Map();   // gameChannelId → { channelId, messageId }

    const getGames = () => (loadGameRooms().games || []).filter((g) => g.role_id && g.channel_id);

    // إشعار تجمع حي (إنشاء/تحديث)
    async function postGather(guild, game, count, openerName) {
        try {
            const channel = await findChatChannel(guild, game);
            if (!channel) return null;
            const embed = buildGatherEmbed(game, openerName, count);
            const row = buildGatherRow(game);
            const ref = gatherRefs.get(game.channel_id);
            if (ref?.messageId) {
                const msg = await channel.messages.fetch(ref.messageId).catch(() => null);
                if (msg) {
                    await msg.edit({ embeds: [embed], components: [row] }).catch(() => {});
                    return ref;
                }
            }
            const msg = await channel.send({ embeds: [embed], components: [row] }).catch(() => null);
            if (msg) {
                const obj = { channelId: channel.id, messageId: msg.id };
                gatherRefs.set(game.channel_id, obj);
                return obj;
            }
        } catch (err) {
            console.error('[Game Community] postGather failed:', err.message);
        }
        return null;
    }

    // البحث عن رسالة إشعار التجمع (لو الذاكرة فاضية بعد restart)
    async function findGatherMessage(channel) {
        try {
            const msgs = await channel.messages.fetch({ limit: 25 }).catch(() => null);
            if (!msgs) return null;
            const botId = client.user?.id;
            return [...msgs.values()].find(
                (m) => (!botId || m.author?.id === botId)
                    && m.embeds?.some((e) => {
                        const t = String(e.title ?? '');
                        return t.includes('تجمع لاعبين') || t.includes('انتهى التجمع');
                    })
            ) ?? null;
        } catch {
            return null;
        }
    }

    // إغلاق إشعار التجمع — يتشال خالص لما آخر عضو يطلع من الروم
    async function endGather(guild, game) {
        const ref = gatherRefs.get(game.channel_id);
        let deleted = false;
        try {
            const channel = await findChatChannel(guild, game);
            if (channel) {
                let msg = null;
                if (ref?.messageId) {
                    msg = await channel.messages.fetch(ref.messageId).catch(() => null);
                }
                if (!msg) msg = await findGatherMessage(channel);
                if (msg) {
                    await msg.delete().catch(() => {});
                    deleted = true;
                }
            }
        } catch { /* نتجاوز */ }
        gatherRefs.delete(game.channel_id);
        return deleted;
    }

    // جدولة إخفاء الروم الفاضي
    function scheduleHide(guild, game) {
        if (hideTimers.has(game.channel_id)) return;
        const t = setTimeout(async () => {
            hideTimers.delete(game.channel_id);
            const ch = guild.channels.cache.get(game.channel_id);
            if (ch && ch.members.size === 0) {
                await setRoomVisible(ch, game.role_id, false);
                await endGather(guild, game);
            }
        }, HIDE_EMPTY_DELAY);
        hideTimers.set(game.channel_id, t);
    }

    // ── voiceStateUpdate: فتح عند الدخول، جدولة الإخفاء عند الفراغ ──
    client.on('voiceStateUpdate', async (oldState, newState) => {
        try {
            const guild = newState.guild ?? oldState.guild;
            if (!guild) return;
            const games = getGames();
            if (games.length === 0) return;
            // يمكن يكون انتقال بين رومين لعبة (قديم/جديد) → نعالج الاتنين
            const affected = games.filter(
                (g) => g.channel_id === oldState.channelId || g.channel_id === newState.channelId
            );
            if (affected.length === 0) return;

            for (const game of affected) {
                const channel = guild.channels.cache.get(game.channel_id);
                const count = channel?.members?.size ?? 0;
                const wasVisible = await roomIsVisible(channel, game.role_id);

                if (count > 0) {
                    if (hideTimers.has(game.channel_id)) {
                        clearTimeout(hideTimers.get(game.channel_id));
                        hideTimers.delete(game.channel_id);
                    }
                    if (!wasVisible) await setRoomVisible(channel, game.role_id, true);
                    const opener = [...(channel?.members?.values() ?? [])][0]?.user?.username ?? 'عضو';
                    await postGather(guild, game, count, opener);
                } else {
                    // آخر عضو خرج من الروم → نمسح إشعار التجمع فورًا
                    await endGather(guild, game);
                    if (wasVisible) await scheduleHide(guild, game);
                }
            }
        } catch (err) {
            console.error('[Game Community] voiceStateUpdate:', err.message);
        }
    });

    // ── الأزرار: افتح تجمع / انضم للروم ──
    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isButton?.()) return;
        const id = interaction.customId || '';
        const guild = interaction.guild;
        const member = interaction.member;
        if (!guild || !member) return;

        // 🎮 افتح تجمع (من بانر شات اللعبة أو إعادة فتح)
        if (id.startsWith(GATHER_PREFIX)) {
            const games = getGames();
            const game = games.find((g) => gameSlug(g.name) === id.slice(GATHER_PREFIX.length));
            if (!game) {
                return interaction.reply({ content: '⚠️ اللعبة دي مش متظبطة لسه.', flags: EPHEMERAL });
            }
            if (!member.roles.cache.has(game.role_id)) {
                return interaction.reply({
                    content: `❌ لازم تاخد رتبة **${game.name}** الأول من 🎮│اختر-لعبتك.`,
                    flags: EPHEMERAL,
                });
            }
            const ch = guild.channels.cache.get(game.channel_id);
            if (!ch) {
                return interaction.reply({ content: '❌ الروم الصوتي بتاع اللعبة مش موجود.', flags: EPHEMERAL });
            }
            await setRoomVisible(ch, game.role_id, true);
            const inRoom = member.voice?.channelId === ch.id;
            const count = ch.members.size + (inRoom ? 0 : 1);
            await postGather(guild, game, count, member.user.username);
            if (member.voice?.channelId) {
                await member.voice.setChannel(ch.id).catch(() => {});
            }
            return interaction.reply({
                content: `🎮 اتفتح تجمع **${game.name}** وإشعار التجمع اتبعت لأصحاب الرتبة!\n` +
                         (member.voice?.channelId ? 'اتنقل لروم اللعبة 🎧' : 'ادخل من 🎧│الصوتيات 🎧'),
                flags: EPHEMERAL,
            });
        }

        // 🎧 انضم للروم (من إشعار التجمع)
        if (id.startsWith(JOIN_PREFIX)) {
            const games = getGames();
            const game = games.find((g) => gameSlug(g.name) === id.slice(JOIN_PREFIX.length));
            if (!game) {
                return interaction.reply({ content: '⚠️ اللعبة دي مش متظبطة لسه.', flags: EPHEMERAL });
            }
            if (!member.roles.cache.has(game.role_id)) {
                return interaction.reply({
                    content: `❌ لازم تاخد رتبة **${game.name}** الأول من 🎮│اختر-لعبتك.`,
                    flags: EPHEMERAL,
                });
            }
            const ch = guild.channels.cache.get(game.channel_id);
            if (!ch) {
                return interaction.reply({ content: '❌ الروم الصوتي بتاع اللعبة مش موجود.', flags: EPHEMERAL });
            }
            if (!member.voice?.channelId) {
                return interaction.reply({
                    content: '⚠️ لازم تكون في روم صوتي الأول — وبعدين اضغط الزر تاني 🎧',
                    flags: EPHEMERAL,
                });
            }
            await setRoomVisible(ch, game.role_id, true);
            try {
                await member.voice.setChannel(ch.id);
            } catch (err) {
                return interaction.reply({
                    content: `❌ معرفتش أنقلك لروم **${game.name}**: ${err.message}`,
                    flags: EPHEMERAL,
                });
            }
            return interaction.reply({
                content: `🎧 اتنقل لروم **${game.name}** بنجاح!`,
                flags: EPHEMERAL,
            });
        }
    });

    // ضمان شاتات الألعاب (auto-recreate لو اتشالوا)
    async function ensureGameChats(guild, games) {
        let created = 0;
        let cat = guild.channels.cache.find(
            (c) => c.type === ChannelType.GuildCategory && GAME_CHAT_CATEGORY_ALIASES.includes(c.name)
        );
        if (!cat) {
            cat = await guild.channels.create({
                name: GAME_CHAT_CATEGORY,
                type: ChannelType.GuildCategory,
                permissionOverwrites: [
                    { id: UNVERIFIED_ROLE_ID, deny: [PermissionFlagsBits.ViewChannel] },
                ],
                reason: 'Game chats — Phase 4',
            });
            created++;
        }
        for (const g of games) {
            const name = gameChatName(g);
            let ch = guild.channels.cache.find(
                (c) => c.type === ChannelType.GuildText && c.name === name
            );
            if (!ch) {
                ch = await guild.channels.create({
                    name,
                    type: ChannelType.GuildText,
                    parent: cat.id,
                    topic: `🗨️ شات خاص برتبة ${g.name} — تجمعات وإشعارات اللعب`,
                    permissionOverwrites: chatOverwrites(guild.roles.everyone.id, g.role_id),
                    reason: 'Game chat — Phase 4',
                });
                created++;
            } else if (ch.parentId !== cat.id) {
                await ch.setParent(cat.id, { lockPermissions: false }).catch(() => {});
            }
        }
        return created;
    }

    // ضمان الرومات الصوتية للألعاب (role-gated) + ترتيب كل روم فوق شات نفس اللعبة
    async function applyVoicePerms(channel, everyoneId, roleId) {
        try {
            await channel.permissionOverwrites.edit(everyoneId, { ViewChannel: false }, { reason: 'Game voice — role gate' });
            await channel.permissionOverwrites.edit(roleId, {
                ViewChannel: true,
                Connect: true,
                Speak: true,
                Stream: true,
            }, { reason: 'Game voice — role gate' });
            await channel.permissionOverwrites.edit(UNVERIFIED_ROLE_ID, { ViewChannel: false });
            for (const id of STAFF_ROLE_IDS) {
                await channel.permissionOverwrites.edit(id, {
                    ViewChannel: true,
                    Connect: true,
                    Speak: true,
                });
            }
        } catch { /* نتجاوز */ }
    }

    async function ensureGameVoiceRooms(guild, games) {
        let created = 0;
        let changed = false;
        const cat = guild.channels.cache.find(
            (c) => c.type === ChannelType.GuildCategory && GAME_CHAT_CATEGORY_ALIASES.includes(c.name)
        );
        for (const g of games) {
            let ch = guild.channels.cache.get(g.channel_id);
            if (ch && !ch.isVoiceBased?.()) ch = null;
            if (!ch) {
                ch = await guild.channels.create({
                    name: gameVoiceName(g),
                    type: ChannelType.GuildVoice,
                    parent: cat?.id,
                    permissionOverwrites: voiceOverwrites(guild.roles.everyone.id, g.role_id),
                    reason: 'Game voice room — Phase 4',
                }).catch(() => null);
                if (ch) {
                    g.channel_id = ch.id;
                    changed = true;
                    created++;
                    console.log(`🎮 [Game Community] روم صوتي جديد: ${ch.name}`);
                }
            } else {
                await ch.setParent(cat?.id ?? ch.parentId, { lockPermissions: false }).catch(() => {});
                await applyVoicePerms(ch, guild.roles.everyone.id, g.role_id);
            }
        }
        if (changed) saveGameRooms({ games });
        return created;
    }

    async function arrangeGameVoiceRooms(guild, games) {
        const cat = guild.channels.cache.find(
            (c) => c.type === ChannelType.GuildCategory && GAME_CHAT_CATEGORY_ALIASES.includes(c.name)
        );
        if (!cat) return;

        // تأكد إن كل الرومات الصوتية في نفس الكاتيجوري
        for (const g of games) {
            const voice = guild.channels.cache.get(g.channel_id);
            if (voice && voice.parentId !== cat.id) {
                await voice.setParent(cat.id, { lockPermissions: false }).catch(() => {});
            }
        }

        const inCat = [...guild.channels.cache.values()].filter(
            (c) => c.parentId === cat.id && !(typeof c.isThread === 'function' && c.isThread())
        );
        if (!inCat.length) return;

        // ترتيب: لكل لعبة (روم صوتي ثم شات) — بترتيب ثابت
        const base = Math.min(...inCat.map((c) => c.position));
        const ordered = [];
        const used = new Set();
        for (const g of games) {
            const voice = guild.channels.cache.get(g.channel_id);
            const chat = await findChatChannel(guild, g);
            if (voice && !used.has(voice.id)) { ordered.push(voice); used.add(voice.id); }
            if (chat && !used.has(chat.id)) { ordered.push(chat); used.add(chat.id); }
        }
        for (const c of inCat) if (!used.has(c.id)) { ordered.push(c); used.add(c.id); }

        await guild.channels.setPositions(
            ordered.map((c, i) => ({ channel: c, position: base + i }))
        ).catch((err) => console.error('[Game Community] setPositions failed:', err.message));

        await guild.channels.fetch().catch(() => {});
    }

    // بانر "افتح تجمع" الثابت في كل شات لعبة
    async function ensureOpenBanner(channel, game) {
        try {
            const msgs = await channel.messages.fetch({ limit: 15 }).catch(() => []);
            const exists = [...msgs.values()].some(
                (m) => m.embeds?.some((e) => String(e.title ?? '').includes(OPEN_BANNER_TITLE))
            );
            if (exists) return;
            const { embeds, components } = buildOpenBanner(game);
            await channel.send({ embeds, components }).catch(() => {});
        } catch { /* نتجاوز */ }
    }

    // صيانة التشغيل: شاتات + إخفاء الفاضي + بانرات
    setTimeout(async () => {
        try {
            const guild = client.guilds.cache.get(process.env.GUILD_ID)
                ?? await client.guilds.fetch(process.env.GUILD_ID).catch(() => null);
            if (!guild) return;
            await guild.channels.fetch().catch(() => {});
            const games = getGames();
            if (games.length === 0) return;

            const created = await ensureGameChats(guild, games);
            if (created > 0) {
                console.log(`🎮 [Game Community] شاتات الألعاب اتئكدت (${created} جديدة)`);
                await guild.channels.fetch().catch(() => {});
            }

            // الرومات الصوتية: إنشاء لو ناقصة + ترتيبها فوق شات كل لعبة
            const createdVoice = await ensureGameVoiceRooms(guild, games);
            if (createdVoice > 0) await guild.channels.fetch().catch(() => {});
            await arrangeGameVoiceRooms(guild, games);

            let hidden = 0;
            let cleared = 0;
            for (const g of games) {
                const voice = guild.channels.cache.get(g.channel_id);
                if (voice && voice.members.size === 0) {
                    const visible = await roomIsVisible(voice, g.role_id);
                    if (visible) {
                        await setRoomVisible(voice, g.role_id, false);
                        hidden++;
                    }
                    // امسح أي إشعار تجمع قديم سايب في روم فاضي (تنضيف عند التشغيل)
                    if (await endGather(guild, g)) cleared++;
                }
                const chat = await findChatChannel(guild, g);
                if (chat) await ensureOpenBanner(chat, g);
            }
            if (hidden > 0) console.log(`🎮 [Game Community] اتخفت ${hidden} روم صوتي فاضي عند التشغيل`);
            if (cleared > 0) console.log(`🧹 [Game Community] اتمسح ${cleared} إشعار تجمع قديم عند التشغيل`);
            console.log('🎮 [Game Community] المرحلة 4 جاهزة: شاتات + إخفاء الفاضي + تجمعات');
        } catch (err) {
            console.error('[Game Community] boot maintenance:', err.message);
        }
    }, 15 * 1000);

    // صيانة دورية (30 دقيقة): إخفاء أي روم فاضي فاتنا
    setInterval(async () => {
        try {
            const guild = client.guilds.cache.get(process.env.GUILD_ID);
            if (!guild) return;
            const games = getGames();
            for (const g of games) {
                const voice = guild.channels.cache.get(g.channel_id);
                if (!voice || voice.members.size > 0) continue;
                const visible = await roomIsVisible(voice, g.role_id);
                if (visible) await setRoomVisible(voice, g.role_id, false);
                await endGather(guild, g);
            }
        } catch (err) {
            console.error('[Game Community] periodic maintenance:', err.message);
        }
    }, 30 * 60 * 1000).unref();
}