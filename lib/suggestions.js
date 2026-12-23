// ═══════════════════════════════════════════════════════════════
//  💡 Suggestions helpers — pure functions, no Discord coupling
//
// Anything that talks to discord.js lives in the cog; everything
// here is testable in plain Node.
// ═══════════════════════════════════════════════════════════════

import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';

// ── Status mapping ──

export const STATUS_COLOR = Object.freeze({
    open:      0x8b5cf6, // purple
    accepted:  0x22c55e, // green (💡 مجاب)
    rejected:  0xef4444, // red
    consider:  0xf59e0b, // amber
    inprogress:0xf59e0b, // amber (🛠️ قيد التنفيذ)
});

export const STATUS_LABEL = Object.freeze({
    open:      'مفتوح',
    accepted:  '💡 مجاب',
    rejected:  '❌ مرفوض',
    consider:  'قيد الدراسة',
    inprogress:'🛠️ قيد التنفيذ',
});

export const VOTE_EMOJI = Object.freeze({
    up:      '👍',
    down:    '👎',
    neutral: '😐',
});

export const DISCUSSION_ID = 'suggest_discuss';

// ── شريط النسبة المئوية (Progress Bar) ──
//
// bar of 10 segments showing the approval ratio (up vs total votes).

function buildApprovalBar(counts) {
    const up = counts?.up ?? 0;
    const down = counts?.down ?? 0;
    const neutral = counts?.neutral ?? 0;
    const total = up + down + neutral;
    const pct = total ? Math.round((up / total) * 100) : 50;
    const filled = Math.round(pct / 10);
    const bar = '▰'.repeat(filled) + '▱'.repeat(Math.max(0, 10 - filled));
    return { bar: `\`${bar}\``, pct, up, down, total };
}

// ── Embed builder ──
//
// Returns an EmbedBuilder, not a plain object, so the cog can keep
// chaining .setFooter/.setTimestamp if it wants to.

export function buildSuggestionEmbed(suggestion, counts) {
    const status = suggestion.status ?? 'open';
    const color = STATUS_COLOR[status] ?? STATUS_COLOR.open;
    const label = STATUS_LABEL[status] ?? STATUS_LABEL.open;

    const bar = buildApprovalBar(counts);

    return new EmbedBuilder()
        .setTitle(`💡 اقتراح #${suggestion.number}`)
        .setColor(color)
        .addFields(
            { name: 'المحتوى', value: String(suggestion.content ?? '').slice(0, 1024) },
            { name: 'صاحب الاقتراح', value: `<@${suggestion.author_id}>`, inline: true },
            { name: 'الحالة', value: label, inline: true },
            {
                name: 'نتائج التصويت',
                value:
                    `${VOTE_EMOJI.up} ${counts.up ?? 0}  /  ${VOTE_EMOJI.down} ${counts.down ?? 0}`,
                inline: true,
            },
            {
                name: '📊 مستوى الإقبال',
                value:
                    `${bar.bar} **${bar.pct}%** موافق\n` +
                    `> إجمالي الأصوات: **${bar.total}**`,
                inline: false,
            },
        )
        .setTimestamp(new Date());
}

// ── Vote buttons ──
//
// One row of 3 buttons: 👍 موافق / 👎 غير موافق / 💬 مناقشة.
// The discussion button opens/links a public thread.

export function buildVoteButtons(currentVote = null) {
    const make = (kind, label, style) =>
        new ButtonBuilder()
            .setCustomId(`suggest_vote_${kind}`)
            .setLabel(label)
            .setStyle(style)
            .setEmoji(VOTE_EMOJI[kind]);

    const highlighted = ButtonStyle.Primary;
    const dim        = ButtonStyle.Secondary;

    return new ActionRowBuilder().addComponents(
        make('up',      'موافق',     currentVote === 'up'      ? highlighted : dim),
        make('down',    'غير موافق', currentVote === 'down'    ? highlighted : dim),
        new ButtonBuilder()
            .setCustomId(DISCUSSION_ID)
            .setLabel('مناقشة')
            .setStyle(ButtonStyle.Secondary)
            .setEmoji('💬'),
    );
}

// ── Staff status buttons ──
//
// One row of 3 state buttons (قيد التنفيذ / مجاب / مرفوض). Only
// visible to staff; the active status is disabled.

export function buildStaffStatusButtons(activeStatus = 'open') {
    const defs = [
        { status: 'inprogress', label: '🛠️ قيد التنفيذ', style: ButtonStyle.Primary },
        { status: 'accepted',   label: '💡 مجاب',         style: ButtonStyle.Success },
        { status: 'rejected',   label: '❌ مرفوض',        style: ButtonStyle.Danger },
    ];
    return new ActionRowBuilder().addComponents(
        defs.map((d) =>
            new ButtonBuilder()
                .setCustomId(`suggest_status_${d.status}`)
                .setLabel(d.label)
                .setStyle(d.style)
                .setDisabled(activeStatus === d.status)),
    );
}

// ── toggleVote ──
//
// Pure: given previous vote and the button just pressed, returns
// the new vote. Pressing the same button = clears (null).

export function toggleVote(previousVote, pressedKind) {
    if (previousVote === pressedKind) return null;
    return pressedKind;
}

// ── resolveVoteAction ──
//
// Pure: given the three button custom_ids (one per kind), returns
// { kind } matching the pressed one. Returns null kind for
// non-vote custom_ids (defensive — the cog receives every button
// click, not just vote ones).

export function resolveVoteAction(pressedCustomId, upId, downId, neutralId) {
    const pressed = String(pressedCustomId ?? '');
    if (pressed === upId)      return { kind: 'up' };
    if (pressed === downId)    return { kind: 'down' };
    if (pressed === neutralId) return { kind: 'neutral' };
    return { kind: null };
}

// ── canVoteOnSuggestion ──
//
// Returns true if the user is allowed to vote on this suggestion
// right now. Closed statuses (accepted/rejected) freeze the vote.

export function canVoteOnSuggestion(userId, suggestion, cfg) {
    if (!suggestion || !cfg) return false;
    const status = suggestion.status ?? 'open';
    if (status === 'accepted' || status === 'rejected') return false;

    const isAuthor = userId === suggestion.author_id;
    if (isAuthor && !cfg.allow_self_vote) return false;
    return true;
}

// ── buildSuggestionChannelLockPlan ──
//
// Pure: returns the {roleId, permission flags} the cog should apply
// to the suggestions channel so only the bot (and optionally the
// staff role) can post into it.
//
// @everyone gets ViewChannel:true + SendMessages:false +
// AddReactions:false. The bot gets ViewChannel:true + Send:true.
// The staff role, if present, gets ViewChannel:true + Send:true.
//
// Returning a plan keeps the lock logic unit-testable; the cog
// performs the actual Discord API calls.

export function buildSuggestionChannelLockPlan(staffRoleId = null) {
    return {
        everyone: {
            ViewChannel: true,
            SendMessages: false,
            AddReactions: false,
        },
        bot: {
            ViewChannel: true,
            SendMessages: true,
        },
        staff: staffRoleId
            ? {
                roleId: staffRoleId,
                permissions: {
                    ViewChannel: true,
                    SendMessages: true,
                },
            }
            : null,
    };
}
//
// Returns a plan describing whether/where to archive. The cog
// performs the actual Discord API calls based on this plan.

export function archiveSuggestion(suggestion, cfg) {
    const status = suggestion.status ?? 'open';
    const finalStatus = status === 'accepted' || status === 'rejected';

    if (!finalStatus) {
        return { shouldArchive: false };
    }
    if (!cfg?.archive_channel_id) {
        return { shouldArchive: false };
    }
    return {
        shouldArchive: true,
        archiveChannelId: cfg.archive_channel_id,
        finalStatus: status,
    };
}
