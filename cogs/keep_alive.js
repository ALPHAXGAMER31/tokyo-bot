import { ChannelType, EmbedBuilder } from 'discord.js';

export async function setup(client) {
    const HEARTBEAT_CHANNEL_ID = process.env.HEARTBEAT_CHANNEL_ID;

    if (!HEARTBEAT_CHANNEL_ID || HEARTBEAT_CHANNEL_ID === 'YOUR_CHANNEL_ID_HERE') {
        console.log('  ⏭️  [Module] Keep-Alive → skipped (no channel ID)');
        return;
    }

    console.log('  🚀 [Module] Keep-Alive System Loaded.');

    const sendHeartbeat = async () => {
        try {
            const channel = await client.channels.fetch(HEARTBEAT_CHANNEL_ID).catch(() => null);
            if (channel && channel.type === ChannelType.GuildText) {
                const now = new Date();
                const bootTs = Math.floor((Date.now() - process.uptime() * 1000) / 1000);
                const embed = new EmbedBuilder()
                    .setTitle('📡 سجل النبض — 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋')
                    .setDescription(
                        'النظام شغال والحمد لله ✅\n' +
                        `🕒 آخر نبضة: <t:${Math.floor(now.getTime() / 1000)}:F>\n` +
                        `⏱️ شغال منذ: <t:${bootTs}:R>\n` +
                        `📶 Ping: **${client.ws?.ping ?? 0}ms**\n` +
                        `👥 السيرفرات: **${client.guilds.cache.size}**\n` +
                        `💾 الذاكرة: **${Math.round(process.memoryUsage().rss / 1048576)}MB**\n` +
                        `📊 أنظمة محمّلة: **${client.slashCommands?.size ?? 0}**`
                    )
                    .setColor(0x22c55e)
                    .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • Keep Alive' })
                    .setTimestamp();
                await channel.send({ embeds: [embed] });
                console.log('  ✅ Heartbeat sent successfully.');
            }
        } catch (error) {
            console.error('  ❌ Failed to send heartbeat:', error.message);
        }
    };

    // الفترة قابلة للتعديل عبر HEARTBEAT_INTERVAL_HOURS (الافتراضي: 24 ساعة)
    const intervalHours = Number(process.env.HEARTBEAT_INTERVAL_HOURS) || 24;
    const INTERVAL = intervalHours * 60 * 60 * 1000;
    setInterval(sendHeartbeat, INTERVAL).unref();
}