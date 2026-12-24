// ═══════════════════════════════════════════════════════════════
//  ⭐  cogs/vouch.js — نظام التقييمات الموثقة (مستوحى من Vouch Bot & Champion)
//   • /vouch: تقييم من 1 إلى 5 نجوم + نشر في قناة التقييمات + حفظ في Supabase
//   • مكافأة +15 نقطة تفاعل للعضو (مرة كل 24 ساعة لمنع السبام)
// ═══════════════════════════════════════════════════════════════

import {
    EmbedBuilder,
    MessageFlags,
    SlashCommandBuilder,
} from 'discord.js';
import path from 'node:path';
import { ensureDataDir } from '../lib/data-dir.js';
import { openDb } from '../lib/db-common.js';
import { addCoins, initEconomySchema } from '../lib/economy-db.js';

const VOUCH_CHANNEL_ID = process.env.VOUCH_CHANNEL_ID || '1585378280247394406';
const SUPABASE_URL = () => (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = () => (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

const lastVouchBonus = new Map();
let ecoDb = null;
function getEcoDb() {
    if (!ecoDb) {
        ecoDb = openDb(path.join(ensureDataDir(), 'economy.db'));
        initEconomySchema(ecoDb);
    }
    return ecoDb;
}

async function saveVouchToSupabase({ discordId, username, avatarUrl, stars, productName, comment }) {
    const url = SUPABASE_URL();
    const key = SUPABASE_KEY();
    if (!url || !key) return;
    await fetch(`${url}/rest/v1/store_vouches`, {
        method: 'POST',
        headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            discord_id: String(discordId),
            username: String(username || ''),
            avatar_url: String(avatarUrl || ''),
            stars: Number(stars),
            product_name: String(productName || ''),
            comment: String(comment || ''),
        }),
    }).catch(() => {});
}

export function setup(client) {
    const data = new SlashCommandBuilder()
        .setName('vouch')
        .setDescription('⭐ أضف تقييمك لخدمات ومنتجات 𝐓𝐎𝐊𝐘𝐎 𝐒𝐓𝐎𝐑𝐄')
        .addIntegerOption((o) =>
            o.setName('stars').setDescription('التقييم من 1 إلى 5 نجوم').setRequired(true).setMinValue(1).setMaxValue(5),
        )
        .addStringOption((o) =>
            o.setName('product').setDescription('اسم المنتج أو الخدمة').setRequired(true).setMaxLength(100),
        )
        .addStringOption((o) =>
            o.setName('comment').setDescription('رأيك وتجربتك').setRequired(true).setMaxLength(500),
        );

    client.slashCommands.set('vouch', {
        data,
        execute: async (interaction) => {
            if (!interaction.guild) {
                return interaction.reply({ content: '❌ استخدم الأمر داخل السيرفر.', flags: MessageFlags.Ephemeral });
            }
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const stars = interaction.options.getInteger('stars', true);
            const product = interaction.options.getString('product', true).trim();
            const comment = interaction.options.getString('comment', true).trim();
            const starStr = '⭐'.repeat(stars) + '☆'.repeat(5 - stars);
            const avatar = interaction.user.displayAvatarURL({ extension: 'png', size: 128 });

            const embed = new EmbedBuilder()
                .setTitle('⭐ تقييم عميل موثق — 𝐓𝐎𝐊𝐘𝐎 𝐒𝐓𝐎𝐑𝐄')
                .setColor(stars >= 4 ? 0x22c55e : stars === 3 ? 0xf59e0b : 0xef4444)
                .setThumbnail(avatar)
                .addFields(
                    { name: '👤 العميل', value: `<@${interaction.user.id}>`, inline: true },
                    { name: '📦 المنتج', value: product, inline: true },
                    { name: '🌟 التقييم', value: `${starStr} (${stars}/5)`, inline: true },
                    { name: '💬 التعليق', value: comment, inline: false },
                )
                .setFooter({ text: 'TOKYO STORE • Verified Review' })
                .setTimestamp();

            const ch = await interaction.guild.channels.fetch(VOUCH_CHANNEL_ID).catch(() => null);
            if (ch?.isTextBased?.()) {
                await ch.send({ embeds: [embed] }).catch(() => {});
            }

            await saveVouchToSupabase({
                discordId: interaction.user.id,
                username: interaction.user.username,
                avatarUrl: avatar,
                stars,
                productName: product,
                comment,
            });

            // Award +15 activity points once every 24h
            let bonusText = '';
            const now = Date.now();
            const prev = lastVouchBonus.get(interaction.user.id) || 0;
            if (now - prev >= 24 * 60 * 60 * 1000) {
                lastVouchBonus.set(interaction.user.id, now);
                try {
                    addCoins(getEcoDb(), interaction.guild.id, interaction.user.id, 15, {
                        type: 'vouch_reward',
                        note: `Vouch ${stars}★`,
                    });
                    bonusText = '\n🪙 حصلت على **+15 نقطة تفاعل** مكافأة لتقييمك!';
                } catch {}
            }

            return interaction.editReply({
                content: `✅ شكراً لتقييمك (${starStr})! تم نشر التقييم وحفظه في المتجر.${bonusText}`,
            });
        },
    });

    console.log('  └─ ⭐ Loaded Vouch / Reviews system (/vouch → Supabase)');
}
