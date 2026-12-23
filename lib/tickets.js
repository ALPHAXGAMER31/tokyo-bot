// ═══════════════════════════════════════════════════════════════
//  🎫  Tickets helpers — pure functions, no Discord coupling
//
// Anything that talks to discord.js lives in the cog; everything
// here is testable in plain Node.
// ═══════════════════════════════════════════════════════════════

import {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
} from 'discord.js';

// ── Permission helpers ──

export function canUserOpenTicket(currentActiveCount, maxAllowed) {
    const limit = maxAllowed ?? 1;
    return currentActiveCount < limit;
}

export function canClaimTicket(ticket, staffId) {
    if (!ticket) return false;
    if (ticket.status !== 'open') return false;
    if (ticket.claimed_by && ticket.claimed_by !== staffId) return false;
    return true;
}

export function isTicketStaff(perms, staffRoleId) {
    if (!perms) return false;
    if (perms.isAdmin) return true;
    if (perms.isOwner) return true;
    if (perms.hasStaffRole) return true;
    return false;
}

// ── Panel UI ──

const DEFAULT_CATEGORIES = Object.freeze([
    { label: 'مشكلة عامة', value: 'general',   emoji: '🛠️', description: 'أي مشكلة معينة أو مساعدة عامة' },
    { label: 'دعم فني',    value: 'support',   emoji: '🧰', description: 'مشكلة تقنية أو مساعدة في البوت/السيرفر' },
    { label: 'استفسار',    value: 'inquiry',   emoji: '❓', description: 'سؤال عام عن السيرفر أو القواعد' },
    { label: 'شكوى',       value: 'complaint', emoji: '⚠️', description: 'الإبلاغ عن مشكلة مع عضو أو طاقم' },
    { label: 'طلب شراكة',  value: 'partner',   emoji: '🤝', description: 'طلب تعاون أو رعاية' },
]);

export function renderPanelOptions(customCategories = null) {
    if (!customCategories || customCategories.length === 0) {
        return DEFAULT_CATEGORIES.slice();
    }
    return customCategories.map(c => ({
        label: c,
        value: c,
    }));
}

export function buildPanelEmbed({ guildName = 'Server', categories = [], thumbnailUrl = null } = {}) {
    const list = (categories && categories.length)
        ? categories
        : DEFAULT_CATEGORIES.map(c => `${c.emoji} **${c.label}**`);

    const embed = new EmbedBuilder()
        .setTitle('🎫 نظام التذاكر — الدعم الرسمي')
        .setColor(0x8b5cf6)
        .setDescription(
            `### أهلاً بيك في ${guildName} 👋\n` +
            'لو محتاج مساعدة، عندك استفسار، أو عايز تبلغ عن مشكلة — ' +
            'افتح **تذكرة خاصة** والطاقم هيوصلك فورًا.\n\n' +
            '> ✨ **ليه تفتح تذكرة؟**\n' +
            '> 🔒 **خصوصية كاملة** — محدش يشوف تذكرتك غيرك وفريق الدعم\n' +
            '> ⚡ **رد سريع** — الطاقم بيتابعها لحظة بلحظة\n' +
            '> 📄 **نسخة محادثة** — بتبعتلك كاملة عند الإغلاق\n\n' +
            '**📚 الأقسام المتاحة:**\n' +
            list.map(c => `> ${c}`).join('\n') + '\n\n' +
            '⬇️ **اختار القسم من القائمة** — أو دوس **طلب مساعدة** للافتتاح السريع\n' +
            '_⚠️ فتح تذاكر للمزح بيتعرض له بإجراءات إدارية._'
        )
        .setFooter({ text: `${guildName} • نظام التذاكر` })
        .setTimestamp();

    if (thumbnailUrl) embed.setThumbnail(thumbnailUrl);
    return embed;
}

export function buildPanelSelectMenu(categories = null, customId = 'ticket_open_select') {
    const opts = renderPanelOptions(categories).slice(0, 25);
    return new StringSelectMenuBuilder()
        .setCustomId(customId)
        .setPlaceholder('⬇️ اختار القسم المناسب لتذكرتك…')
        .addOptions(opts);
}

// ── Panel open button ──
//
// A quick, single-click way to open a ticket (defaults to the
// "مشكلة عامة" / general category). Sits under the select menu so
// members who don't want to pick a category can just press it.
export const TICKET_OPEN_BUTTON_ID = 'ticket_open_btn';

export function buildPanelOpenButton() {
    return new ButtonBuilder()
        .setCustomId(TICKET_OPEN_BUTTON_ID)
        .setLabel('🎫 افتح تذكرة')
        .setStyle(ButtonStyle.Success);
}

// ── In-ticket control row ──
//
// Every ticket channel shows this row at the top: close + claim.
// The transcript is generated automatically on close and posted
// to the configured log channel — there's no in-channel transcript
// button anymore.

export const TICKET_CLOSE_ID      = 'ticket_control_close';
export const TICKET_CLAIM_ID      = 'ticket_control_claim';
export const TICKET_TRANSCRIPT_ID = 'ticket_control_transcript';
export const TICKET_TRANSFER_ID   = 'ticket_control_transfer';
export const TICKET_PINGSTAFF_ID  = 'ticket_control_pingstaff';
export const TICKET_REOPEN_ID     = 'ticket_control_reopen';

export function buildTicketControlRow(opts = {}) {
    const { claimed_by = null } = opts;

    const claimLabel = claimed_by
        ? '✅ تم الاستلام'
        : '🙋‍♂️ استلام التذكرة';

    const row1 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(TICKET_CLAIM_ID)
            .setLabel(claimLabel)
            .setStyle(ButtonStyle.Primary)
            .setDisabled(!!claimed_by),
        new ButtonBuilder()
            .setCustomId(TICKET_CLOSE_ID)
            .setLabel('🔒 إغلاق التذكرة')
            .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
            .setCustomId(TICKET_TRANSCRIPT_ID)
            .setLabel('📥 نسخة المحادثة')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(TICKET_PINGSTAFF_ID)
            .setLabel('📣 نداء المشرفين')
            .setStyle(ButtonStyle.Secondary),
    );

    const row2 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(TICKET_TRANSFER_ID)
            .setLabel('🔄 نقل الاستلام')
            .setStyle(ButtonStyle.Secondary),
    );

    return [row1, row2];
}

// ── Transcript formatting ──

export function escapeHtml(s) {
    return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function formatTranscriptAsText(ticket, messages) {
    const header = [
        `Ticket #${ticket.number}`,
        `User: ${ticket.user_id}`,
        `Subject: ${ticket.subject ?? '(no subject)'}`,
        `Category: ${ticket.category ?? 'general'}`,
        '',
        '──── Messages ────',
        '',
    ].join('\n');

    const body = (messages ?? []).map(m =>
        `[${m.created_at}] ${m.author_display || m.author}: ${m.content ?? ''}`
    ).join('\n');

    return header + body + '\n';
}

export function formatTranscriptAsHtml(ticket, messages) {
    const safeSubject = escapeHtml(ticket.subject ?? '(no subject)');
    const rows = (messages ?? []).map(m => `
        <div class="msg">
            <div class="meta">
                <span class="author">${escapeHtml(m.author_display || m.author)}</span>
                <span class="time">${escapeHtml(m.created_at ?? '')}</span>
            </div>
            <div class="content">${escapeHtml(m.content ?? '')}</div>
        </div>`).join('');

    return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
    <meta charset="UTF-8">
    <title>Ticket #${ticket.number}</title>
    <style>
        body { font-family: 'Segoe UI', Tahoma, sans-serif; background: #2c3e50; color: #ecf0f1; padding: 24px; }
        h1 { color: #3498db; margin: 0 0 8px; }
        .meta-box { background: #34495e; padding: 16px; border-radius: 8px; margin-bottom: 24px; }
        .meta-box p { margin: 4px 0; }
        .label { color: #95a5a6; font-weight: bold; }
        .msg { background: #34495e; padding: 12px 16px; margin: 8px 0; border-radius: 6px; }
        .msg .meta { font-size: 0.85em; color: #bdc3c7; margin-bottom: 4px; }
        .msg .author { font-weight: bold; color: #3498db; margin-left: 8px; }
        .msg .content { white-space: pre-wrap; }
        .empty { text-align: center; padding: 32px; color: #95a5a6; font-style: italic; }
    </style>
</head>
<body>
    <h1>🎫 Ticket #${ticket.number}</h1>
    <div class="meta-box">
        <p><span class="label">User:</span> ${escapeHtml(ticket.user_id ?? '')}</p>
        <p><span class="label">Subject:</span> ${safeSubject}</p>
        <p><span class="label">Category:</span> ${escapeHtml(ticket.category ?? 'general')}</p>
        <p><span class="label">Status:</span> ${escapeHtml(ticket.status ?? 'closed')}</p>
    </div>
    ${rows || '<div class="empty">No messages</div>'}
</body>
</html>`;
}
