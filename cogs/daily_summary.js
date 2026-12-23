import { EmbedBuilder } from 'discord.js';
import { getMetrics, resetMetrics, getAllGuildMetrics } from '../lib/metrics.js';

export async function buildDailySummary(client) {
    const global = getMetrics('global');
    const guilds = getAllGuildMetrics();
    const lines = [
        `📥 انضمامات: ${global.member_joins ?? 0}`,
        `📤 مغادرات: ${global.member_leaves ?? 0}`,
        `🔊 تغييرات صوت: ${global.voice_changes ?? 0}`,
        `🤖 استدعاءات AI: ${global.ai_calls ?? 0}`,
    ];
    const guildLines = Object.entries(guilds)
        .filter(([k]) => k !== 'global')
        .map(([g, m]) => `• ${g}: +${m.member_joins ?? 0}/-${m.member_leaves ?? 0} · AI ${m.ai_calls ?? 0}`);
    return { global, guilds, lines, guildLines };
}

export async function sendDailySummary(client) {
    const summary = await buildDailySummary(client);
    const embed = new EmbedBuilder()
        .setTitle('📊 التقرير اليومي')
        .setColor(0x3b82f6)
        .setDescription(summary.lines.join('\n'))
        .addFields(summary.guildLines.length ? [{ name: 'حسب السيرفر', value: summary.guildLines.join('\n').slice(0, 1024) }] : [])
        .setTimestamp();
    for (const ownerId of client.ownerIds ?? []) {
        try {
            const user = await client.users.fetch(ownerId);
            const dm = await user.createDM();
            await dm.send({ embeds: [embed] });
        } catch { /* ignore */ }
    }
    resetMetrics();
    return summary;
}

export function setup(client) {
    setInterval(() => { sendDailySummary(client).catch(() => {}); }, 24 * 60 * 60 * 1000).unref();
    console.log('  daily_summary loaded');
}
