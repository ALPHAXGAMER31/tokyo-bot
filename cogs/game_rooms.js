// ═══════════════════════════════════════════════════════════════
//  🎮  Game Rooms Cog — غرف صوتية لكل لعبة + اختيار الألعاب
//
//  - العضو يختار ألعابه من قائمة 🎮│اختر-لعبتك (multi-select)
//  - بياخد رتبة اللعبة (`🎮 | <Game>`) وبتتفتحله الرومات الصوتية
//    الخاصة باللعبة بس (كل روم مخفي عن @everyone).
//  - لو شال اختياره من القائمة، الرتبة بتتشال وبتختفي منه الروم.
//
//  البانل بيترسم تلقائياً عند تشغيل البوت بـ:
//    • عدّاد حي لعدد اللاعبين الحاملين لرتبة كل لعبة 👥
//    • زر تحديث 🔄 لإعادة تحميل البيانات فوراً
//    • زر مسح 🧹 لإزالة كل رتب الألعاب بضغطة واحدة
//    • زر انضمام سريع 🚀 للروم الصوتي الخاص بلعبتك
//
//  الإعدادات (رتبة/روم كل لعبة) جاية من data/game_rooms.json
//  اللي بيكتبها سكربت scripts/at-games-setup.mjs.
// ═══════════════════════════════════════════════════════════════

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../lib/data-dir.js';
import {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
} from 'discord.js';

export const GAME_SELECT_ID = 'game_role_select';
const GAME_REFRESH_ID = 'game_panel_refresh';
const GAME_CLEAR_ID = 'game_panel_clear';
const GAME_JOIN_ID = 'game_panel_join';

const EPHEMERAL = 1 << 6; // MessageFlags.Ephemeral

function dataDir() {
    return DATA_DIR;
}

function loadGameRooms() {
    try {
        const file = join(dataDir(), 'game_rooms.json');
        if (!existsSync(file)) return { games: [] };
        return JSON.parse(readFileSync(file, 'utf8'));
    } catch (err) {
        console.error('[Game Rooms] load config failed:', err.message);
        return { games: [] };
    }
}

const normalizeGameName = (name) => String(name ?? '').trim().toLowerCase();

// ── عدّاد اللاعبين الحاملين لرتبة كل لعبة (Live Role Counter) ──

function countGamePlayers(guild, roleId) {
    try {
        if (!roleId) return 0;
        const role = guild.roles.cache.get(roleId);
        if (!role) return 0;
        return [...guild.members.cache.values()].filter(m => m.roles.cache.has(roleId)).length;
    } catch {
        return 0;
    }
}

// ── بناء/إعادة رسم بانل الاختيار بالبيانات الحية ──

function buildPickerPanel(guild, games) {
    const totalPlayers = games.reduce((acc, g) => acc + countGamePlayers(guild, g.role_id), 0);

    const embed = new EmbedBuilder()
        .setTitle('🎮 اختر ألعابك')
        .setColor(0x8b5cf6)
        .setDescription(
            'اختار الألعاب اللي بتلعبها من القائمة بالأسفل 🎮\n\n' +
            '**هيحصلك إيه؟**\n' +
            '• هتاخد رتبة اللعبة ويفتحلك رومها الصوتي 🎧\n' +
            '• شات خاص بلعبتك 🗨️ + إشعارات تجمع اللاعبين 🏟️\n' +
            '• مش هيبقى في غيرك قادر يشوف أو يدخل روم اللعبة غير اللي ليه نفس الرتبة\n' +
            '• لو شيلت لعبة من اختيارك، الروم بتاعها هيقفل عليك تلقائيًا\n' +
            '• الروم الفاضي بيختفي لوحده، وبيظهر لما تفتح تجمع 🎧\n\n' +
            '> تقدر تغير اختيارك في أي وقت 💡\n' +
            `> 👥 **${totalPlayers}** لاعبين بيلعبوا دلوقتي`
        )
        .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • نظام الألعاب' })
        .setTimestamp();

    // 1) قائمة اختيار اللعبة — والعدّاد الحي داخل الوصف بتاع كل خيار
    const menu = new StringSelectMenuBuilder()
        .setCustomId(GAME_SELECT_ID)
        .setPlaceholder('🎮 اختار ألعابك…')
        .setMinValues(1)
        .setMaxValues(games.length)
        .addOptions(
            games.map((g) => ({
                label: g.name,
                value: g.name,
                description: `👥 ${countGamePlayers(guild, g.role_id)} لاعب • الروم بيتفتحلك بس`,
            }))
        );

    // 2) صف الأزرار: تحديث / مسح / انضمام سريع
    const buttons = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(GAME_REFRESH_ID)
            .setLabel('🔄 تحديث')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(GAME_CLEAR_ID)
            .setLabel('🧹 مسح الألعاب')
            .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
            .setCustomId(GAME_JOIN_ID)
            .setLabel('🚀 انضم للروم')
            .setStyle(ButtonStyle.Primary),
    );

    return {
        embeds: [embed],
        components: [new ActionRowBuilder().addComponents(menu), buttons],
    };
}

// ── البحث عن رسالة البانل في روم الاختيار ──

async function findPanelMessage(client, pickerChannel) {
    try {
        const msgs = await pickerChannel.messages.fetch({ limit: 20 });
        return msgs.find((m) => m.embeds?.some((e) => String(e.title ?? '').includes('اختر ألعابك'))) ?? null;
    } catch {
        return null;
    }
}

async function renderPanel(client, guild) {
    const config = loadGameRooms();
    const games = config.games || [];
    if (games.length === 0) return false;

    let picker = guild.channels.cache.find(
        (c) => c.type === 0 && (c.name === '🎮│choose-game' || c.name === '🎮│اختر-لعبتك')
    );
    if (!picker && process.env.PICKER_CHANNEL_ID) {
        const fetched = await guild.channels.fetch(process.env.PICKER_CHANNEL_ID).catch(() => null);
        if (fetched?.isTextBased?.()) picker = fetched;
    }
    if (!picker?.isTextBased?.()) return false;

    const panel = buildPickerPanel(guild, games);
    const existing = await findPanelMessage(client, picker);
    if (existing) {
        await existing.edit({ embeds: panel.embeds, components: panel.components }).catch(() => {});
    } else {
        await picker.send(panel).catch(() => {});
    }
    return true;
}

export async function setup(client) {
    console.log('🎮 [Game Rooms] اختيار الألعاب + غرف صوتية لكل لعبة → loaded');

    if (!client) return;

    // رسم البانل المحسّن (بالأزرار والعداد الحي) عند التشغيل
    setTimeout(async () => {
        try {
            const guild = client.guilds.cache.get(process.env.GUILD_ID)
                ?? await client.guilds.fetch(process.env.GUILD_ID).catch(() => null);
            if (!guild) return;
            await guild.members.fetch().catch(() => {});
            const rendered = await renderPanel(client, guild);
            if (rendered) console.log('🎮 [Game Rooms] البانل اتحدّث بأزرار التحكم والعداد الحي');
            else console.log('ℹ️ [Game Rooms] مفيش ألعاب متظبطة — لا بانل ولا رومات (نظام الألعاب متقاف)');
        } catch (err) {
            console.error('[Game Rooms] panel render failed:', err.message);
        }
    }, 8 * 1000);

    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isStringSelectMenu?.()) return;
        if (interaction.customId !== GAME_SELECT_ID) return;

        const guild = interaction.guild;
        const member = interaction.member;
        if (!guild || !member) {
            return interaction.reply({
                content: '❌ حصلت مشكلة: مش عارف أوصل للعضو.',
                flags: EPHEMERAL,
            });
        }

        const config = loadGameRooms();
        const games = config.games || [];
        if (games.length === 0) {
            return interaction.reply({
                content: '❌ مفيش ألعاب متظبطة لسه — جرب بعد شوية.',
                flags: EPHEMERAL,
            });
        }

        const selected = new Set(interaction.values.map(normalizeGameName));

        const toAdd    = games.filter(g => selected.has(normalizeGameName(g.name)) && g.role_id);
        const toRemove = games.filter(g => !selected.has(normalizeGameName(g.name)) && g.role_id);

        const addIds    = toAdd.map(g => g.role_id);
        const removeIds = toRemove.map(g => g.role_id);

        try {
            if (addIds.length)    await member.roles.add(addIds, '🎮 Game roles: selected from picker');
            if (removeIds.length) await member.roles.remove(removeIds, '🎮 Game roles: deselected from picker');
        } catch (err) {
            console.error('[Game Rooms] role sync failed:', err.message);
            return interaction.reply({
                content: '❌ حصل خطأ أثناء تحديث رتب الألعاب. تواصل مع الإدارة.',
                flags: EPHEMERAL,
            });
        }

        const opened = toAdd.map(g => `• ${g.name} — فُتحت لك رومها الصوتي 🎧`).join('\n');
        const closed = toRemove.map(g => `• ${g.name} — اتقفلت عليك رومها الصوتي 🔇`).join('\n');

        const parts = [];
        if (opened) parts.push(`**✅ اتفتحلك:**\n${opened}`);
        if (closed) parts.push(`**🚫 اتقفل عليك:**\n${closed}`);
        if (parts.length === 0) {
            parts.push('ما اخترتش أي لعبة — كل رومات الألعاب مقفولة عليك.');
        }

        return interaction.reply({
            content: parts.join('\n\n'),
            flags: EPHEMERAL,
        });
    });

    // ── أزرار البانل: تحديث / مسح / انضمام سريع ──

    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isButton?.()) return;
        const id = interaction.customId;
        if (id !== GAME_REFRESH_ID && id !== GAME_CLEAR_ID && id !== GAME_JOIN_ID) return;

        const guild = interaction.guild;
        const member = interaction.member;
        if (!guild || !member) {
            return interaction.reply({ content: '❌ مش عارف أوصل للعضو.', flags: EPHEMERAL });
        }

        const config = loadGameRooms();
        const games = config.games || [];

        // ── تحديث 🔄: إعادة رسم البانل بأحدث البيانات ──
        if (id === GAME_REFRESH_ID) {
            await renderPanel(client, guild);
            return interaction.reply({
                content: '🔄 تم تحديث البانل — الأعداد والرومات اتنضفت.',
                flags: EPHEMERAL,
            });
        }

        // ── مسح 🧹: إزالة كل رتب الألعاب ──
        if (id === GAME_CLEAR_ID) {
            const held = games.filter(g => g.role_id && member.roles.cache.has(g.role_id));
            if (held.length === 0) {
                return interaction.reply({
                    content: '🧹 مفيش رتب ألعاب عندك أصلاً.',
                    flags: EPHEMERAL,
                });
            }
            const ids = held.map(g => g.role_id);
            try {
                await member.roles.remove(ids, '🧹 Game roles: cleared via panel');
            } catch (err) {
                console.error('[Game Rooms] clear roles failed:', err.message);
                return interaction.reply({
                    content: '❌ حصل خطأ أثناء مسح الرتب.',
                    flags: EPHEMERAL,
                });
            }
            const list = held.map(g => `• ${g.name}`).join('\n');
            return interaction.reply({
                content: `🧹 اتشالت كل رتب الألعاب دي:\n${list}\n\n> تقدر تختار تاني من القائمة في أي وقت.`,
                flags: EPHEMERAL,
            });
        }

        // ── انضمام سريع 🚀: نقلك فوراً لروم صوتي خاص بلعبتك ──
        if (id === GAME_JOIN_ID) {
            const held = games.filter(g => g.role_id && g.channel_id && member.roles.cache.has(g.role_id));
            if (held.length === 0) {
                return interaction.reply({
                    content: '❌ انت لسه ماخدتش أي رتبة لعبة — اختار لعبة من القائمة الأول.',
                    flags: EPHEMERAL,
                });
            }
            if (!member.voice?.channel) {
                return interaction.reply({
                    content: '⚠️ لازم تكون موجود في روم صوتي الأول عشان أقدر أنقلك للروم الخاص باللعبة.',
                    flags: EPHEMERAL,
                });
            }
            const target = guild.channels.cache.get(held[0].channel_id);
            if (!target) {
                return interaction.reply({
                    content: `❌ روم لعبة **${held[0].name}** مش موجود — شغّل سكريبت الإعداد أو تواصل مع الإدارة.`,
                    flags: EPHEMERAL,
                });
            }
            try {
                await member.voice.setChannel(target.id, '🚀 Quick join from game panel');
            } catch (err) {
                console.error('[Game Rooms] quick join failed:', err.message);
                return interaction.reply({
                    content: `❌ معرفتش أنقلك لروم **${held[0].name}** — جرب تاني أو شيك على صلاحيات الروم.`,
                    flags: EPHEMERAL,
                });
            }
            return interaction.reply({
                content: `🚀 اتنقل لروم **${held[0].name}** بنجاح! لو معاك أكتر من لعبة تقدر تختار التانية من القائمة.`,
                flags: EPHEMERAL,
            });
        }
    });
}