// ═══════════════════════════════════════════════════════════════
//  💡  Suggestions Cog
//
//     - /suggest [content]: post a suggestion to the configured channel
//     - /suggest-config set|view
//
//     Vote buttons under each suggestion embed drive the rest, and
//     staff decisions happen through the suggest_status_* buttons on
//     the suggestion embed itself. (Task M — ux/finish: /suggest-action
//     اتشال — ميت ومكرر للأزرار دي.)
//
//     All DB access goes through lib/suggestions-db.js (pure).
//     All Discord-coupled formatting goes through lib/suggestions.js
//     so the helpers stay unit-testable.
// ═══════════════════════════════════════════════════════════════

import {
    SlashCommandBuilder,
    EmbedBuilder,
    ChannelType,
    MessageFlags,
    PermissionFlagsBits,
} from 'discord.js';
import { openDb } from '../lib/db-common.js';
import { join } from 'node:path';
import { ensureDataDir } from '../lib/data-dir.js';

import {
    initSuggestionsSchema,
    getSuggestionsConfig,
    setSuggestionsConfig,
    nextSuggestionNumber,
    createSuggestion,
    getSuggestion,
    recordVote,
    getUserVote,
    getVoteCounts,
    setSuggestionStatus,
    recordSuggestionAction,
    setSuggestionMessageId,
} from '../lib/suggestions-db.js';
import {
    buildSuggestionEmbed,
    buildVoteButtons,
    buildStaffStatusButtons,
    resolveVoteAction,
    toggleVote,
    canVoteOnSuggestion,
    archiveSuggestion,
    buildSuggestionChannelLockPlan,
    STATUS_LABEL,
    DISCUSSION_ID,
} from '../lib/suggestions.js';

// ── DB setup ──

const dataDir = ensureDataDir();

const db = openDb(join(dataDir, 'suggestions.sqlite'));
initSuggestionsSchema(db);

// ── Button custom_id patterns ──
//
// We keep one vote-button row per embed with three buttons. All three
// share the same interaction handler; we read customId to figure out
// which vote was pressed.

const VOTE_IDS = Object.freeze({
    up:      'suggest_vote_up',
    down:    'suggest_vote_down',
    neutral: 'suggest_vote_neutral',
});

// ── Permission helpers ──

function isStaff(interaction, cfg) {
    // Bot owners (set in OWNER_IDS env), guild administrators, or the
    // configured staff role.
    if (!interaction.inGuild()) return false;
    if (interaction.user.id === interaction.guild.ownerId) return true;
    const memberPerms = interaction.memberPermissions;
    if (memberPerms?.has?.(PermissionFlagsBits.Administrator)) return true;
    const staffRoleId = cfg?.staff_role_id;
    if (staffRoleId && interaction.member?.roles?.cache?.has?.(staffRoleId)) {
        return true;
    }
    return false;
}

// ── Refresh an existing embed with the latest tallies ──

async function refreshSuggestionMessage(interaction, suggestion, cfg) {
    const counts = getVoteCounts(db, suggestion.guild_id, suggestion.number);
    const embed  = buildSuggestionEmbed(suggestion, counts);
    const rows = [buildVoteButtons(getUserVote(db, suggestion.guild_id, suggestion.number, interaction.user.id))];
    if (cfg?.staff_role_id) rows.push(buildStaffStatusButtons(suggestion.status));
    try {
        await interaction.message.edit({
            embeds: [embed],
            components: rows,
        });
    } catch {
        // Message may have been deleted; the next /suggest list will
        // re-render from DB if needed.
    }
}

// ── 💬 فتح/الربط بخيط مناقشة عام أسفل الاقتراح ──

async function handleDiscussion(interaction) {
    const cfg = getSuggestionsConfig(db, interaction.guild.id);
    if (!cfg?.channel_id) {
        return interaction.reply({
            content: '❌ نظام الاقتراحات مش متظبط.',
            flags: MessageFlags.Ephemeral,
        });
    }
    const suggestion = db.prepare(
        'SELECT * FROM suggestions WHERE message_id = ? AND guild_id = ?'
    ).get(interaction.message.id, interaction.guild.id);
    if (!suggestion) {
        return interaction.reply({
            content: '❌ مفيش اقتراح مرتبط بالرسالة دي.',
            flags: MessageFlags.Ephemeral,
        });
    }
    try {
        if (interaction.message.thread) {
            return interaction.reply({
                content: `💬 المناقشة موجودة — [اضغط هنا](${interaction.message.thread.url})`,
                flags: MessageFlags.Ephemeral,
            });
        }
        const thread = await interaction.message.startThread({
            name: `💬 مناقشة #${suggestion.number}`,
            autoArchiveDuration: 1440,
            reason: 'Discussion thread from suggestion button',
        });
        await thread.send(
            `💬 نقاش مفتوح حول الاقتراح **#${suggestion.number}** — أديك رأيك بكل احترام 🤝`
        ).catch(() => {});
        return interaction.reply({
            content: `💬 اتفتح خيط مناقشة — [اضغط هنا](${thread.url})`,
            flags: MessageFlags.Ephemeral,
        });
    } catch (err) {
        console.error('[suggestions] discussion thread failed:', err.message);
        return interaction.reply({
            content: '❌ مش عارف أفتح خيط المناقشة هنا.',
            flags: MessageFlags.Ephemeral,
        });
    }
}

// ── Cog setup ──

export function setup(client) {
    const suggestCmd = {
        data: new SlashCommandBuilder()
            .setName('suggest')
            .setDescription('إرسال اقتراح إلى قناة الاقتراحات')
            .addStringOption(o => o
                .setName('content')
                .setDescription('محتوى الاقتراح')
                .setRequired(true)
                .setMaxLength(1024)),
        async execute(interaction) {
            const guild = interaction.guild;
            if (!guild) return;
            const cfg = getSuggestionsConfig(db, guild.id);
            const targetChannelId = cfg?.channel_id || process.env.SUGGESTIONS_CHANNEL_ID || '1558936205146587216';
            const content = interaction.options.getString('content', true).trim();
            if (!content) {
                return interaction.reply({
                    content: '❌ محتوى الاقتراح فارغ.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            const number = nextSuggestionNumber(db, guild.id);
            const row = createSuggestion(db, {
                guild_id: guild.id,
                number,
                author_id: interaction.user.id,
                content,
            });

            const counts = { up: 0, down: 0, neutral: 0 };
            const embed  = buildSuggestionEmbed(row, counts);
            const rows = [buildVoteButtons(null)];
            if (cfg.staff_role_id) rows.push(buildStaffStatusButtons('open'));
            const channel = await guild.channels.fetch(targetChannelId).catch(() => null);
            if (!channel?.isTextBased?.()) {
                return interaction.reply({
                    content: '❌ قناة الاقتراحات غير موجودة أو لا يمكن الكتابة فيها.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            const sent = await channel.send({
                embeds: [embed],
                components: rows,
            });
            setSuggestionMessageId(db, guild.id, number, sent.id);

            return interaction.reply({
                content: `✅ تم نشر اقتراحك كـ **#${number}** في <#${targetChannelId}>.`,
                flags: MessageFlags.Ephemeral,
            });
        },
    };

    const configCmd = {
        data: new SlashCommandBuilder()
            .setName('suggest-config')
            .setDescription('إعدادات نظام الاقتراحات (Admin only)')
            .addSubcommand(sub => sub
                .setName('set')
                .setDescription('ضبط إعدادات النظام')
                .addChannelOption(o => o
                    .setName('channel')
                    .setDescription('قناة نشر الاقتراحات')
                    .addChannelTypes(ChannelType.GuildText)
                    .setRequired(true))
                .addChannelOption(o => o
                    .setName('archive_channel')
                    .setDescription('قناة أرشيف الاقتراحات المقبولة/المرفوضة')
                    .addChannelTypes(ChannelType.GuildText)
                    .setRequired(false))
                .addRoleOption(o => o
                    .setName('staff_role')
                    .setDescription('رتبة الطاقم المسموح لها بتغيير حالة الاقتراح')
                    .setRequired(false))
                .addBooleanOption(o => o
                    .setName('allow_self_vote')
                    .setDescription('السماح لصاحب الاقتراح بالتصويت على اقتراحه')
                    .setRequired(false)))
            .addSubcommand(sub => sub
                .setName('view')
                .setDescription('عرض الإعدادات الحالية')),
        async execute(interaction) {
            const guild = interaction.guild;
            if (!guild) return;
            if (!isStaff(interaction, null)) {
                return interaction.reply({
                    content: '❌ هذا الأمر للإدارة فقط.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            const sub = interaction.options.getSubcommand();

            if (sub === 'set') {
                const channel         = interaction.options.getChannel('channel', true);
                const archiveChannel  = interaction.options.getChannel('archive_channel');
                const staffRole       = interaction.options.getRole('staff_role');
                const allowSelfVote   = interaction.options.getBoolean('allow_self_vote');

                const cfg = setSuggestionsConfig(db, guild.id, {
                    channel_id:         channel.id,
                    archive_channel_id: archiveChannel?.id ?? null,
                    staff_role_id:      staffRole?.id ?? null,
                    allow_self_vote:    allowSelfVote === null ? null : (allowSelfVote ? 1 : 0),
                });

                // Lock the suggestions channel so only the bot can
                // post into it. Members can read it (to see and
                // vote) but can't type. The bot's own user is added
                // to the allow list so it can keep posting embed
                // suggestions; staff_role_id (if configured) keeps
                // its existing perms and can also be granted Send
                // back via /suggest-config unlock if needed.
                try {
                    const lockPlan = buildSuggestionChannelLockPlan(cfg.staff_role_id);
                    await channel.permissionOverwrites.edit(guild.roles.everyone, lockPlan.everyone,
                        { reason: 'suggest-config: lock channel to embeds only' });
                    await channel.permissionOverwrites.edit(interaction.client.user.id, lockPlan.bot,
                        { reason: 'suggest-config: bot may post embeds' });
                    if (lockPlan.staff) {
                        await channel.permissionOverwrites.edit(lockPlan.staff.roleId, lockPlan.staff.permissions,
                            { reason: 'suggest-config: staff may post' }).catch(() => {});
                    }
                } catch (err) {
                    console.error('[suggest-config] channel lock failed:', err.message);
                }

                const fields = [
                    { name: 'قناة الاقتراحات', value: `<#${cfg.channel_id}>`, inline: true },
                    { name: 'رتبة الطاقم', value: cfg.staff_role_id ? `<@&${cfg.staff_role_id}>` : '—', inline: true },
                    { name: 'تصويت صاحب الاقتراح', value: cfg.allow_self_vote ? '✅' : '❌', inline: true },
                ];
                if (cfg.archive_channel_id) {
                    fields.push({
                        name: 'قناة الأرشيف',
                        value: `<#${cfg.archive_channel_id}>`,
                        inline: true,
                    });
                }

                return interaction.reply({
                    embeds: [
                        new EmbedBuilder()
                            .setTitle('✅ تم ضبط إعدادات الاقتراحات')
                            .setColor(0x22c55e)
                            .addFields(fields)
                            .setTimestamp(),
                    ],
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (sub === 'view') {
                const cfg = getSuggestionsConfig(db, guild.id);
                if (!cfg) {
                    return interaction.reply({
                        content: '⚠️ لم يتم ضبط النظام بعد.',
                        flags: MessageFlags.Ephemeral,
                    });
                }
                return interaction.reply({
                    embeds: [
                        new EmbedBuilder()
                            .setTitle('⚙️ إعدادات الاقتراحات')
                            .setColor(0x8b5cf6)
                            .addFields(
                                { name: 'قناة الاقتراحات', value: cfg.channel_id ? `<#${cfg.channel_id}>` : '—', inline: true },
                                { name: 'قناة الأرشيف', value: cfg.archive_channel_id ? `<#${cfg.archive_channel_id}>` : '—', inline: true },
                                { name: 'رتبة الطاقم', value: cfg.staff_role_id ? `<@&${cfg.staff_role_id}>` : '—', inline: true },
                                { name: 'تصويت صاحب الاقتراح', value: cfg.allow_self_vote ? '✅' : '❌', inline: true },
                            )
                            .setTimestamp(),
                    ],
                    flags: MessageFlags.Ephemeral,
                });
            }
        },
    };

    // Register the two slash commands.
    client.slashCommands.set(suggestCmd.data.name, suggestCmd);
    client.slashCommands.set(configCmd.data.name, configCmd);

    // ── Button interaction handler ──
    // The bot's central router emits 'componentInteraction' for any
    // non-chat-input interaction (button/modal/select). Listen there
    // so we don't fight other cogs for the same event.

    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isButton?.()) return;
        if (interaction.customId === DISCUSSION_ID) return handleDiscussion(interaction);
        const action = resolveVoteAction(
            interaction.customId,
            VOTE_IDS.up,
            VOTE_IDS.down,
            VOTE_IDS.neutral,
        );
        if (!action.kind) return;

        const cfg = getSuggestionsConfig(db, interaction.guild.id);
        if (!cfg?.channel_id) {
            return interaction.reply({
                content: '❌ لم يتم ضبط نظام الاقتراحات.',
                flags: MessageFlags.Ephemeral,
            });
        }

        // We don't have the suggestion number in the customId (kept
        // short to stay under 100 chars), so look it up via the
        // message_id stored on the suggestion row.
        const suggestion = db.prepare(
            'SELECT * FROM suggestions WHERE message_id = ? AND guild_id = ?'
        ).get(interaction.message.id, interaction.guild.id);
        if (!suggestion) {
            return interaction.reply({
                content: '❌ تعذّر العثور على الاقتراح المرتبط بهذه الرسالة.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (!canVoteOnSuggestion(interaction.user.id, suggestion, cfg)) {
            return interaction.reply({
                content: suggestion.author_id === interaction.user.id
                    ? '❌ لا يمكنك التصويت على اقتراحك (إلا إذا فعّل الطاقم هذا الخيار).'
                    : '❌ هذا الاقتراح مُغلق.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const previousVote = getUserVote(db, suggestion.guild_id, suggestion.number, interaction.user.id);
        const newVote = toggleVote(previousVote, action.kind);
        recordVote(db, {
            guild_id: suggestion.guild_id,
            suggestion_number: suggestion.number,
            user_id: interaction.user.id,
            vote: newVote,
        });

        // Refresh the embed & buttons in place.
        const counts = getVoteCounts(db, suggestion.guild_id, suggestion.number);
        const embed  = buildSuggestionEmbed(suggestion, counts);
        const rows = [buildVoteButtons(getUserVote(db, suggestion.guild_id, suggestion.number, interaction.user.id))];
        if (cfg.staff_role_id) rows.push(buildStaffStatusButtons(suggestion.status));
        try {
            await interaction.message.edit({ embeds: [embed], components: rows });
        } catch {
            // message may have been deleted; ack silently.
        }
        return interaction.reply({
            content: newVote
                ? `✅ تم تسجيل صوتك: ${newVote === 'up' ? '👍' : newVote === 'down' ? '👎' : '😐'}`
                : '✅ تم إزالة صوتك.',
            flags: MessageFlags.Ephemeral,
        });
    });

    // ── أزرار حالة الاقتراح (للطاقم): قيد التنفيذ / مجاب / مرفوض ──

    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isButton?.()) return;
        if (!interaction.customId.startsWith('suggest_status_')) return;
        const status = interaction.customId.replace('suggest_status_', '');
        if (!['inprogress', 'accepted', 'rejected'].includes(status)) return;

        const guild = interaction.guild;
        if (!guild) return;
        const cfg = getSuggestionsConfig(db, guild.id);
        if (!isStaff(interaction, cfg)) {
            return interaction.reply({
                content: '❌ هذه الحالة يغيّرها الطاقم فقط.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const suggestion = db.prepare(
            'SELECT * FROM suggestions WHERE message_id = ? AND guild_id = ?'
        ).get(interaction.message.id, guild.id);
        if (!suggestion) {
            return interaction.reply({
                content: '❌ تعذّر العثور على الاقتراح المرتبط بهذه الرسالة.',
                flags: MessageFlags.Ephemeral,
            });
        }

        setSuggestionStatus(db, suggestion.guild_id, suggestion.number, status, null, interaction.user.id);
        recordSuggestionAction(db, {
            guild_id: suggestion.guild_id,
            suggestion_number: suggestion.number,
            action: status,
            actor_id: interaction.user.id,
        });

        const updated = getSuggestion(db, suggestion.guild_id, suggestion.number);
        const counts  = getVoteCounts(db, suggestion.guild_id, suggestion.number);
        const embed   = buildSuggestionEmbed(updated, counts);
        const rows = [buildVoteButtons(getUserVote(db, suggestion.guild_id, suggestion.number, interaction.user.id))];
        if (cfg.staff_role_id) rows.push(buildStaffStatusButtons(status));

        try {
            await interaction.message.edit({ embeds: [embed], components: rows });
        } catch {}

        // أرشفة تلقائية لما الحالة تكون نهائية (مجاب/مرفوض)
        const plan = archiveSuggestion(updated, cfg);
        if (plan.shouldArchive && plan.archiveChannelId && suggestion.message_id) {
            try {
                const archiveCh = await guild.channels.fetch(plan.archiveChannelId).catch(() => null);
                if (archiveCh?.isTextBased?.()) {
                    await archiveCh.send({
                        embeds: [EmbedBuilder.from(embed).setFooter({ text: `أرشيف — ${STATUS_LABEL[status] ?? ''}` })],
                    }).catch(() => {});
                }
            } catch {}
        }

        return interaction.reply({
            content: `✅ اتغيرت حالة الاقتراح **#${suggestion.number}** إلى: **${STATUS_LABEL[status] ?? status}**`,
            flags: MessageFlags.Ephemeral,
        });
    });

    return { commands: [suggestCmd, configCmd] };
}
