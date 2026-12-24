import { EmbedBuilder, Events } from 'discord.js';
import { openDb } from '../lib/db-common.js';
import { join } from 'node:path';
import { ensureDataDir } from '../lib/data-dir.js';
import { incrementMetric } from '../lib/metrics.js';
import { styledLog, LOG_COLOR } from '../lib/logstyle.js';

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
        const created = member.user?.createdTimestamp
            ? `<t:${Math.floor(member.user.createdTimestamp / 1000)}:F>`
            : '—';
        const embed = styledLog({
            color: LOG_COLOR.success,
            title: 'انضمام عضو',
            fields: [
                { name: 'العضو', value: `<@${member.id}> · \`${member.id}\`` },
                { name: 'إنشاء الحساب', value: created },
            ],
            thumbnail: member.user?.displayAvatarURL?.(),
        });
        await send(member.guild, embed);
    });

    // عضو غادر
    client.on(Events.GuildMemberRemove, async (member) => {
        incrementMetric('member_leaves', member.guild?.id);
        if (!dedupe(`leave:${member.id}`)) return;
        const fields = [
            { name: 'العضو', value: `<@${member.id}> · \`${member.id}\`` },
        ];
        if (member.joinedTimestamp) {
            fields.push({ name: 'وقت الانضمام', value: `<t:${Math.floor(member.joinedTimestamp / 1000)}:F>` });
        }
        if (member.user?.createdTimestamp) {
            fields.push({ name: 'إنشاء الحساب', value: `<t:${Math.floor(member.user.createdTimestamp / 1000)}:F>` });
        }
        const embed = styledLog({
            color: LOG_COLOR.danger,
            title: 'مغادرة عضو',
            fields,
            thumbnail: member.user?.displayAvatarURL?.(),
        });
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
