// ═══════════════════════════════════════════════════════════════
//  📊  Stats Cog
//
//   /stats bot     — embed of full bot snapshot (CPU, RAM, ping, uptime)
//   /stats server  — embed of current guild analytics
//   /stats ping    — quick latency check
//   /stats hub     — ONE combined embed (server + bot + ping)
//                    وده اللي زر «الإحصائيات» في /tokyo بيفتحه مباشرة
//
//   All formatting goes through lib/stats.js (pure helpers, unit-
//   tested). This cog just reads from the live client/process and
//   feeds the data into the builders.
// ═══════════════════════════════════════════════════════════════

import { SlashCommandBuilder, MessageFlags } from 'discord.js';
import { cpus } from 'node:os';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
    summarizeBot,
    summarizeGuild,
    buildBotStatsEmbed,
    buildGuildStatsEmbed,
    buildPingStatsEmbed,
    buildHubStatsEmbed,
} from '../lib/stats.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

function readPackageVersion() {
    try {
        const pkg = JSON.parse(readFileSync(
            join(__dirname, '..', 'node_modules', 'discord.js', 'package.json'),
            'utf8',
        ));
        return pkg.version;
    } catch {
        return 'unknown';
    }
}

// ── Shared guild-data collection (uses cache → single fetch fallback) ──
//
// بتخدم subcommand «server» و«hub» بنفس المنطق — ⚡ نسحب من الـcache
// (بتتملى كاملة بعد الإقلاع مع GuildMembers intent)، ولو لسه ناقصة
// نعمل fetch مرة واحدة.

async function collectGuildSummary(guild) {
    if (guild.members.cache.size < (guild.memberCount ?? 0)) {
        await guild.members.fetch().catch(() => null);
    }
    const humans = guild.members.cache.filter(m => !m.user.bot).size;
    const bots   = guild.members.cache.filter(m =>  m.user.bot).size;
    return summarizeGuild({
        channels:    guild.channels,
        roles:       guild.roles,
        emojis:      guild.emojis,
        memberCount: guild.memberCount ?? guild.members.cache.size,
        humanCount:  humans,
        botCount:    bots,
        boostLevel:  guild.premiumTier ?? 0,
        boostCount:  guild.premiumSubscriptionCount ?? 0,
        createdAt:   guild.createdAt,
        ownerId:     guild.ownerId,
    });
}

// ── Cog setup ──

export function setup(client) {
    const discordVersion = readPackageVersion();
    const cpuCores = cpus()?.length || 1;

    const cmd = {
        data: new SlashCommandBuilder()
            .setName('stats')
            .setDescription('إحصائيات البوت والسيرفر')
            .addSubcommand(sub => sub
                .setName('bot')
                .setDescription('إحصائيات البوت الكاملة (CPU / RAM / Uptime)'))
            .addSubcommand(sub => sub
                .setName('server')
                .setDescription('إحصائيات السيرفر الحالي'))
            .addSubcommand(sub => sub
                .setName('ping')
                .setDescription('زمن الاستجابة الحالي'))
            .addSubcommand(sub => sub
                .setName('hub')
                .setDescription('لوحة واحدة: السيرفر + البوت + السرعة')),

        async execute(interaction) {
            const sub = interaction.options.getSubcommand();

            if (sub === 'bot') {
                const summary = summarizeBot({
                    client,
                    nodeVersion: process.version,
                    discordVersion,
                    cpuCores,
                });
                const embed = buildBotStatsEmbed(summary);
                return interaction.reply({ embeds: [embed] });
            }

            if (sub === 'server') {
                const guild = interaction.guild;
                if (!guild) {
                    return interaction.reply({
                        content: '❌ هذا الأمر للسيرفرات فقط.',
                        flags: MessageFlags.Ephemeral,
                    });
                }
                const summary = await collectGuildSummary(guild);
                const embed = buildGuildStatsEmbed({
                    ...summary,
                    guildName: guild.name,
                    guildId: guild.id,
                });
                return interaction.reply({ embeds: [embed] });
            }

            if (sub === 'ping') {
                const ping = Math.round(client.ws?.ping ?? 0);
                const embed = buildPingStatsEmbed({ ping });
                return interaction.reply({
                    embeds: [embed],
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (sub === 'hub') {
                const guild = interaction.guild;
                if (!guild) {
                    return interaction.reply({
                        content: '❌ هذا الأمر للسيرفرات فقط.',
                        flags: MessageFlags.Ephemeral,
                    });
                }
                const guildSummary = await collectGuildSummary(guild);
                const botSummary = summarizeBot({
                    client,
                    nodeVersion: process.version,
                    discordVersion,
                    cpuCores,
                });
                const embed = buildHubStatsEmbed({
                    guild: { ...guildSummary, guildName: guild.name, guildId: guild.id },
                    bot: botSummary,
                    ping: Math.round(client.ws?.ping ?? 0),
                });
                return interaction.reply({ embeds: [embed] });
            }
        },
    };

    client.slashCommands.set(cmd.data.name, cmd);
}
