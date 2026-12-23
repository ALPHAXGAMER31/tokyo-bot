// ════════════════════════════════════════════════
//  cogs/command_channel.js
//  نظام الـCommand Channel
//
// - /setcommandchannel #channel: يحدد قناة بحيث أي رسالة فيها
//   تبدأ بـ`/` تنفذ كأنها slash command (يُنفذ في index.js).
// - /unsetcommandchannel: يلغي.
//
//  (Task M — ux/finish: /state اتشال — مكرر للوحة welcome-config في
//   /tokyo-admin، و /press اتشال — أداة debug بتنفّذ أي زر بدون فحص
//   صلاحيات فعلي. مش مسجّلين في ديسكورد أصلاً — فقط /tokyo و /tokyo-admin.)
//  (Task Q — ux/polish: echoToCommandChannel() اتشالت — معرّفة ومش
//   متنادى من أي حتة (grep على الريبو كله) — كانت بتبعت embed عند
//   تغيير welcome config وده مش بيبانحصل فعلاً.)
// ════════════════════════════════════════════════

import {
    SlashCommandBuilder,
    PermissionFlagsBits,
    EmbedBuilder,
} from 'discord.js';
import { join } from 'path';
import { openDb } from '../lib/db-common.js';
import { ensureDataDir } from '../lib/data-dir.js';

const dataDir = ensureDataDir();

const db = openDb(join(dataDir, 'cmd_channels.db'));
db.exec(`
    CREATE TABLE IF NOT EXISTS command_channels (
        guild_id    TEXT PRIMARY KEY,
        channel_id  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
    )
`);

function getCmdChannel(guildId) {
    const row = db.prepare('SELECT channel_id FROM command_channels WHERE guild_id = ?').get(guildId);
    return row?.channel_id ?? null;
}

function setCmdChannel(guildId, channelId) {
    db.prepare(`
        INSERT INTO command_channels (guild_id, channel_id, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(guild_id) DO UPDATE SET
            channel_id = excluded.channel_id,
            updated_at = excluded.updated_at
    `).run(guildId, channelId, new Date().toISOString());
}

function clearCmdChannel(guildId) {
    db.prepare('DELETE FROM command_channels WHERE guild_id = ?').run(guildId);
}

const slashCommands = [
    {
        data: new SlashCommandBuilder()
            .setName('setcommandchannel')
            .setDescription('حدد قناة بحيث أي رسالة فيها بـ`/` تنفذ كأنها أمر سلاش')
            .addChannelOption(o => o
                .setName('channel')
                .setDescription('القناة')
                .setRequired(true))
            .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

        async execute(interaction, client) {
            const channel = interaction.options.getChannel('channel');
            setCmdChannel(interaction.guild.id, channel.id);
            client.commandChannels.set(interaction.guild.id, channel.id);

            const embed = new EmbedBuilder()
                .setTitle('✅ Command Channel Set')
                .setDescription(
                    `القناة ${channel} بقت Command Channel.\n` +
                    'أي رسالة فيها تبدأ بـ`/` هتنفذ كأنها slash command.\n\n' +
                    '**الأوامر المتاحة:**\n' +
                    '`/tokyo` — مركز ميزات الأعضاء\n' +
                    '`/tokyo-admin` — لوحة الإدارة',
                )
                .setColor(0x2ecc71)
                .setTimestamp();

            return interaction.reply({ embeds: [embed] });
        },
    },

    {
        data: new SlashCommandBuilder()
            .setName('unsetcommandchannel')
            .setDescription('إلغاء الـCommand Channel')
            .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

        async execute(interaction, client) {
            clearCmdChannel(interaction.guild.id);
            client.commandChannels.delete(interaction.guild.id);
            return interaction.reply('✅ تم إلغاء الـCommand Channel.');
        },
    },
];

export async function setup(client) {
    if (!client.slashCommands) client.slashCommands = new Map();
    if (!client.commandChannels) client.commandChannels = new Map();

    for (const cmd of slashCommands) {
        client.slashCommands.set(cmd.data.name, cmd);
    }

    // hydrate الـcommand channels cache
    try {
        const rows = db.prepare('SELECT guild_id, channel_id FROM command_channels').all();
        for (const r of rows) client.commandChannels.set(r.guild_id, r.channel_id);
        console.log(`  📡 [command_channel] hydrated ${rows.length} channels`);
    } catch (err) {
        console.log(`  ⚠️ [command_channel] hydrate failed: ${err.message}`);
    }

    console.log('  ✅ Command Channel Cog loaded');
}
