// ═══════════════════════════════════════════════════════════════
//  📊  Stats helpers — pure functions, no Discord coupling
//
// Anything that talks to discord.js lives in the cog; everything
// here is testable in plain Node.
// ═══════════════════════════════════════════════════════════════

import { EmbedBuilder } from 'discord.js';
import { BRAND_NAME, BRAND_COLOR } from './hub.js';

// ── Formatters ──

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

export function formatBytes(bytes) {
    let value = Number(bytes) || 0;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < SIZE_UNITS.length - 1) {
        value /= 1024;
        unitIndex++;
    }
    return `${value.toFixed(1)} ${SIZE_UNITS[unitIndex]}`;
}

export function formatDuration(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;

    const parts = [];
    if (days > 0)    parts.push(`${days} يوم`);
    if (hours > 0)   parts.push(`${hours} ساعة`);
    if (minutes > 0) parts.push(`${minutes} دقيقة`);
    if (secs > 0 || parts.length === 0) parts.push(`${secs} ثانية`);
    return parts.join(' و ');
}

export function formatPercent(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '0.0%';
    const clamped = Math.max(0, Math.min(100, n));
    return `${clamped.toFixed(1)}%`;
}

// ── CPU usage summary ──
//
// process.cpuUsage() returns cumulative microseconds. We diff two
// snapshots taken at least a few ms apart and divide by elapsed
// wall-clock time × number of cores.

let previousCpu = null;
let previousHrTime = null;

export function cpuUsageSummary(cores = 1) {
    const now = process.hrtime.bigint();
    const cpu = process.cpuUsage();

    if (!previousCpu || !previousHrTime) {
        previousCpu = cpu;
        previousHrTime = now;
        return { percent: 0, cores };
    }

    const userDelta  = cpu.user  - previousCpu.user;   // µs
    const sysDelta   = cpu.system - previousCpu.system; // µs
    const elapsedNs  = Number(now - previousHrTime);   // ns
    const elapsedUs  = elapsedNs / 1000;

    const totalUs = userDelta + sysDelta;
    const percent = elapsedUs > 0
        ? Math.min(100, (totalUs / (elapsedUs * cores)) * 100)
        : 0;

    previousCpu = cpu;
    previousHrTime = now;

    return { percent, cores };
}

// ── Memory summary ──

export function memorySummary(proc = process) {
    const mu = proc.memoryUsage();
    const heapUsedMb = mu.heapUsed  / 1024 / 1024;
    const heapTotalMb = mu.heapTotal / 1024 / 1024;
    const rssMb       = mu.rss       / 1024 / 1024;
    const externalMb  = (mu.external ?? 0) / 1024 / 1024;
    const percentOfTotal = heapTotalMb > 0 ? (heapUsedMb / heapTotalMb) * 100 : 0;
    return {
        heapUsedMb,
        heapTotalMb,
        rssMb,
        externalMb,
        percentOfTotal,
        uptimeSec: proc.uptime?.() ?? 0,
    };
}

// ── Summarize bot-wide state from injected deps ──

export function summarizeBot(deps) {
    const {
        client, process: proc = process,
        nodeVersion = process.version,
        discordVersion = 'unknown',
        cpuCores = 1,
    } = deps;

    const mem = memorySummary(proc);
    const cpu = cpuUsageSummary(cpuCores);

    return {
        guilds:           client.guilds?.cache?.size ?? 0,
        users:            client.users?.cache?.size ?? 0,
        ping:             Math.round(client.ws?.ping ?? 0),
        uptimeSec:        Math.floor(proc.uptime?.() ?? 0),
        heapUsedMb:       Math.round(mem.heapUsedMb),
        heapTotalMb:      Math.round(mem.heapTotalMb),
        rssMb:            Math.round(mem.rssMb),
        externalMb:       Math.round(mem.externalMb),
        heapPercent:      mem.percentOfTotal,
        cpuPercent:       cpu.percent,
        cpuCores,
        commandCount:     client.commands?.size ?? 0,
        slashCommandCount: client.slashCommands?.size ?? 0,
        nodeVersion,
        discordVersion,
    };
}

// ── Summarize a guild from injected deps ──

export function summarizeGuild(guildData) {
    const {
        channels, roles, emojis,
        memberCount = 0, humanCount = 0, botCount = 0,
        boostLevel = 0, boostCount = 0,
        createdAt = null, ownerId = null,
    } = guildData;

    const channelCounts = { text: 0, voice: 0, category: 0, stage: 0, forum: 0, other: 0 };
    const list = channels?.cache ? [...channels.cache.values()] : (channels ?? []);
    for (const ch of list) {
        switch (ch.type) {
            case 0:  channelCounts.text++;     break;
            case 2:  channelCounts.voice++;    break;
            case 4:  channelCounts.category++; break;
            case 13: channelCounts.stage++;    break;
            case 15: channelCounts.forum++;    break;
            default: channelCounts.other++;    break;
        }
    }

    return {
        textChannels:    channelCounts.text,
        voiceChannels:   channelCounts.voice,
        categories:      channelCounts.category,
        stageChannels:   channelCounts.stage,
        forumChannels:   channelCounts.forum,
        otherChannels:   channelCounts.other,
        totalChannels:   list.length,
        roles:           roles?.cache?.size ?? (Array.isArray(roles) ? roles.length : 0),
        emojis:          emojis?.cache?.size ?? (Array.isArray(emojis) ? emojis.length : 0),
        members:         memberCount,
        humans:          humanCount,
        bots:            botCount,
        boostLevel,
        boostCount,
        createdAt,
        ownerId,
    };
}

// ── Embed builders ──

export function buildBotStatsEmbed(summary) {
    return new EmbedBuilder()
        .setTitle('📊 إحصائيات البوت')
        .setColor(0x8b5cf6)
        .setDescription(
            `يعمل منذ **${formatDuration(summary.uptimeSec)}** على ${summary.guilds} سيرفر.`
        )
        .addFields(
            { name: '🏓 Ping',        value: `${summary.ping} ms`,                inline: true },
            { name: '⏱️ Uptime',      value: formatDuration(summary.uptimeSec),   inline: true },
            { name: '📦 RAM (Heap)',   value: `${summary.heapUsedMb} / ${summary.heapTotalMb} MB`, inline: true },
            { name: '💾 RAM (RSS)',    value: `${summary.rssMb} MB`,               inline: true },
            { name: '🧠 CPU',          value: formatPercent(summary.cpuPercent),  inline: true },
            { name: '🖥️ سيرفرات',     value: `${summary.guilds}`,                 inline: true },
            { name: '👥 مستخدمون (كاش)', value: `${summary.users}`,                inline: true },
            { name: '⚙️ أوامر',       value: `prefix: ${summary.commandCount}, slash: ${summary.slashCommandCount}`, inline: true },
            { name: '📚 Node.js',      value: summary.nodeVersion,                inline: true },
            { name: '🤖 discord.js',   value: `v${summary.discordVersion}`,       inline: true },
            { name: '🔧 CPU cores',    value: `${summary.cpuCores}`,               inline: true },
        )
        .setTimestamp();
}

export function buildGuildStatsEmbed(data) {
    const {
        guildName, guildId,
        members, humans, bots,
        textChannels, voiceChannels, categories,
        stageChannels = 0, forumChannels = 0,
        roles, emojis,
        boostLevel, boostCount,
        createdAt, ownerId,
    } = data;

    const createdStr = createdAt
        ? `<t:${Math.floor(new Date(createdAt).getTime() / 1000)}:R>`
        : '—';

    return new EmbedBuilder()
        .setTitle(`🏠 ${guildName}`)
        .setDescription(`معلومات وإحصائيات السيرفر (id: \`${guildId}\`)`)
        .setColor(0x22c55e)
        .addFields(
            { name: '👥 الأعضاء',         value: `${members} (${humans} بشري · ${bots} بوت)`, inline: true },
            { name: '📺 رومات نصية',      value: `${textChannels}`, inline: true },
            { name: '🔊 رومات صوتية',     value: `${voiceChannels}`, inline: true },
            { name: '📂 فئات',            value: `${categories}`, inline: true },
            { name: '🎤 Stage',           value: `${stageChannels}`, inline: true },
            { name: '💬 Forum',           value: `${forumChannels}`, inline: true },
            { name: '🎭 الرتب',           value: `${roles}`, inline: true },
            { name: '😀 إيموجيات',         value: `${emojis}`, inline: true },
            { name: '✨ Boost',           value: `Level ${boostLevel} (${boostCount} boosts)`, inline: true },
            { name: '👑 المالك',          value: ownerId ? `<@${ownerId}>` : '—', inline: true },
            { name: '📅 تاريخ الإنشاء',    value: createdStr, inline: true },
        )
        .setTimestamp();
}

export function buildPingStatsEmbed({ ping }) {
    const { color, label } = pingQuality(ping);

    return new EmbedBuilder()
        .setTitle('🏓 Ping')
        .setColor(color)
        .setDescription(`زمن الاستجابة الحالي: **${ping} ms** — ${label}`)
        .addFields(
            { name: 'WebSocket ping', value: `${ping} ms`, inline: true },
        )
        .setTimestamp();
}

// ── Ping quality (reused by ping embed + hub embed) ──

export function pingQuality(ping) {
    const p = Math.round(Number(ping) || 0);
    if (p > 400) return { color: 0x991b1b, label: 'بطيء جداً' };
    if (p > 200) return { color: 0xef4444, label: 'بطيء' };
    if (p > 100) return { color: 0xf59e0b, label: 'مقبول' };
    return { color: 0x22c55e, label: 'ممتاز' };
}

// ── Hub stats: ONE combined embed (server + bot + ping) ──
//
// زر «الإحصائيات» في /tokyo بيفتحها مباشرة (stats hub subcommand)
// بدل لوحة فرعية فيها 3 أزرار. بتشمل: أعضاء/رومات/رتب/boost للسيرفر،
// وuptime/RAM/CPU للبوت، والبينج — بلون البراند وفوترها.

export function buildHubStatsEmbed({ guild = {}, bot = {}, ping = 0 } = {}) {
    const {
        guildName = 'السيرفر', guildId,
        members = 0, humans = 0, bots = 0,
        textChannels = 0, voiceChannels = 0, categories = 0,
        stageChannels = 0, forumChannels = 0,
        roles = 0, emojis = 0,
        boostLevel = 0, boostCount = 0,
        createdAt = null, ownerId = null,
    } = guild;

    const {
        guilds = 0, users = 0,
        uptimeSec = 0,
        heapUsedMb = 0, heapTotalMb = 0, rssMb = 0,
        cpuPercent = 0, cpuCores = 1,
        nodeVersion = '', discordVersion = '',
    } = bot;

    const quality = pingQuality(ping);
    const createdStr = createdAt
        ? `<t:${Math.floor(new Date(createdAt).getTime() / 1000)}:R>`
        : '—';

    return new EmbedBuilder()
        .setTitle(`📊 إحصائيات ${guildName}`)
        .setColor(BRAND_COLOR)
        .setDescription(
            'حالة السيرفر والبوت والسرعة في لوحة واحدة' +
            (guildId ? ` (id: \`${guildId}\`)` : ''),
        )
        .addFields(
            { name: '👥 الأعضاء',        value: `${members} (${humans} بشري · ${bots} بوت)`, inline: true },
            { name: '🖥️ سيرفرات البوت', value: `${guilds}`,   inline: true },
            { name: '⏱️ Uptime',        value: formatDuration(uptimeSec), inline: true },
            { name: '📺 رومات نصية',     value: `${textChannels}`,  inline: true },
            { name: '🔊 رومات صوتية',    value: `${voiceChannels}`, inline: true },
            { name: '📂 فئات',           value: `${categories}`,    inline: true },
            { name: '🎭 الرتب',          value: `${roles}`,         inline: true },
            { name: '😀 إيموجيات',        value: `${emojis}`,        inline: true },
            { name: '✨ Boost',          value: `Level ${boostLevel} (${boostCount} boosts)`, inline: true },
            { name: '🎲 مستخدمون (كاش)', value: `${users}`,    inline: true },
            { name: '🧠 CPU',            value: `${formatPercent(cpuPercent)} (${cpuCores} cores)`, inline: true },
            { name: '💾 RAM',            value: `${heapUsedMb} / ${heapTotalMb} MB (RSS ${rssMb})`, inline: true },
            { name: '🏓 البينج',         value: `${ping} ms — ${quality.label}`, inline: true },
            { name: '👑 المالك',         value: ownerId ? `<@${ownerId}>` : '—', inline: true },
            { name: '📅 تاريخ الإنشاء',   value: createdStr, inline: true },
        )
        .setFooter({ text: BRAND_NAME })
        .setTimestamp();
}
