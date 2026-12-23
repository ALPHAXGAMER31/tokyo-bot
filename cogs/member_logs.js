import { EmbedBuilder, Events } from 'discord.js';
import { openDb } from '../lib/db-common.js';
import { join } from 'node:path';
import { ensureDataDir } from '../lib/data-dir.js';
import { incrementMetric } from '../lib/metrics.js';

const dataDir = ensureDataDir();
const LOG_CHANNEL_ID = String(process.env.MEMBER_LOG_CHANNEL_ID || process.env.SECURITY_LOG_CHANNEL_ID || '').trim();

const _recent = new Map();
function dedupe(key) {
    const now = Date.now();
    const last = _recent.get(key);
    if (last && now - last < 2000) return false;
    _recent.set(key, now);
    if (_recent.size > 5000) {
        for (const [k, v] of _recent) { if (now - v > 5000) _recent.delete(k); }
    }
    return true;
}

function getLogChannel(guild) {
    if (!LOG_CHANNEL_ID) return null;
    return guild.channels.cache.get(LOG_CHANNEL_ID) || null;
}

async function send(guild, embed) {
    const ch = getLogChannel(guild);
    if (!ch?.isTextBased?.()) return;
    await ch.send({ embeds: [embed] }).catch(() => {});
}

export function setup(client) {
    // عضو انضم
    client.on(Events.GuildMemberAdd, async (member) => {
        incrementMetric('member_joins', member.guild?.id);
        if (!dedupe(`join:${member.id}`)) return;
        const embed = new EmbedBuilder()
            .setTitle('📥 عضو انضم')
            .setColor(0x22c55e)
            .setDescription(`${member} (\`${member.id}\`) انضم إلى السيرفر`)
            .setTimestamp();
        await send(member.guild, embed);
    });

    // عضو غادر
    client.on(Events.GuildMemberRemove, async (member) => {
        incrementMetric('member_leaves', member.guild?.id);
        if (!dedupe(`leave:${member.id}`)) return;
        const embed = new EmbedBuilder()
            .setTitle('📤 عضو غادر')
            .setColor(0xef4444)
            .setDescription(`${member.user?.tag ?? member.id} (\`${member.id}\`) غادر السيرفر`)
            .setTimestamp();
        await send(member.guild, embed);
    });

    // تغييرات الصوت
    client.on(Events.VoiceStateUpdate, async (oldState, newState) => {
        const member = newState.member || oldState.member;
        if (!member || member.user?.bot) return;
        const guild = newState.guild || oldState.guild;
        if (!guild) return;

        // دخول/خروج/انتقال بين القنوات
        if (oldState.channelId !== newState.channelId) {
            incrementMetric('voice_changes', guild.id);
            if (!oldState.channelId && newState.channelId) {
                if (dedupe(`voice:${member.id}:${oldState.channelId}:${newState.channelId}`)) {
                    const embed = new EmbedBuilder()
                        .setTitle('🔊 دخل قناة صوتية')
                        .setColor(0x3b82f6)
                        .setDescription(`${member} دخل <#${newState.channelId}>`)
                        .setTimestamp();
                    await send(guild, embed);
                }
            } else if (oldState.channelId && !newState.channelId) {
                if (dedupe(`voice:${member.id}:${oldState.channelId}:${newState.channelId}`)) {
                    const embed = new EmbedBuilder()
                        .setTitle('🔇 غادر القناة الصوتية')
                        .setColor(0x6b7280)
                        .setDescription(`${member} غادر <#${oldState.channelId}>`)
                        .setTimestamp();
                    await send(guild, embed);
                }
            } else if (oldState.channelId && newState.channelId && oldState.channelId !== newState.channelId) {
                if (dedupe(`voice:${member.id}:${oldState.channelId}:${newState.channelId}`)) {
                    const embed = new EmbedBuilder()
                        .setTitle('🔁 انتقل بين قنوات صوتية')
                        .setColor(0x8b5cf6)
                        .setDescription(`${member} من <#${oldState.channelId}> إلى <#${newState.channelId}>`)
                        .setTimestamp();
                    await send(guild, embed);
                }
            }
        }

        // Mute / Deafen
        if (oldState.selfMute !== newState.selfMute || oldState.serverMute !== newState.serverMute) {
            const muted = newState.selfMute || newState.serverMute;
            if (dedupe(`mute:${member.id}:${muted}`)) {
                const embed = new EmbedBuilder()
                    .setTitle(muted ? '🔇 كتم (Mute)' : '🔊 إلغاء كتم')
                    .setColor(muted ? 0xef4444 : 0x22c55e)
                    .setDescription(`${member} ${muted ? 'تم كتمه' : 'أُلغي كتمه'} في <#${newState.channelId || oldState.channelId}>`)
                    .setTimestamp();
                await send(guild, embed);
            }
        }
        if (oldState.selfDeaf !== newState.selfDeaf || oldState.serverDeaf !== newState.serverDeaf) {
            const deaf = newState.selfDeaf || newState.serverDeaf;
            if (dedupe(`deaf:${member.id}:${deaf}`)) {
                const embed = new EmbedBuilder()
                    .setTitle(deaf ? '🔇 أصم (Deafen)' : '🔊 إلغاء أصم')
                    .setColor(deaf ? 0xef4444 : 0x22c55e)
                    .setDescription(`${member} ${deaf ? 'تم إصماته' : 'أُلغي إصماته'} في <#${newState.channelId || oldState.channelId}>`)
                    .setTimestamp();
                await send(guild, embed);
            }
        }
    });

    console.log('  member_logs loaded');
}
