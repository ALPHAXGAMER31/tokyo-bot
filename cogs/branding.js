import {
  Events,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} from 'discord.js';
import { GUILD_ID } from '../config.js';

const BRAND_TITLE = '🛰️ 𝐓𝐨𝐤𝐲𝐨 Control Hub';
const BRAND_STATS_ID = 'brand_stats';

// ── زر الإحصائيات السريعة ──
function statsRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(BRAND_STATS_ID)
      .setLabel('⚡ حالة البوت')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('🤖'),
  );
}

function isBranded(message) {
  if (!message?.guild || message.guild.id !== GUILD_ID || !message.embeds?.length) return false;
  return message.embeds.some((embed) => {
    const data = typeof embed.toJSON === 'function' ? embed.toJSON() : embed;
    return typeof data.title === 'string' && /(?:\u{0041}\u{004F}\s+Control\s+Hub|\u{1D49C}\u{1D4AF}\s+Control\s+Hub)/iu.test(data.title);
  });
}

async function attachStatsButton(message) {
  // نضيف زر الحالة تحت رسائل البانل اللي مفيهاش أزرار أصلًا
  if (message.components?.length) return false;
  try {
    await message.edit({
      embeds: message.embeds.map((e) => (typeof e.toJSON === 'function' ? e.toJSON() : e)),
      components: [statsRow()],
    });
    return true;
  } catch {
    return false;
  }
}

async function renameMessage(message) {
  if (!isBranded(message)) return false;
  let touched = false;
  const embeds = message.embeds.map((embed) => {
    const data = typeof embed.toJSON === 'function' ? embed.toJSON() : { ...embed };
    if (typeof data.title === 'string' && /(?:\u{0041}\u{004F}\s+Control\s+Hub|\u{1D49C}\u{1D4AF}\s+Control\s+Hub)/iu.test(data.title)) {
      data.title = BRAND_TITLE;
      touched = true;
    }
    return data;
  });
  if (!touched) return false;
  try {
    const payload = { embeds };
    if (!message.components?.length) payload.components = [statsRow()];
    await message.edit(payload);
    return true;
  } catch {
    return false;
  }
}

async function scan(client) {
  const guild = client.guilds.cache.get(GUILD_ID);
  if (!guild) return;
  let changed = 0;
  for (const channel of guild.channels.cache.values()) {
    if (!channel.isTextBased?.() || !channel.messages?.fetch) continue;
    try {
      const messages = await channel.messages.fetch({ limit: 100 });
      for (const message of messages.values()) {
        // الرسائل القديمة اللي فيها العنوان بس مفيهاش زر — نضيفه
        const tagged = isBranded(message) && !message.components?.length;
        if (await renameMessage(message)) changed += 1;
        else if (tagged && (await attachStatsButton(message))) changed += 1;
      }
    } catch {}
  }
  console.log(`✅ [Branding] title enforced as "${BRAND_TITLE}" (++${changed} message(s) touched)`);
}

function formatUptime(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} يوم ${h} ساعة`;
  if (h > 0) return `${h} ساعة ${m} دقيقة`;
  return `${m} دقيقة`;
}

async function handleStats(interaction, client) {
  const guild = client.guilds.cache.get(GUILD_ID);
  const embed = new EmbedBuilder()
    .setTitle('⚡ حالة البوت — إحصائيات')
    .setColor(0x8b5cf6)
    .addFields(
      { name: '📶 التأخير (Ping)', value: `${client.ws.ping}ms`, inline: true },
      { name: '⏱️ مدة التشغيل', value: formatUptime(client.uptime), inline: true },
      { name: '🖥️ السيرفرات', value: `${client.guilds.cache.size}`, inline: true },
      {
        name: '👥 الأعضاء',
        value: `${client.guilds.cache.reduce((a, g) => a + g.memberCount, 0)}`,
        inline: true,
      },
      {
        name: '🎙️ رومات الصوت',
        value: guild ? `${guild.channels.cache.filter((c) => c.isVoiceBased?.()).size}` : '—',
        inline: true,
      },
      {
        name: '📝 رومات النص',
        value: guild ? `${guild.channels.cache.filter((c) => c.isTextBased?.()).size}` : '—',
        inline: true,
      },
      {
        name: '✅ حالتي',
        value: `${{ online: '🟢 أونلاين', idle: '🌙 خامل', dnd: '⛔ مشغول', offline: '⚫ أوفل' }[client.user?.presence?.status] ?? '🟢 أونلاين'}`,
        inline: false,
      },
    )
    .setFooter({ text: `𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • ${client.user?.username ?? '𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋'}` })
    .setTimestamp();

  return interaction.reply({
    embeds: [embed],
    flags: MessageFlags.Ephemeral,
  });
}

export async function setup(client) {
  if (!GUILD_ID) {
    console.log('  ⏭️  [branding] skipped (GUILD_ID غير معرّف في .env — الوحده دي خاصة بسيرفر محدد)');
    return;
  }
  client.on(Events.MessageCreate, (message) => {
    if (message.author.id !== client.user.id) return; // رسائل البوت فقط (البانيلات القديمة) — تصفية سريعة قبل أي معالجة
    renameMessage(message);
  });

  client.on(Events.InteractionCreate, (interaction) => {
    if (!interaction.isButton?.()) return;
    if (interaction.customId !== BRAND_STATS_ID) return;
    handleStats(interaction, client).catch((err) => {
      console.error('[branding] stats handler error:', err.message);
    });
  });

  if (client.isReady()) setTimeout(() => scan(client), 1200);
  else client.once(Events.ClientReady, () => setTimeout(() => scan(client), 1200));
}