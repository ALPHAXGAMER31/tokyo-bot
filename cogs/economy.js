// ═══════════════════════════════════════════════════════════════
//  💰  Economy Cog — نظام نقاط 𝐓𝐨𝐤𝐲𝐨 (عملة، يومية، متجر، لعبة)
//
//   - كسب تلقائي: 1..3 🪙 لكل رسالة (بمهلة 30 ثانية بين الرسايل)
//   - /tokyo → زر «نقاطي»: رصيدي · اليومية · تحويل · المتجر · شراء
//                         · لعبة العملة · الأغنى
//   - /tokyo-admin → «النقاط والاقتصاد»: إضافة/حذف منتج · منح نقاط
//
//   كل الأوامر داخلية (client.slashCommands) — مش بتترفع لديسكورد.
//   منطق الأرقام في lib/economy.js والتخزين في lib/economy-db.js.
// ═══════════════════════════════════════════════════════════════

import {
    SlashCommandBuilder,
    EmbedBuilder,
    PermissionFlagsBits,
    MessageFlags,
} from 'discord.js';
import { join } from 'node:path';
import { openDb } from '../lib/db-common.js';
import { ensureDataDir } from '../lib/data-dir.js';
import {
    CURRENCY,
    formatCoins,
    coinGainForMessage,
    BET_MIN,
    BET_MAX,
    coinSideLabel,
    normalizeCoinSide,
} from '../lib/economy.js';
import {
    initEconomySchema,
    getAccount,
    addCoins,
    awardMessageCoins,
    dailyPreview,
    claimDaily,
    transferCoins,
    listShop,
    getShopItem,
    addShopItem,
    removeShopItem,
    buyShopItem,
    gambleCoinflip,
    getTopBalances,
    getCoinRank,
} from '../lib/economy-db.js';

const COLOR = 0xf0b232;
const BRAND_FOOTER = '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • Economy';

function ephemeral(payload) {
    return { ...payload, flags: MessageFlags.Ephemeral };
}

function isGuildAdmin(interaction) {
    const perms = interaction.memberPermissions ?? interaction.member?.permissions;
    try {
        return !!perms?.has?.(PermissionFlagsBits.Administrator);
    } catch {
        return false;
    }
}

function walletEmbed(user, acc, rank) {
    const streak = acc.daily_streak > 0 ? `🔥 ${acc.daily_streak} يوم` : '—';
    return new EmbedBuilder()
        .setAuthor({ name: `💰 محفظة ${user.username}`, iconURL: user.displayAvatarURL?.() })
        .setColor(COLOR)
        .addFields(
            { name: '💵 الرصيد', value: formatCoins(acc.coins), inline: true },
            { name: '🏅 الترتيب', value: rank ? `#${rank}` : '—', inline: true },
            { name: '🔥 سلسلة اليومية', value: streak, inline: true },
            { name: '📈 إجمالي اللي كسبته', value: formatCoins(acc.total_earned), inline: true },
            { name: '🎲 الألعاب', value: `${acc.games_played} لعبة · ${acc.games_won} فوز`, inline: true },
        )
        .setFooter({ text: BRAND_FOOTER })
        .setTimestamp();
}

export function setup(client) {
    const dataDir = ensureDataDir();
    const db = openDb(join(dataDir, 'economy.db'));
    initEconomySchema(db);

    // ── كسب تلقائي من الرسائل ──
    client.on('messageCreate', (message) => {
        try {
            if (!message?.guild || !message.author || message.author.bot || message.system) return;
            const content = message.content ?? '';
            if (!content || content.startsWith('/') || content.startsWith('!')) return;
            const gain = coinGainForMessage(content);
            if (gain <= 0) return;
            awardMessageCoins(db, message.guild.id, message.author.id, gain);
        } catch { /* مفيش داعي نوقّع البوت عشان نقطة */ }
    });

    const commands = [
        // ── /eco — رصيدي ──
        {
            data: new SlashCommandBuilder()
                .setName('eco')
                .setDescription('رصيدك من نقاط 𝐓𝐨𝐤𝐲𝐨'),
            async execute(interaction) {
                const guildId = interaction.guild?.id;
                const user = interaction.user;
                if (!guildId || !user) return;
                const acc = getAccount(db, guildId, user.id);
                const rank = getCoinRank(db, guildId, user.id);
                return interaction.reply(ephemeral({ embeds: [walletEmbed(user, acc, rank)] }));
            },
        },
        // ── /eco-daily — اليومية ──
        {
            data: new SlashCommandBuilder()
                .setName('eco-daily')
                .setDescription('استلم مكافأة اليوم'),
            async execute(interaction) {
                const guildId = interaction.guild?.id;
                const user = interaction.user;
                if (!guildId || !user) return;
                const res = claimDaily(db, guildId, user.id);
                if (!res.claimed) {
                    return interaction.reply(ephemeral({
                        content: `⏳ استلمت مكافأة اليوم بالفعل — استلم تاني <t:${Math.floor(res.nextAt / 1000)}:R>.\n🔥 سلسلتك الحالية: **${res.streak}** يوم.`,
                    }));
                }
                const embed = new EmbedBuilder()
                    .setTitle('🎁 مكافأة اليوم')
                    .setColor(COLOR)
                    .setDescription(
                        `استلمت **${formatCoins(res.amount)}**!\n` +
                        `🔥 سلسلتك: **${res.streak}** يوم — كمّل كل يوم عشان تاخد بونص أكبر.`,
                    )
                    .addFields({ name: '💵 رصيدك الآن', value: formatCoins(res.balance), inline: true })
                    .setFooter({ text: BRAND_FOOTER })
                    .setTimestamp();
                return interaction.reply(ephemeral({ embeds: [embed] }));
            },
        },
        // ── /eco-pay — تحويل نقاط ──
        {
            data: new SlashCommandBuilder()
                .setName('eco-pay')
                .setDescription('حوّل نقاط لعضو تاني')
                .addUserOption(o => o.setName('user').setDescription('العضو اللي هيستلم').setRequired(true))
                .addIntegerOption(o => o.setName('amount').setDescription('المبلغ').setRequired(true)),
            async execute(interaction) {
                const guildId = interaction.guild?.id;
                const from = interaction.user;
                const target = interaction.options.getUser('user');
                const amount = interaction.options.getInteger('amount');
                if (!guildId || !from || !target) return;
                const res = transferCoins(db, guildId, from.id, target.id, amount);
                if (!res.ok) return interaction.reply(ephemeral({ content: `❌ ${res.error}` }));
                const embed = new EmbedBuilder()
                    .setTitle('💸 تم التحويل')
                    .setColor(COLOR)
                    .setDescription(`حوّلت **${formatCoins(res.amount)}** لـ ${target}.`)
                    .addFields({ name: '💵 رصيدك الآن', value: formatCoins(res.balance), inline: true })
                    .setFooter({ text: BRAND_FOOTER })
                    .setTimestamp();
                return interaction.reply(ephemeral({ embeds: [embed] }));
            },
        },
        // ── /eco-shop — المتجر ──
        {
            data: new SlashCommandBuilder()
                .setName('eco-shop')
                .setDescription('متجر المنتجات والرتب'),
            async execute(interaction) {
                const guildId = interaction.guild?.id;
                if (!guildId) return;
                const items = listShop(db, guildId);
                const embed = new EmbedBuilder()
                    .setTitle('🛒 المتجر')
                    .setColor(COLOR)
                    .setFooter({ text: BRAND_FOOTER })
                    .setTimestamp();
                if (!items.length) {
                    embed.setDescription('المتجر فاضي حالياً — الإدارة تقدر تضيف منتجات من `/tokyo-admin` → **النقاط والاقتصاد**.');
                } else {
                    embed.setDescription(
                        items.slice(0, 15).map((it) => {
                            const role = it.role_id ? ` — <@&${it.role_id}>` : '';
                            const desc = it.description ? `\n> ${it.description}` : '';
                            return `**#${it.id}** · ${it.name} — **${formatCoins(it.price)}**${role}${desc}`;
                        }).join('\n') +
                        '\n\n🛍️ للشراء اضغط زر **شراء** أو اكتب رقم المنتج.',
                    );
                }
                return interaction.reply(ephemeral({ embeds: [embed] }));
            },
        },
        // ── /eco-buy — شراء منتج ──
        {
            data: new SlashCommandBuilder()
                .setName('eco-buy')
                .setDescription('اشترِ منتج من المتجر برقمه')
                .addIntegerOption(o => o.setName('item').setDescription('رقم المنتج').setRequired(true)),
            async execute(interaction) {
                const guildId = interaction.guild?.id;
                const user = interaction.user;
                const itemId = interaction.options.getInteger('item');
                if (!guildId || !user) return;

                const item = getShopItem(db, guildId, itemId);
                if (!item) return interaction.reply(ephemeral({ content: '❌ المنتج مش موجود — شوف رقمه من المتجر.' }));

                let role = null;
                if (item.role_id) {
                    role = interaction.guild.roles.cache.get(item.role_id)
                        ?? await interaction.guild.roles.fetch(item.role_id).catch(() => null);
                    if (!role) {
                        return interaction.reply(ephemeral({ content: '❌ الرتبة المرتبطة بالمنتج مش موجودة في السيرفر — كلّم الإدارة.' }));
                    }
                    const me = interaction.guild.members.me;
                    if (role.managed || role.position >= (me?.roles?.highest?.position ?? 0)) {
                        return interaction.reply(ephemeral({ content: '❌ مش قادر أدي الرتبة دي (ترتيبها أعلى من رتبتي) — كلّم الإدارة.' }));
                    }
                }

                const res = buyShopItem(db, guildId, user.id, itemId);
                if (!res.ok) return interaction.reply(ephemeral({ content: `❌ ${res.error}` }));

                if (role) {
                    const member = interaction.member ?? await interaction.guild.members.fetch(user.id).catch(() => null);
                    if (member?.roles?.cache?.has?.(role.id)) {
                        addCoins(db, guildId, user.id, item.price, { type: 'refund', note: 'already has role' });
                        return interaction.reply(ephemeral({ content: `ℹ️ عندك الرتبة **${role.name}** بالفعل — رجّعتلك ${formatCoins(item.price)}.` }));
                    }
                    try {
                        await member.roles.add(role, `Economy purchase #${item.id}`);
                    } catch {
                        addCoins(db, guildId, user.id, item.price, { type: 'refund', note: 'role assign failed' });
                        return interaction.reply(ephemeral({ content: '❌ فشل إسناد الرتبة — رجّعتلك النقاط كاملة.' }));
                    }
                }

                const embed = new EmbedBuilder()
                    .setTitle('🛍️ تم الشراء')
                    .setColor(0x57f287)
                    .setDescription(`اشتريت **${item.name}**${role ? ` وحصلت على رتبة **${role.name}**` : ''}!`)
                    .addFields({ name: '💵 رصيدك الآن', value: formatCoins(res.balance), inline: true })
                    .setFooter({ text: BRAND_FOOTER })
                    .setTimestamp();
                return interaction.reply(ephemeral({ embeds: [embed] }));
            },
        },
        // ── /eco-coinflip — لعبة العملة ──
        {
            data: new SlashCommandBuilder()
                .setName('eco-coinflip')
                .setDescription('لعبة العملة — راهن على شعار أو كتابة')
                .addIntegerOption(o => o.setName('amount').setDescription('الرهان').setRequired(true))
                .addStringOption(o => o.setName('choice').setDescription('heads أو tails').setRequired(true)),
            async execute(interaction) {
                const guildId = interaction.guild?.id;
                const user = interaction.user;
                const bet = interaction.options.getInteger('amount');
                const choice = interaction.options.getString('choice');
                if (!guildId || !user) return;

                if (!normalizeCoinSide(choice)) {
                    return interaction.reply(ephemeral({ content: '❌ الاختيار لازم يكون **heads** أو **tails** (أو شعار / كتابة).' }));
                }

                const flip = Math.random() < 0.5 ? 'heads' : 'tails';
                const res = gambleCoinflip(db, guildId, user.id, bet, choice, flip);
                if (!res.ok) return interaction.reply(ephemeral({ content: `❌ ${res.error}` }));

                const embed = new EmbedBuilder()
                    .setTitle(res.won ? '🎉 كسبت!' : '😢 خسرت')
                    .setColor(res.won ? 0x57f287 : 0xed4245)
                    .setDescription(
                        `🪙 العملة طلعت **${coinSideLabel(res.flip)}** — إنت اخترت **${coinSideLabel(res.choice ?? choice)}**.\n` +
                        (res.won ? `كسبت **${formatCoins(res.payout)}**!` : `خسرت **${formatCoins(res.bet)}**.`),
                    )
                    .addFields({ name: '💵 رصيدك الآن', value: formatCoins(res.balance), inline: true })
                    .setFooter({ text: `${BRAND_FOOTER} • الرهان ${BET_MIN}–${BET_MAX}` })
                    .setTimestamp();
                return interaction.reply(ephemeral({ embeds: [embed] }));
            },
        },
        // ── /eco-top — الأغنى ──
        {
            data: new SlashCommandBuilder()
                .setName('eco-top')
                .setDescription('أغنى أعضاء السيرفر بالنقاط'),
            async execute(interaction) {
                const guildId = interaction.guild?.id;
                if (!guildId) return;
                const top = getTopBalances(db, guildId, 10);
                const myRank = getCoinRank(db, guildId, interaction.user.id);
                const acc = getAccount(db, guildId, interaction.user.id);
                const lines = top.length
                    ? top.map((r, i) => {
                        const medal = ['🥇', '🥈', '🥉'][i] ?? `#${i + 1}`;
                        return `${medal} <@${r.user_id}> — **${formatCoins(r.coins)}**`;
                    }).join('\n')
                    : 'مفيش حد كسب نقاط لسه — اتكلم في الشات وابدأ!';

                const embed = new EmbedBuilder()
                    .setTitle('🏆 أغنى الأعضاء')
                    .setColor(COLOR)
                    .setDescription(lines)
                    .addFields({
                        name: '💵 حسابك',
                        value: `${formatCoins(acc.coins)}${myRank ? ` · ترتيبك #${myRank}` : ''}`,
                        inline: true,
                    })
                    .setFooter({ text: BRAND_FOOTER })
                    .setTimestamp();
                return interaction.reply(ephemeral({ embeds: [embed] }));
            },
        },
        // ── إدارة: إضافة منتج ──
        {
            data: new SlashCommandBuilder()
                .setName('eco-shop-add')
                .setDescription('إضافة منتج للمتجر (Admin)')
                .addStringOption(o => o.setName('name').setDescription('اسم المنتج').setRequired(true))
                .addIntegerOption(o => o.setName('price').setDescription('السعر').setRequired(true))
                .addStringOption(o => o.setName('role').setDescription('ID الرتبة (اختياري)').setRequired(false))
                .addStringOption(o => o.setName('description').setDescription('وصف (اختياري)').setRequired(false))
                .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
            async execute(interaction) {
                if (!isGuildAdmin(interaction)) {
                    return interaction.reply(ephemeral({ content: '❌ ده للأدمن فقط.' }));
                }
                const guildId = interaction.guild?.id;
                const name = interaction.options.getString('name') ?? '';
                const price = interaction.options.getInteger('price');
                const roleRaw = (interaction.options.getString('role') ?? '').replace(/[<@&>]/g, '').trim();
                const description = interaction.options.getString('description') ?? '';

                let roleId = null;
                if (roleRaw) {
                    if (!/^\d{15,21}$/.test(roleRaw)) {
                        return interaction.reply(ephemeral({ content: '❌ ID الرتبة غير صحيح.' }));
                    }
                    const role = interaction.guild.roles.cache.get(roleRaw)
                        ?? await interaction.guild.roles.fetch(roleRaw).catch(() => null);
                    if (!role) return interaction.reply(ephemeral({ content: '❌ الرتبة مش موجودة في السيرفر.' }));
                    roleId = role.id;
                }

                const res = addShopItem(db, guildId, { name, price, roleId, description });
                if (!res.ok) return interaction.reply(ephemeral({ content: `❌ ${res.error}` }));
                return interaction.reply(ephemeral({
                    content: `✅ اتضاف المنتج **#${res.id}** — ${name} بسعر ${formatCoins(price)}${roleId ? ` ورتبة <@&${roleId}>` : ''}.`,
                }));
            },
        },
        // ── إدارة: حذف منتج ──
        {
            data: new SlashCommandBuilder()
                .setName('eco-shop-remove')
                .setDescription('حذف منتج من المتجر (Admin)')
                .addIntegerOption(o => o.setName('item').setDescription('رقم المنتج').setRequired(true))
                .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
            async execute(interaction) {
                if (!isGuildAdmin(interaction)) {
                    return interaction.reply(ephemeral({ content: '❌ ده للأدمن فقط.' }));
                }
                const guildId = interaction.guild?.id;
                const id = interaction.options.getInteger('item');
                const res = removeShopItem(db, guildId, id);
                return interaction.reply(ephemeral({
                    content: res.ok ? `✅ اتحذف المنتج **#${id}**.` : `❌ مفيش منتج بالرقم **#${id}**.`,
                }));
            },
        },
        // ── إدارة: منح نقاط ──
        {
            data: new SlashCommandBuilder()
                .setName('eco-give')
                .setDescription('منح نقاط لعضو (Admin)')
                .addUserOption(o => o.setName('user').setDescription('العضو').setRequired(true))
                .addIntegerOption(o => o.setName('amount').setDescription('الكمية').setRequired(true))
                .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
            async execute(interaction) {
                if (!isGuildAdmin(interaction)) {
                    return interaction.reply(ephemeral({ content: '❌ ده للأدمن فقط.' }));
                }
                const guildId = interaction.guild?.id;
                const target = interaction.options.getUser('user');
                const amount = interaction.options.getInteger('amount');
                if (!guildId || !target) return;
                if (!Number.isInteger(amount) || amount === 0) {
                    return interaction.reply(ephemeral({ content: '❌ الكمية لازم تكون رقم صحيح.' }));
                }
                const acc = addCoins(db, guildId, target.id, amount, {
                    type: 'admin-grant',
                    note: `by ${interaction.user?.id ?? 'admin'}`,
                });
                return interaction.reply(ephemeral({
                    content: `✅ ${amount > 0 ? 'منحت' : 'خصمت'} **${formatCoins(Math.abs(amount))}** ${amount > 0 ? 'لـ' : 'من'} ${target} — رصيده الآن ${formatCoins(acc.coins)}.`,
                }));
            },
        },
    ];

    for (const cmd of commands) {
        client.slashCommands.set(cmd.data.name, cmd);
    }

    // ── عرض اليومية (للاختبارات/الأدوات) ──
    client.economy = {
        db,
        preview: (guildId, userId) => dailyPreview(db, guildId, userId),
        balance: (guildId, userId) => getAccount(db, guildId, userId).coins,
    };

    console.log(`  └─ 💰 Economy ready (${CURRENCY})`);
}

export { CURRENCY };
