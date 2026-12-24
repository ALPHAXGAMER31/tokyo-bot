// ═══════════════════════════════════════════════════════════════
//  🛒  cogs/store_bridge.js — ربط الديسكورد بمتجر طوكيو واللانشر
//   • /store: كود اللايف تايم للمجاني، ربط الحساب، الخصم، استبدال النقاط
//   • استعادة وحفظ تلقائي للمستويات والنقاط من Supabase عند إعادة التشغيل
// ═══════════════════════════════════════════════════════════════

import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    Events,
    MessageFlags,
    SlashCommandBuilder,
    StringSelectMenuBuilder,
} from 'discord.js';
import path from 'node:path';
import { ensureDataDir } from '../lib/data-dir.js';
import { openDb } from '../lib/db-common.js';
import { getUserRecord, initLevelingSchema } from '../lib/leveling-db.js';
import { getAccount, addCoins, initEconomySchema } from '../lib/economy-db.js';
import {
    POINTS_COST_1D,
    POINTS_COST_30D,
    issueRedemptionKey,
    listStoreProducts,
    markMemberLeft,
    restoreMembersFromSupabase,
    syncMemberToStore,
} from '../lib/store-sync.js';

const STORE_URL = () => (process.env.STORE_URL || 'https://tky-store.pages.dev').replace(/\/+$/, '');
const QUARANTINE_ROLE_ID = process.env.QUARANTINE_ROLE_ID || '';

let lvlDb = null;
let ecoDb = null;
function getDbs() {
    const dir = ensureDataDir();
    if (!lvlDb) {
        lvlDb = openDb(path.join(dir, 'leveling.db'));
        initLevelingSchema(lvlDb);
    }
    if (!ecoDb) {
        ecoDb = openDb(path.join(dir, 'economy.db'));
        initEconomySchema(ecoDb);
    }
    return { lvlDb, ecoDb };
}

function readLocalStats(guildId, userId) {
    try {
        const { lvlDb: ldb, ecoDb: edb } = getDbs();
        const lvl = getUserRecord(ldb, guildId, userId);
        const eco = getAccount(edb, guildId, userId);
        return {
            level: Number(lvl?.level || 0),
            totalXp: Number(lvl?.total_xp || 0),
            points: Number(eco?.coins || 0),
        };
    } catch {
        return { level: 0, totalXp: 0, points: 0 };
    }
}

async function syncMemberFromInteraction(guild, user, member, allowLowerPoints = false) {
    const stats = readLocalStats(guild.id, user.id);
    const isQuarantined = QUARANTINE_ROLE_ID ? Boolean(member?.roles?.cache?.has(QUARANTINE_ROLE_ID)) : false;
    return await syncMemberToStore({
        discordId: user.id,
        username: user.username,
        avatarUrl: user.displayAvatarURL({ extension: 'png', size: 128 }),
        level: stats.level,
        totalXp: stats.totalXp,
        points: stats.points,
        inServer: true,
        isQuarantined,
        allowLowerPoints,
    });
}

function buildStorePanelEmbed(profile) {
    const storeUrl = STORE_URL();
    return new EmbedBuilder()
        .setTitle('🛒 مركز 𝐓𝐎𝐊𝐘𝐎 𝐒𝐓𝐎𝐑𝐄 — ربط الديسكورد والمكافآت')
        .setColor(0xef4444)
        .setDescription(
            'حسابك في الديسكورد مربوط مباشرة مع **الموقع** و **اللانشر**:\n' +
            '• **كود المجاني (لايف تايم):** يفتح أي أداة مجانية في الموقع واللانشر طالما أنت في السيرفر.\n' +
            '• **خصومات المستوى:** كل ما مستواك يعلى في السيرفر تاخد خصم تلقائي في المتجر (حتى **25%**).\n' +
            '• **استبدال نقاط التفاعل:** حوّل نقاطك لمفتاح **يوم واحد** أو **30 يوم** لأي خدمة!'
        )
        .addFields(
            { name: '🎁 كودك المجاني (لايف تايم)', value: `\`${profile.free_code}\``, inline: true },
            { name: '🔗 كود ربط الحساب', value: `\`${profile.link_code}\``, inline: true },
            { name: '🏷️ خصم مستواك الحالي', value: `**${profile.discount_percent}%** (Lv.${profile.level})`, inline: true },
            { name: '🪙 نقاط التفاعل', value: `**${profile.points}** نقطة`, inline: true },
            { name: '📦 تكلفة الاستبدال', value: `1 يوم = **${POINTS_COST_1D}** نقطة\n30 يوم = **${POINTS_COST_30D}** نقطة`, inline: true },
            { name: '🌐 رابط الربط السريع', value: `[اضغط هنا لربط حسابك بالموقع فوراً](${storeUrl}/?discord_link=${profile.link_code})`, inline: false },
        )
        .setFooter({ text: 'TOKYO STORE • لا تشارك كودك المجاني مع أحد' })
        .setTimestamp();
}

function buildStorePanelRows() {
    return [
        new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('store_btn_freecode').setLabel('كود المجاني').setEmoji('🎁').setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId('store_btn_link').setLabel('ربط الموقع').setEmoji('🔗').setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId('store_btn_discount').setLabel('جدول الخصومات').setEmoji('🏷️').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('store_btn_redeem').setLabel('استبدال النقاط').setEmoji('🪙').setStyle(ButtonStyle.Success),
        ),
    ];
}

export async function setup(client) {
    // Restore XP/Levels/Points from Supabase into SQLite on startup!
    try {
        const { lvlDb: ldb, ecoDb: edb } = getDbs();
        const guildId = process.env.GUILD_ID || [...(client.guilds?.cache?.keys() || [])][0];
        if (guildId) {
            const n = await restoreMembersFromSupabase({ lvlDb: ldb, ecoDb: edb, guildId });
            if (n > 0) console.log(`  ♻️ [store_bridge] Restored ${n} member levels/XP from Supabase`);
        }
    } catch (e) {
        console.warn('  ⚠️ [store_bridge] restore skipped:', e.message);
    }

    const data = new SlashCommandBuilder()
        .setName('store')
        .setDescription('🛒 ربط حسابك بمتجر طوكيو واللانشر: كود المجاني، خصم المستوى، واستبدال النقاط')
        .addSubcommand((s) => s.setName('panel').setDescription('عرض لوحة المتجر الكاملة الخاصة بك'))
        .addSubcommand((s) => s.setName('freecode').setDescription('الحصول على كود اللايف تايم لفتح المنتجات المجانية'))
        .addSubcommand((s) => s.setName('link').setDescription('الحصول على كود ورابط ربط حسابك بالموقع واللانشر'))
        .addSubcommand((s) => s.setName('discount').setDescription('معرفة خصم مستواك الحالي في المتجر'))
        .addSubcommand((s) => s.setName('redeem').setDescription('استبدال نقاط التفاعل بمفتاح يوم أو 30 يوم'));

    client.slashCommands.set('store', {
        data,
        execute: async (interaction) => {
            if (!interaction.guild) {
                return interaction.reply({ content: '❌ استخدم الأمر داخل السيرفر.', flags: MessageFlags.Ephemeral });
            }
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const profile = await syncMemberFromInteraction(interaction.guild, interaction.user, interaction.member);
            const sub = interaction.options.getSubcommand(false) || 'panel';

            if (sub === 'freecode') {
                return interaction.editReply({
                    embeds: [
                        new EmbedBuilder()
                            .setTitle('🎁 كودك اللايف تايم للمنتجات المجانية')
                            .setColor(0xef4444)
                            .setDescription(
                                `أدخل هذا الكود داخل **TOKYO STORE** أو **TOKYO LAUNCHER** لفتح أي أداة مجانية:\n\n` +
                                `🔑 **الكود:** \`${profile.free_code}\`\n\n` +
                                `⚠️ *الكود مرتبط بعضويتك في السيرفر ويعمل مدى الحياة طالما أنت متواجد هنا.*`
                            ),
                    ],
                });
            }

            if (sub === 'link') {
                const url = `${STORE_URL()}/?discord_link=${profile.link_code}`;
                return interaction.editReply({
                    embeds: [
                        new EmbedBuilder()
                            .setTitle('🔗 ربط حساب ديسكورد بالموقع واللانشر')
                            .setColor(0xef4444)
                            .setDescription(
                                `**كود الربط:** \`${profile.link_code}\`\n` +
                                `**الخصم المربوط بحسابك:** **${profile.discount_percent}%**\n\n` +
                                `👉 [اضغط هنا للربط التلقائي في المتجر](${url})`
                            ),
                    ],
                });
            }

            if (sub === 'discount') {
                return interaction.editReply({
                    embeds: [
                        new EmbedBuilder()
                            .setTitle('🏷️ خصومات المستوى في 𝐓𝐎𝐊𝐘𝐎 𝐒𝐓𝐎𝐑𝐄')
                            .setColor(0xef4444)
                            .setDescription(
                                `مستواك الحالي: **Lv.${profile.level}** → خصمك التلقائي: **${profile.discount_percent}%**\n\n` +
                                `**جدول المستويات:**\n` +
                                `• Lv.3 – Lv.5 → **5%** خصم\n` +
                                `• Lv.6 – Lv.10 → **10%** خصم\n` +
                                `• Lv.11 – Lv.19 → **15%** خصم\n` +
                                `• Lv.20 – Lv.29 → **20%** خصم\n` +
                                `• Lv.30+ → **25%** خصم`
                            ),
                    ],
                });
            }

            if (sub === 'redeem') {
                return await sendRedeemPicker(interaction, profile);
            }

            return interaction.editReply({
                embeds: [buildStorePanelEmbed(profile)],
                components: buildStorePanelRows(),
            });
        },
    });

    async function sendRedeemPicker(interaction, profile) {
        const products = await listStoreProducts();
        const paid = (products || []).filter((p) => Number(p.price_usd) > 0).slice(0, 12);
        if (!paid.length) {
            return interaction.editReply({ content: '⚠️ لا توجد خدمات متاحة للاستبدال حالياً.' });
        }
        const options = [];
        for (const p of paid) {
            const name = (p.name_ar || p.name_en || p.slug).slice(0, 60);
            options.push({
                label: `${name} — 1 يوم (${POINTS_COST_1D} نقطة)`.slice(0, 100),
                value: `${p.id}|24`,
                description: `خصم ${POINTS_COST_1D} نقطة وإصدار مفتاح لمدة 24 ساعة`,
            });
            options.push({
                label: `${name} — 30 يوم (${POINTS_COST_30D} نقطة)`.slice(0, 100),
                value: `${p.id}|720`,
                description: `خصم ${POINTS_COST_30D} نقطة وإصدار مفتاح لمدة 30 يوماً`,
            });
        }
        const menu = new StringSelectMenuBuilder()
            .setCustomId('store_redeem_select')
            .setPlaceholder(`رصيدك: ${profile.points} نقطة — اختر الخدمة والمدة`)
            .addOptions(options.slice(0, 25));

        return interaction.editReply({
            embeds: [
                new EmbedBuilder()
                    .setTitle('🪙 استبدال نقاط التفاعل بمفتاح خدمة')
                    .setColor(0xef4444)
                    .setDescription(
                        `رصيدك الحالي: **${profile.points}** نقطة\n` +
                        `• **مفتاح يوم واحد (24 ساعة):** ${POINTS_COST_1D} نقطة\n` +
                        `• **مفتاح 30 يوم:** ${POINTS_COST_30D} نقطة\n\n` +
                        `اختر الخدمة والمدة من القائمة بالأسفل:`
                    ),
            ],
            components: [new ActionRowBuilder().addComponents(menu)],
        });
    }

    client.on('componentInteraction', async (interaction) => {
        if (!interaction.guild) return;
        const cid = interaction.customId || '';
        if (!cid.startsWith('store_')) return;

        try {
            if (cid === 'store_btn_freecode' || cid === 'store_btn_link' || cid === 'store_btn_discount' || cid === 'store_btn_redeem') {
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                const profile = await syncMemberFromInteraction(interaction.guild, interaction.user, interaction.member);
                if (cid === 'store_btn_freecode') {
                    return interaction.editReply({ content: `🎁 **كودك اللايف تايم للمجاني:** \`${profile.free_code}\`` });
                }
                if (cid === 'store_btn_link') {
                    return interaction.editReply({
                        content: `🔗 **كود الربط:** \`${profile.link_code}\`\n👉 ${STORE_URL()}/?discord_link=${profile.link_code}`,
                    });
                }
                if (cid === 'store_btn_discount') {
                    return interaction.editReply({
                        content: `🏷️ مستواك **Lv.${profile.level}** → خصمك التلقائي في المتجر **${profile.discount_percent}%**!`,
                    });
                }
                return await sendRedeemPicker(interaction, profile);
            }

            if (cid === 'store_redeem_select' && interaction.isStringSelectMenu()) {
                await interaction.deferUpdate();
                const [productId, durStr] = (interaction.values[0] || '').split('|');
                const durationHours = Number(durStr) === 720 ? 720 : 24;
                const cost = durationHours === 720 ? POINTS_COST_30D : POINTS_COST_1D;

                const stats = readLocalStats(interaction.guild.id, interaction.user.id);
                if (stats.points < cost) {
                    return interaction.editReply({
                        content: `❌ رصيدك الحالي (**${stats.points}** نقطة) غير كافٍ! تحتاج **${cost}** نقطة.`,
                        embeds: [],
                        components: [],
                    });
                }

                const { ecoDb: edb } = getDbs();
                const updatedAcc = addCoins(edb, interaction.guild.id, interaction.user.id, -cost, {
                    type: 'store_redeem',
                    note: `Redeemed ${durationHours}h key`,
                });
                const keyCode = await issueRedemptionKey({
                    discordId: interaction.user.id,
                    productId,
                    durationHours,
                    pointsSpent: cost,
                });
                await syncMemberToStore({
                    discordId: interaction.user.id,
                    username: interaction.user.username,
                    avatarUrl: interaction.user.displayAvatarURL({ extension: 'png', size: 128 }),
                    level: stats.level,
                    totalXp: stats.totalXp,
                    points: Number(updatedAcc?.coins ?? stats.points - cost),
                    inServer: true,
                    allowLowerPoints: true,
                });

                return interaction.editReply({
                    embeds: [
                        new EmbedBuilder()
                            .setTitle('✅ تم استبدال النقاط وإصدار المفتاح بنجاح!')
                            .setColor(0x22c55e)
                            .setDescription(
                                `🔑 **مفتاحك:** \`${keyCode}\`\n` +
                                `⏱️ **المدة:** ${durationHours === 720 ? '30 يوم' : 'يوم واحد (24 ساعة)'}\n` +
                                `🪙 **رصيدك المتبقي:** ${updatedAcc?.coins ?? stats.points - cost} نقطة\n\n` +
                                `يمكنك تفعيل المفتاح الآن في **TOKYO LAUNCHER** أو **${STORE_URL()}**`
                            ),
                    ],
                    components: [],
                });
            }
        } catch (err) {
            console.error('[store_bridge]', err.message);
        }
    });

    const lastSync = new Map();
    client.on(Events.GuildMemberAdd, (member) => {
        syncMemberFromInteraction(member.guild, member.user, member).catch(() => {});
    });
    client.on(Events.GuildMemberRemove, (member) => {
        markMemberLeft(member.id).catch(() => {});
    });
    client.on(Events.MessageCreate, (msg) => {
        if (!msg.guild || msg.author?.bot) return;
        const now = Date.now();
        const prev = lastSync.get(msg.author.id) || 0;
        if (now - prev < 15_000) return;
        lastSync.set(msg.author.id, now);
        if (lastSync.size > 5000) lastSync.clear();
        setTimeout(() => {
            syncMemberFromInteraction(msg.guild, msg.author, msg.member).catch(() => {});
        }, 1200).unref?.();
    });

    console.log('  └─ 🛒 Loaded Store/Launcher Bridge (/store + Supabase XP restore)');
}
