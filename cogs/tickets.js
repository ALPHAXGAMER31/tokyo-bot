// ═══════════════════════════════════════════════════════════════
//  🎫  Tickets Cog
//
//   /ticket-config set|view          — admin
//   /ticket-panel send                — admin
//   /ticket add|remove|close          — in-ticket slash commands
//   + select menu interaction: open the modal
//   + button interactions: close, claim, transcript
//
//   All DB access goes through lib/tickets-db.js (pure).
//   All Discord-coupled formatting goes through lib/tickets.js
//   so the helpers stay unit-testable.
// ═══════════════════════════════════════════════════════════════

import {
    EmbedBuilder,
    ChannelType,
    PermissionFlagsBits,
    OverwriteType,
    MessageFlags,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
} from 'discord.js';
import { openDb } from '../lib/db-common.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ensureDataDir } from '../lib/data-dir.js';

import {
    initTicketsSchema,
    getTicketsConfig,
    setTicketsConfig,
    reserveTicketNumber,
    finalizeTicketChannel,
    releaseTicketNumber,
    getTicketByChannel,
    getTicketByNumber,
    listOpenTicketsForUser,
    listOpenTicketChannels,
    closeTicket,
    setTicketClaimed,
    transferTicketClaim,
    reopenTicket,
    recordTicketMessage,
    listTicketMessages,
    addTicketParticipant,
    removeTicketParticipant,
} from '../lib/tickets-db.js';
import {
    canUserOpenTicket,
    canClaimTicket,
    isTicketStaff,
    buildPanelOpenButton,
    TICKET_OPEN_BUTTON_ID,
    buildTicketControlRow,
    TICKET_CLOSE_ID,
    TICKET_CLAIM_ID,
    TICKET_TRANSCRIPT_ID,
    TICKET_TRANSFER_ID,
    TICKET_PINGSTAFF_ID,
    TICKET_REOPEN_ID,
    formatTranscriptAsText,
    formatTranscriptAsHtml,
} from '../lib/tickets.js';
import { createMenuRegistry } from '../lib/menu-registry.js';
import { autoAnswerTicket, summarizeTicket } from '../lib/ai.js';

const dataDir = ensureDataDir();

const db = openDb(join(dataDir, 'tickets.sqlite'));
initTicketsSchema(db);

// ── نافذة إعادة الفتح: الروم بيتحذف بعد 5 دقايق من الإغلاق ──
const REOPEN_WINDOW_MS = 5 * 60 * 1000;
const pendingCloses = new Map(); // channelId → timer
const welcomeMsgIds = new Map(); // channelId → welcome message id
const pingCooldowns = new Map(); // channelId → آخر نداء (15 دقيقة)
// الكاش السريع لقنوات التذاكر المفتوحة — بدل بحث SQLite لكل رسالة في كل روم
// (بيتعبّي من الداتابيز في الـsetup، ويتحدّث في كل مسار فتح/إغلاق/إعادة فتح/حذف)
const openTicketChannels = new Set();

// ── رتب الطاقم المسؤولة عن التذاكر ──
// دي الرتب اللي بتشوف التذاكر، تقدر تتعامل معاها، وبيتم منشنها في سجل التذاكر
// لحظة فتح أي تذكرة. القيمة الافتراضية = إدارة 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 (5 رتب).
const TICKET_STAFF_ROLE_IDS = new Set(
    (process.env.TICKET_STAFF_ROLE_IDS
        || '1558925258851885067,1558925243400069190,1558925206863610068,1558925116585549884,1558925098000449739')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
);

// كل رتب التذاكر المتاحة فعلًا في السيرفر (الرتبة الأساسية + الرتب الخمسة)
function ticketStaffRoleIds(guild, cfg) {
    const ids = new Set();
    const hasRole = (id) => Boolean(guild?.roles?.cache?.has?.(id));
    if (cfg?.staff_role_id && hasRole(cfg.staff_role_id)) {
        ids.add(String(cfg.staff_role_id));
    }
    for (const id of TICKET_STAFF_ROLE_IDS) {
        if (hasRole(id)) ids.add(id);
    }
    return [...ids];
}

function memberIsTicketStaff(member, guild, cfg) {
    if (!member) return false;
    if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
    for (const id of ticketStaffRoleIds(guild, cfg)) {
        if (member.roles?.cache?.has?.(id)) return true;
    }
    return false;
}

// ── قراءة تحذيرات/عقوبات العضو من punisher.db (بطاقة البروفايل) ──
function getMemberInfractions(guildId, userId) {
    try {
        const pdb = openDb(join(dataDir, 'punisher.db'), { readonly: true });
        try {
            let warnings = 0;
            try {
                const row = pdb.prepare(
                    'SELECT warn_count FROM warnings WHERE user_id=? AND guild_id=? LIMIT 1'
                ).get(String(userId), String(guildId));
                warnings = row?.warn_count ?? 0;
            } catch {
                warnings = (pdb.prepare(
                    'SELECT COUNT(*) AS c FROM warnings WHERE user_id=? AND guild_id=?'
                ).get(String(userId), String(guildId))?.c) ?? 0;
            }
            const active = (pdb.prepare(
                "SELECT COUNT(*) AS c FROM punishments WHERE user_id=? AND guild_id=? AND datetime(end_time) > datetime('now')"
            ).get(String(userId), String(guildId))?.c) ?? 0;
            return { warnings, active };
        } finally {
            pdb.close();
        }
    } catch {
        return { warnings: 0, active: 0 };
    }
}

// ⏱️ تحويل تاريخ SQLite لـ Relative Timestamp <t:...:R>
function relativeTime(sqlDt) {
    try {
        const ms = new Date(String(sqlDt).replace(' ', 'T') + 'Z').getTime();
        if (Number.isNaN(ms)) return '—';
        return `<t:${Math.floor(ms / 1000)}:R>`;
    } catch { return '—'; }
}

async function buildProfileCard(guild, member) {
    const inf = getMemberInfractions(guild.id, member.id);
    const dcJoined = member.user?.createdAt?.getTime?.();
    const svJoined = member.joinedAt?.getTime?.();
    return new EmbedBuilder()
        .setAuthor({ name: `🪪 بطاقة العضو — ${member.user.username}`, iconURL: member.user.displayAvatarURL() })
        .setColor(0x2b2d31)
        .addFields(
            { name: '📆 انضم لديسكورد', value: dcJoined ? `<t:${Math.floor(dcJoined / 1000)}:R>` : '—', inline: true },
            { name: '🏠 انضم للسيرفر',  value: svJoined ? `<t:${Math.floor(svJoined / 1000)}:R>` : '—', inline: true },
            { name: '⚠️ التحذيرات',     value: `**${inf.warnings}**`, inline: true },
            { name: '⛔ عقوبات نشطة',    value: `**${inf.active}**`,   inline: true },
        )
        .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • ملف العضو' });
}

// تحديث لون/وصف embed الترحيب حسب الحالة (منتظرة 🟡 / مستلمة 🟢)
async function updateWelcomeState(channel, state) {
    try {
        const id = welcomeMsgIds.get(channel.id);
        if (!id) return;
        const msg = await channel.messages.fetch(id).catch(() => null);
        if (!msg?.embeds?.length) return;
        const first = EmbedBuilder.from(msg.embeds[0]);
        let components;
        if (state === 'claimed') {
            first.setColor(0x22c55e);
            const desc = String(first.data.description ?? '');
            if (!desc.includes('🟢')) {
                first.setDescription(desc + '\n\n🟢 **تم الاستلام — الطاقم بيكلمك دلوقتي.**');
            }
        } else if (state === 'pending') {
            first.setColor(0xf59e0b);
            // رجّع أزرار التحكم لما التذكرة تتفتح تاني
            components = [buildTicketControlRow({ claimed_by: null })];
        } else if (state === 'closed') {
            first.setColor(0x6b7280);
            const desc = String(first.data.description ?? '');
            if (!desc.includes('🔒 **التذكرة اتقفلت')) {
                first.setDescription(desc + '\n\n🔒 **التذكرة اتقفلت.**');
            }
            // اقفل أزرار التحكم عشان ميبقاش فيه تفاعل على تذكرة مقفولة
            try {
                components = (msg.components ?? []).map((row) => {
                    const r = ActionRowBuilder.from(row);
                    for (const c of r.components) {
                        if (typeof c.setDisabled === 'function') c.setDisabled(true);
                    }
                    return r;
                });
            } catch { components = undefined; }
        }
        await msg.edit({
            embeds: [first, ...msg.embeds.slice(1)],
            ...(components ? { components } : {}),
        }).catch(() => {});
    } catch {}
}

// رول الحجر (Honeypot) — لازم يقدر يدخل ويبعت في روم التذكرة عشان
// صاحب الحساب المخترق يقدر يتكلم لما يرجّعه. (env أو honeypot.db)
function getQuarantineRoleId(guild) {
    try {
        const fromEnv = String(process.env.QUARANTINE_ROLE_ID || '').trim();
        if (fromEnv && guild.roles.cache.has(fromEnv)) return fromEnv;
        const p = join(dataDir, 'honeypot.db');
        if (existsSync(p)) {
            const hdb = openDb(p, { readonly: true, fileMustExist: true });
            try {
                const row = hdb.prepare("SELECT value FROM honeypot_config WHERE key = 'quarantine_role_id'").get();
                if (row?.value && guild.roles.cache.has(row.value)) return row.value;
            } finally { try { hdb.close(); } catch { /* نتجاوز */ } }
        }
    } catch { /* نتجاوز */ }
    return null;
}

// استبدال كامل صلاحيات روم التذكرة (نظيف وبدون قلق من الدمج)
async function setTicketPermissions(guild, channel, memberId, staffRoleId, locked) {
    const base = [
        { id: guild.roles.everyone, deny: [PermissionFlagsBits.ViewChannel, ...(locked ? [PermissionFlagsBits.SendMessages] : [])] },
        { id: memberId, allow: [PermissionFlagsBits.ViewChannel], ...(locked
            ? { deny: [PermissionFlagsBits.SendMessages] }
            : { allow: [PermissionFlagsBits.SendMessages] }) },
        { id: guild.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages] },
    ];
    if (staffRoleId && staffRoleId !== guild.roles.everyone.id) {
        base.push({ id: staffRoleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] });
    }
    // كل رتب الطاقم المسؤولة عن التذاكر لازم تشوف الروم وتقدر تكتب فيه
    for (const roleId of ticketStaffRoleIds(guild, { staff_role_id: staffRoleId })) {
        if (roleId === guild.roles.everyone.id) continue;
        if (roleId === staffRoleId) continue;
        base.push({ id: roleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] });
    }
    const quarantineRoleId = getQuarantineRoleId(guild);
    if (quarantineRoleId) {
        base.push({ id: quarantineRoleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] });
    }
    await channel.permissionOverwrites.set(base, locked ? 'Ticket closed' : 'Ticket reopened').catch(() => {});
}

// جدولة حذف الروم بعد نافذة إعادة الفتح (أو المدة المتبقية منها)
function scheduleDelete(channel, ticket, delayMs = REOPEN_WINDOW_MS) {
    if (!channel || channel.deleted) return;
    const existing = pendingCloses.get(channel.id);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(async () => {
        pendingCloses.delete(channel.id);
        try {
            await channel.delete(`Ticket #${ticket.number} auto-purged after reopen window`);
        } catch { /* الروم ممكن يكون اتشال يدوي */ }
    }, Math.max(1000, delayMs));
    pendingCloses.set(channel.id, timer);
}

async function sendRatingDM(guild, ticket, cfg) {
    try {
        const member = await guild.members.fetch(ticket.user_id).catch(() => null);
        if (!member) return;
        const embed = new EmbedBuilder()
            .setTitle('⭐ قيّم تجربتك مع الدعم')
            .setDescription(
                `تذكرتك **#${ticket.number}** اتقفلت.\n` +
                'تقييمك بيساعدنا نحسن خدمتنا — خد ثانية وقيمنا 💜\n\n' +
                '⚖️ **حسّيت إن التذكرة اتقفلت غلط؟** أو الحكم كان ظالم أو متحيّز أو المشرف ظلمك؟\n' +
                'اضغط **اعتراض على النتيجة** — هنفتحلك تذكرة جديدة مخصوصة للمراجعة، '
                + 'وبيتنبه كل المشرفين يجوا ياخدوا حقك لو قرار الإغلاق كان ظلم.'
            )
            .setColor(0xf59e0b)
            .setFooter({ text: '🎫 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • نظام التذاكر' })
            .setTimestamp();
        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`ticket_rating_btn:${ticket.number}`)
                .setLabel('⭐ اضغط للتقيم')
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId(`ticket_appeal_btn:${ticket.number}`)
                .setLabel('⚖️ اعتراض على النتيجة')
                .setStyle(ButtonStyle.Danger),
        );
        await member.send({ embeds: [embed], components: [row] });
    } catch { /* الـ DM مقفول — نتجاهل */ }
}

// ── Log + transcript helpers (module scope) ──
// لازم يكونوا بره setup عشان performClose (module scope) يستخدمهم.

// ── Self-heal: تذاكر مفتوحة قناتها اتحذفت من الديسكورد يدوياً ──
// (مثال: أدمن مسح قناة التذكرة مش من البوت — الداتابيز تفضل شايلها "open"
//  والحد بتاع العضو بيضل مقفول. قبل أي عدّ نتأكد إن القناة موجودة ساعات،
//  والقنوات الميتة بتتقفل تلقائياً في الداتابيز فرافة العضو بترجعله فوراً.)
async function closeDeadChannelTickets(guild, userId = null) {
    const rows = userId
        ? listOpenTicketsForUser(db, guild.id, userId)
        : db.prepare("SELECT * FROM tickets WHERE guild_id=? AND status='open'").all(String(guild.id));
    const dead = [];
    for (const t of rows) {
        let alive = guild.channels.cache.has(String(t.channel_id));
        if (!alive) {
            // مش في الكاش — نتأكد عبر REST (الكاش ممكن يكون لحظة فات)
            alive = Boolean(await guild.channels.fetch(String(t.channel_id)).catch(() => null));
        }
        if (alive) continue;
        dead.push(t);
    }
    const deadCfg = getTicketsConfig(db, guild.id);
    for (const t of dead) {
        closeTicket(db, guild.id, t.number, '⚙️ اتقفلت تلقائياً — قناة التذكرة اتحذفت من الديسكورد');
        openTicketChannels.delete(String(t.channel_id));
        // الحذف المباشر (يدوي) برضه بيستحق فرصة اعتراض — نفس رسالة الـ DM (تقييم + اعتراض)
        await sendRatingDM(guild, t, deadCfg).catch(() => {});
    }
    if (dead.length) {
        console.log(`[tickets] auto-closed ${dead.length} dead-channel ticket(s) in "${guild.name}"`);
        await sendTicketLog(guild, getTicketsConfig(db, guild.id), new EmbedBuilder()
            .setTitle('🧹 تذكرة اتقفلت تلقائياً')
            .setColor(0x94a3b8)
            .setDescription(
                dead.map((t) => `• **#${t.number}** لـ <@${t.user_id}> — القناة اتحذفت يداوياً فالقفل اتسجل تلقائياً.`).join('\n')
            ).setTimestamp(), {});
    }
    return dead.length;
}

async function sendTicketLog(guild, cfg, embed, opts = {}) {
    const targetChannelId = cfg?.log_channel_id || process.env.TICKET_LOG_CHANNEL_ID || '1568910298679873557';
    const logCh = targetChannelId
        ? await guild.channels.fetch(targetChannelId).catch(() => null)
        : null;
    if (!logCh?.isTextBased?.()) return;

    let content;
    let allowedMentions;
    if (opts.ping) {
        // منشن لكل رول عنده صلاحية يشوف قناة اللوج
        // (صلاحيات القناة + الكاتيجوري المورّثة + أي رول Administrator)
        const ids = new Set();
        if (cfg?.staff_role_id && guild.roles.cache.has(cfg.staff_role_id)) {
            ids.add(String(cfg.staff_role_id));
        }
        // رتب الطاقم المسؤولة عن التذاكر (إدارة السيرفر) — دايماً بتتمنشن
        for (const id of ticketStaffRoleIds(guild, cfg)) ids.add(id);
        const consider = (channel) => {
            if (!channel?.permissionOverwrites) return;
            for (const ow of channel.permissionOverwrites.cache.values()) {
                if (ow.type !== OverwriteType.Role) continue;
                if (ow.id === guild.roles.everyone.id) continue;
                if (!guild.roles.cache.has(ow.id)) continue;
                if (ow.allow.has(PermissionFlagsBits.ViewChannel)) ids.add(ow.id);
            }
        };
        try {
            consider(logCh);
            consider(logCh.parent);
            for (const r of guild.roles.cache.values()) {
                if (r.id === guild.id || r.managed) continue;
                if (r.permissions.has(PermissionFlagsBits.Administrator)) ids.add(r.id);
            }
        } catch { /* نتجاوز */ }
        const list = [...ids];
        if (list.length) {
            content = list.map((id) => `<@&${id}>`).join(' ');
            allowedMentions = { parse: [], roles: list };
        }
    }

    await logCh.send({
        embeds: [embed],
        ...(content ? { content, allowedMentions } : {}),
    }).catch(() => {});
}

async function postTranscript(guild, ticket, cfg, reason) {
    const messages = listTicketMessages(db, ticket.channel_id);
    const updated  = getTicketByNumber(db, ticket.guild_id, ticket.number);
    const txt = formatTranscriptAsText(updated, messages);
    const html = formatTranscriptAsHtml(updated, messages);

    const targetChannelId = cfg?.log_channel_id || process.env.TICKET_LOG_CHANNEL_ID || '1568910298679873557';
    const logCh = targetChannelId
        ? await guild.channels.fetch(targetChannelId).catch(() => null)
        : null;
    if (!logCh?.isTextBased?.()) return;

    const transcriptEmbed = new EmbedBuilder()
        .setTitle(`📜 محادثة التذكرة #${ticket.number}`)
        .setColor(0x8b5cf6)
        .setDescription('تم إغلاق التذكرة — شكراً لتواصلك معنا 💜')
        .addFields(
            { name: 'العضو',       value: `<@${ticket.user_id}>`,                  inline: true },
            { name: 'القسم',       value: ticket.category ?? 'عام',                inline: true },
            { name: 'الموضوع',     value: ticket.subject ?? '—' },
            { name: 'السبب',       value: reason ?? '—' },
            { name: 'عدد الرسائل', value: `${messages.length}`,                    inline: true },
        )
        .setFooter({ text: '🎫 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • نظام التذاكر' })
        .setTimestamp();

    await logCh.send({
        embeds: [transcriptEmbed],
        files: [
            { name: `ticket-${ticket.number}.txt`,  attachment: Buffer.from(txt, 'utf8') },
            { name: `ticket-${ticket.number}.html`, attachment: Buffer.from(html, 'utf8') },
        ],
    }).catch(err => {
        console.error('[tickets] transcript post failed:', err.message);
    });
}

// تنفيذ الإغلاق الفعلي (بعد كتابة السبب في المودال)
//
// كل خطوة معزولة عن اللي بعدها: لو حصل أي فشل فرعي (نسخة محادثة، لوج، DM…)
// الإغلاق نفسه بيكمل للآخر — عشان التذكرة "تتغلق صح" ومانسيبش التفاعل معلّق.
async function performClose(guild, channel, cfg, ticket, reason, closer) {
    const reasonText = reason || 'بدون سبب';

    // 1) الأهم: علّم التذكرة مقفولة في الداتابيز (لو ده فشل، نرمي الخطأ)
    const closed = closeTicket(db, ticket.guild_id, ticket.number, reasonText);
    openTicketChannels.delete(String(ticket.channel_id));

    // 2) نسخة المحادثة (اختيارية)
    await postTranscript(guild, closed, cfg, reasonText)
        .catch((err) => console.error('[tickets] transcript failed:', err?.message ?? err));

    // تلخيص التذكرة بالذكاء الاصطناعي
    let aiSummary = null;
    try {
        const msgs = listTicketMessages(db, ticket.channel_id);
        if (msgs && msgs.length > 0) {
            aiSummary = await summarizeTicket(msgs).catch(() => null);
        }
    } catch (aiErr) {
        console.error('[tickets] AI summarize error:', aiErr?.message ?? aiErr);
    }

    // 3) لوج الإغلاق (اختياري)
    const closeLogEmbed = new EmbedBuilder()
        .setTitle(`🔒 إغلاق تذكرة #${ticket.number}`)
        .setColor(0xef4444)
        .addFields(
            { name: 'صاحب التذكرة', value: `<@${ticket.user_id}>`, inline: true },
            { name: 'بواسطة',       value: `<@${closer.id}>`,      inline: true },
            { name: 'السبب',        value: String(reason ?? '—').slice(0, 1024), inline: false },
            { name: '⏱️ زمن الفتح', value: relativeTime(ticket.created_at), inline: true },
        );
    if (aiSummary) {
        closeLogEmbed.addFields({ name: '🤖 ملخص الذكاء الاصطناعي', value: aiSummary.slice(0, 1024), inline: false });
    }
    closeLogEmbed.setFooter({ text: '🎫 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • نظام التذاكر' }).setTimestamp();

    await sendTicketLog(guild, cfg, closeLogEmbed)
        .catch((err) => console.error('[tickets] close log failed:', err?.message ?? err));

    // 4) قفل الروم كلياً (الإغلاق) مع الإبقاء عليه 5 دقايق
    await setTicketPermissions(guild, channel, ticket.user_id, cfg?.staff_role_id, true)
        .catch((err) => console.error('[tickets] close lock failed:', err?.message ?? err));

    // 5) غيّر حالة رسالة الترحيب + اقفل أزرارها
    await updateWelcomeState(channel, 'closed');

    const closingEmbed = new EmbedBuilder()
        .setTitle(`🔒 التذكرة #${ticket.number} اتقفلت`)
        .setColor(0xef4444)
        .setDescription(
            `**السبب:** ${String(reason ?? '—').slice(0, 1024)}\n\n` +
            '🗑️ هيتم حذف الروم خلال **5 دقائق**.\n' +
            'لو الإغلاق كان **بالغلط** — اضغط **🔓 إعادة فتح** قبل ما الروم يتشال.'
        )
        .setFooter({ text: '🎫 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • نظام التذاكر' })
        .setTimestamp();
    const reopenRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(TICKET_REOPEN_ID)
            .setLabel('🔓 إعادة فتح التذكرة')
            .setStyle(ButtonStyle.Primary),
    );
    await channel.send({ embeds: [closingEmbed], components: [reopenRow] }).catch(() => {});

    scheduleDelete(channel, ticket);
    await sendRatingDM(guild, ticket, cfg).catch(() => {});

    return closed;
}

// ── Permission helpers ──

function checkAdmin(interaction) {
    if (!interaction.inGuild?.()) return false;
    if (interaction.user.id === interaction.guild.ownerId) return true;
    return interaction.memberPermissions?.has?.(PermissionFlagsBits.Administrator) ?? false;
}

function checkStaff(interaction, cfg) {
    if (!interaction.inGuild?.()) return false;
    if (interaction.user.id === interaction.guild.ownerId) return true;
    if (interaction.memberPermissions?.has?.(PermissionFlagsBits.Administrator)) return true;
    return memberIsTicketStaff(interaction.member, interaction.guild, cfg);
}

function ticketFromInteraction(interaction) {
    if (!interaction.channel) return null;
    return getTicketByChannel(db, interaction.channel.id);
}

// ── Cog setup ──

export function setup(client) {

    if (!client.menuRegistry) client.menuRegistry = createMenuRegistry();
    const reg = client.menuRegistry;

    // ── بذر الكاش السريع: قنوات التذاكر المفتوحة من الداتابيز ──
    openTicketChannels.clear();
    for (const id of listOpenTicketChannels(db)) openTicketChannels.add(id);

    // ── /ticket-config set|view (admin) ────────────────────────
    // Modal-based editor because the legacy slash command had 6 options
    // and a single modal with 4 fields covers everything staff actually
    // touch (panel + log channels + max_active).
    reg.register({
        scope: 'mod', section: 'systems',
        id: 'ticket-config',
        label: '🎟️ إعدادات التذاكر',
        emoji: '🎟️',
        description: 'قناة البانل، قناة السجلات، الفئة، رتبة الطاقم، وحد التذاكر النشطة',
        usage: '/tokyo-admin → "إعدادات التذاكر" → تعديل',
        button: { customId: 'ticket:config:open', label: '🎟️ تعديل', style: 'Primary' },
        handler: async (ctx) => {
            const interaction = ctx.interaction;
            if (!interaction) return { ok: false, error: 'no interaction' };
            if (!checkAdmin(interaction)) {
                try { await interaction.deferReply({ ephemeral: true }); } catch {}
                return interaction.editReply({ content: '❌ هذا الأمر للإدارة فقط.' });
            }
            try { await interaction.deferReply({ ephemeral: true }); } catch {}
            const cfg = getTicketsConfig(db, interaction.guild.id);
            await interaction.editReply({
                embeds: [renderTicketConfigEmbed(cfg)],
                components: [ticketConfigEditRow],
            });
            return { ok: true };
        },
    });

    // ── Helpers rendered into mod-menu ────────────────────────

    function renderTicketConfigEmbed(cfg) {
        return new EmbedBuilder()
            .setTitle('⚙️ إعدادات التذاكر')
            .setColor(0x8b5cf6)
            .addFields(
                { name: 'قناة البانل',      value: cfg?.panel_channel_id ? `<#${cfg.panel_channel_id}>` : '—', inline: true },
                { name: 'قناة السجل',       value: cfg?.log_channel_id   ? `<#${cfg.log_channel_id}>`   : '—', inline: true },
                { name: 'الفئة',            value: cfg?.category_id      ? `<#${cfg.category_id}>`      : '—', inline: true },
                { name: 'رتبة الطاقم',      value: cfg?.staff_role_id    ? `<@&${cfg.staff_role_id}>`   : '—', inline: true },
                { name: 'رتب التذاكر (الإدارة)', value: [...TICKET_STAFF_ROLE_IDS].map(id => `<@&${id}>`).join(' ') || '—', inline: false },
                { name: 'حد التذاكر النشطة', value: `${cfg?.max_active_per_user ?? 1}`,                       inline: true },
            )
            .setTimestamp();
    }

    const ticketConfigEditRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('ticket:config:edit')
            .setLabel('✏️ تعديل الإعدادات')
            .setStyle(ButtonStyle.Primary),
    );

    // ── Modal opener & submit for ticket-config edit ───────────
    client.on('componentInteraction', async (interaction) => {
        if (interaction.isButton?.() && interaction.customId === 'ticket:config:edit') {
            if (!checkAdmin(interaction)) {
                return interaction.reply({
                    content: '❌ هذا الأمر للإدارة فقط.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            const cfg = getTicketsConfig(db, interaction.guild.id);
            const modal = new ModalBuilder()
                .setCustomId('ticket:config:modal')
                .setTitle('⚙️ تعديل إعدادات التذاكر');

            const panelF = new TextInputBuilder()
                .setCustomId('panel_channel')
                .setLabel('ID قناة البانل')
                .setStyle(TextInputStyle.Short)
                .setValue(cfg?.panel_channel_id ?? '')
                .setRequired(true);
            const logF = new TextInputBuilder()
                .setCustomId('log_channel')
                .setLabel('ID قناة السجل (اختياري)')
                .setStyle(TextInputStyle.Short)
                .setValue(cfg?.log_channel_id ?? '')
                .setRequired(false);
            const catF = new TextInputBuilder()
                .setCustomId('category')
                .setLabel('ID فئة التذاكر (اختياري)')
                .setStyle(TextInputStyle.Short)
                .setValue(cfg?.category_id ?? '')
                .setRequired(false);
            const maxF = new TextInputBuilder()
                .setCustomId('max_active')
                .setLabel('حد التذاكر النشطة (1-10)')
                .setStyle(TextInputStyle.Short)
                .setValue(`${cfg?.max_active_per_user ?? 1}`)
                .setRequired(true);
            modal.addComponents(
                new ActionRowBuilder().addComponents(panelF),
                new ActionRowBuilder().addComponents(logF),
                new ActionRowBuilder().addComponents(catF),
                new ActionRowBuilder().addComponents(maxF),
            );
            return interaction.showModal(modal);
        }

        if (interaction.isModalSubmit?.() && interaction.customId === 'ticket:config:modal') {
            if (!checkAdmin(interaction)) {
                return interaction.reply({
                    content: '❌ للإدارة فقط.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            const panel = interaction.fields.getTextInputValue('panel_channel').trim().replace(/[<>#]/g, '');
            const log   = interaction.fields.getTextInputValue('log_channel').trim().replace(/[<>#]/g, '');
            const cat   = interaction.fields.getTextInputValue('category').trim().replace(/[<>#]/g, '');
            const maxRaw = interaction.fields.getTextInputValue('max_active').trim();
            const maxVal = Math.min(10, Math.max(1, parseInt(maxRaw, 10) || 1));
            try { await interaction.deferReply({ ephemeral: true }); } catch {}
            const cfg = setTicketsConfig(db, interaction.guild.id, {
                panel_channel_id   : panel || null,
                log_channel_id     : log   || null,
                category_id        : cat   || null,
                max_active_per_user: maxVal,
            });
            await interaction.editReply({
                embeds: [
                    new EmbedBuilder()
                        .setTitle('✅ تم ضبط إعدادات التذاكر')
                        .setColor(0x22c55e)
                        .addFields(
                            { name: 'قناة البانل', value: `<#${cfg.panel_channel_id}>`, inline: true },
                            { name: 'قناة السجل',  value: cfg.log_channel_id ? `<#${cfg.log_channel_id}>` : '—', inline: true },
                            { name: 'الفئة',        value: cfg.category_id ? `<#${cfg.category_id}>` : '—', inline: true },
                            { name: 'حد التذاكر النشطة', value: `${cfg.max_active_per_user}`, inline: true },
                        )
                        .setTimestamp(),
                ],
            });
            return;
        }
    });

    // ملاحظة: sendTicketLog و postTranscript اتنقلوا للمستوى العام (module scope)
    // لأن performClose (كمان على المستوى العام) بينادي عليهم. لو فضلوا جوه
    // setup بيحصل: ReferenceError: postTranscript is not defined وقت إغلاق التذكرة.

    // ── Boot sweep: أي تذاكر مفتوحة قنواتها اتحذفت قبل الإقلاع → قفل تلقائي ──
    // (مهم: loadCogs بيشتغل جوه handler الـ ClientReady — يعني الحدث ولّى اطلق،
    //  فلو isReady=false منظّره على clientReady، غير كده نشغّله فوراً.)
    const runTicketBootSweep = async () => {
        for (const guild of client.guilds.cache.values()) {
            try { await closeDeadChannelTickets(guild); } catch (err) {
                console.error('[tickets] boot sweep failed:', err.message);
            }
        }
    };
    if (client.isReady?.()) void runTicketBootSweep();
    else client.once?.('clientReady', runTicketBootSweep);

    // ── Button: open a ticket directly (general category) ──

    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isButton?.()) return;
        if (interaction.customId !== TICKET_OPEN_BUTTON_ID) return;

        const guild = interaction.guild;
        if (!guild) return;
        const cfg = getTicketsConfig(db, guild.id);
        const categoryId = cfg?.category_id || process.env.TICKET_CATEGORY_ID || '1558924466954969098';

        // self-heal بقى جوه مودال الفتح بعد الـ defer — عشان showModal يفضل أول ACK فوري
        const openCount = listOpenTicketsForUser(db, guild.id, interaction.user.id).length;
        if (!canUserOpenTicket(openCount, cfg.max_active_per_user ?? 1)) {
            return interaction.reply({
                content: `❌ لديك تذكرة نشطة بالفعل. أغلقها قبل فتح تذكرة جديدة. (الحد: ${cfg.max_active_per_user ?? 1})`,
                flags: MessageFlags.Ephemeral,
            });
        }

        const categoryValue = 'general';
        const modal = new ModalBuilder()
            .setCustomId(`ticket_open_modal:${categoryValue}`)
            .setTitle('فتح تذكرة جديدة');

        const subjectInput = new TextInputBuilder()
            .setCustomId('subject')
            .setLabel('الموضوع (ملخص قصير)')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMaxLength(80);

        const detailInput = new TextInputBuilder()
            .setCustomId('detail')
            .setLabel('التفاصيل')
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
            .setMaxLength(1024);

        modal.addComponents(
            new ActionRowBuilder().addComponents(subjectInput),
            new ActionRowBuilder().addComponents(detailInput),
        );
        return interaction.showModal(modal);
    });

    // ── Select menu: open modal ──

    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isStringSelectMenu?.()) return;
        if (interaction.customId !== 'ticket_open_select') return;

        const guild = interaction.guild;
        if (!guild) return;
        const cfg = getTicketsConfig(db, guild.id);
        const categoryId = cfg?.category_id || process.env.TICKET_CATEGORY_ID || '1558924466954969098';

        const categoryValue = interaction.values?.[0] ?? 'general';
        // self-heal بقى جوه مودال الفتح بعد الـ defer — عشان showModal يفضل أول ACK فوري
        const openCount = listOpenTicketsForUser(db, guild.id, interaction.user.id).length;
        if (!canUserOpenTicket(openCount, cfg.max_active_per_user ?? 1)) {
            return interaction.reply({
                content: `❌ لديك تذكرة نشطة بالفعل. أغلقها قبل فتح تذكرة جديدة. (الحد: ${cfg.max_active_per_user ?? 1})`,
                flags: MessageFlags.Ephemeral,
            });
        }

        const modal = new ModalBuilder()
            .setCustomId(`ticket_open_modal:${categoryValue}`)
            .setTitle('فتح تذكرة جديدة');

        const subjectInput = new TextInputBuilder()
            .setCustomId('subject')
            .setLabel('الموضوع (ملخص قصير)')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMaxLength(80);

        const detailInput = new TextInputBuilder()
            .setCustomId('detail')
            .setLabel('التفاصيل')
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
            .setMaxLength(1024);

        modal.addComponents(
            new ActionRowBuilder().addComponents(subjectInput),
            new ActionRowBuilder().addComponents(detailInput),
        );
        return interaction.showModal(modal);
    });

    // ── Modal submit: actually create the ticket ──

    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isModalSubmit?.()) return;
        if (!interaction.customId.startsWith('ticket_open_modal:')) return;

        const guild = interaction.guild;
        if (!guild) return;
        const cfg = getTicketsConfig(db, guild.id);
        const categoryId = cfg?.category_id || process.env.TICKET_CATEGORY_ID || '1558924466954969098';
        const categoryValue = interaction.customId.split(':')[1] ?? 'general';
        const openStart = Date.now();

        // ⚡ ACK فوري خلال نافذة الـ 3 ثواني — كل اللي بعده (self-heal/قناة/صلاحيات/رسايل)
        //   بياخد REST غير متوقع؛ من غير defer ديسكورد بيرمي 10062 "Unknown interaction"
        //   والعميل بيثبّت "Something went wrong. Try again." رغم إن التذكرة اتفتحت فعلاً.
        let acked = false;
        try {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            acked = true;
        } catch (err) {
            console.error('[tickets] open defer failed (هنكمل فتح التذكرة برضه):', err?.message ?? err);
        }

        let channel = null;
        let finalized = false;
        let number = null;
        try {
            // self-heal: قفل تذاكر مفتوحة قنواتها اتحذفت يدوياً قبل العدّ النهائي
            await closeDeadChannelTickets(guild, interaction.user.id);
            const openCount = listOpenTicketsForUser(db, guild.id, interaction.user.id).length;
            if (!canUserOpenTicket(openCount, cfg.max_active_per_user ?? 1)) {
                if (acked) await interaction.editReply({
                    content: `❌ لديك تذكرة نشطة بالفعل. أغلقها قبل فتح تذكرة جديدة. (الحد: ${cfg.max_active_per_user ?? 1})`,
                }).catch(() => {});
                return;
            }

            const subject = interaction.fields.getTextInputValue('subject');
        const detail  = interaction.fields.getTextInputValue('detail');
        const fullSubject = `[${categoryValue}] ${subject}`;

        const reservation = reserveTicketNumber(db, {
            guild_id: guild.id,
            user_id: interaction.user.id,
            subject: fullSubject,
            category: categoryValue,
        });
        number = reservation.number;

        // ⚡ كل الـ overwrites بتتعمل مرة واحدة مع إنشاء القناة — بدل
        //   PATCH منفصل لكل رتبة (كل واحد REST متتالي) — ده كان أكبر نسبة من البطء.
        const everyoneOwId = guild.roles.everyone.id;
        const overwriteList = [
            { id: everyoneOwId, deny: [PermissionFlagsBits.ViewChannel] },
            { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] },
            { id: interaction.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages] },
        ];
        const seenOverwrites = new Set(overwriteList.map((ow) => String(ow.id)));
        if (cfg.staff_role_id && !seenOverwrites.has(String(cfg.staff_role_id))) {
            seenOverwrites.add(String(cfg.staff_role_id));
            overwriteList.push({ id: cfg.staff_role_id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] });
        }
        for (const roleId of ticketStaffRoleIds(guild, cfg)) {
            if (seenOverwrites.has(String(roleId))) continue;
            seenOverwrites.add(String(roleId));
            overwriteList.push({ id: roleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] });
        }
        const quarRoleId = getQuarantineRoleId(guild);
        if (quarRoleId && !seenOverwrites.has(String(quarRoleId))) {
            seenOverwrites.add(String(quarRoleId));
            overwriteList.push({ id: quarRoleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] });
        }

        channel = await guild.channels.create({
            name: `ticket-${number}-${interaction.user.username}`.slice(0, 90),
            type: ChannelType.GuildText,
            parent: categoryId,
            permissionOverwrites: overwriteList,
            reason: `Ticket #${number} opened by ${interaction.user.tag}`,
        }).catch(async (err) => {
            console.error('[tickets] channel create with category failed, retrying without parent:', err.message);
            return guild.channels.create({
                name: `ticket-${number}-${interaction.user.username}`.slice(0, 90),
                type: ChannelType.GuildText,
                permissionOverwrites: overwriteList,
                reason: `Ticket #${number} opened by ${interaction.user.tag} (fallback)`,
            }).catch(err2 => {
                console.error('[tickets] channel create fallback failed:', err2.message);
                return null;
            });
        });

        if (!channel) {
            releaseTicketNumber(db, guild.id, number);
            if (acked) await interaction.editReply({
                content: '❌ تعذّر إنشاء قناة التذكرة. تحقق من صلاحيات البوت.',
            }).catch(() => {});
            return;
        }

        finalizeTicketChannel(db, guild.id, number, channel.id);
        openTicketChannels.add(channel.id);
        finalized = true;

        const categoryLabel = {
            general:   '🛠️ مشكلة عامة',
            support:   '🧰 دعم فني',
            inquiry:   '❓ استفسار',
            complaint: '⚠️ شكوى',
            partner:   '🤝 طلب شراكة',
        }[categoryValue] || categoryValue;

        const createdTs = Math.floor(Date.now() / 1000);
        const welcome = new EmbedBuilder()
            .setTitle(`🎫 تذكرة #${number} — صندوق الدعم`)
            .setAuthor({
                name: `${interaction.user.tag} — صاحب التذكرة`,
                iconURL: interaction.user.displayAvatarURL(),
            })
            .setDescription(
                `أهلاً <@${interaction.user.id}> 👋\n` +
                'تذكرتك جاهزة — الطاقم بيشوفها من الاللآن وهيبدأ يتابعها.\n\n' +
                '**📌 إرشادات سريعة:**\n' +
                '> • اكتب تفاصيل مشكلتك **كاملة** هنا — والصور (screenshots) تساعد كتير\n' +
                '> • زرار **🔒 إغلاق التذكرة** بياخد سبب الإغلاق قبل التشيل\n' +
                '> • زرار **🙋‍♂️ استلام التذكرة** — الطاقم بيعلن فيه إنه بدا يرد عليك\n' +
                '> • زرار **📣 نداء المشرفين** بينبه الطاقم — مرة كل 15 دقيقة\n\n' +
                `🔐 _الروم ده خاص بيك وفريق الدعم بس — محدش غيره يشوفه._\n` +
                `⏱️ اتفتحت: <t:${createdTs}:R>`
            )
            .setColor(0xf59e0b) // 🟡 منتظرة
            .addFields(
                { name: '🏷️ القسم',    value: categoryLabel,                 inline: true },
                { name: '📝 الموضوع',  value: fullSubject.slice(0, 256),     inline: true },
                { name: '🟡 الحالة',   value: 'في انتظار الطاقم',             inline: true },
                { name: '📄 التفاصيل', value: detail.slice(0, 1024),          inline: false },
            )
            .setFooter({ text: `Ticket #${number} • نظام التذاكر` })
            .setTimestamp();

        // ── بطاقة تعريف العضو (تاريخ الديسكورد/السيرفر + التحذيرات) ──
        const member = interaction.member
            ?? await guild.members.fetch(interaction.user.id).catch(() => null);
        let profile = null;
        try { profile = member ? await buildProfileCard(guild, member) : null; } catch (pErr) {
            console.error('[tickets] profile card failed:', pErr?.message ?? pErr);
        }

        let welcomeMsg = null;
        try {
            welcomeMsg = await channel.send({
                embeds: profile ? [welcome, profile] : [welcome],
                components: buildTicketControlRow({ claimed_by: null }),
            });
        } catch (wErr) {
            console.error('[tickets] welcome embed send failed:', wErr?.message ?? wErr);
            try {
                welcomeMsg = await channel.send({
                    content: `🎫 تذكرة #${number} — أهلاً <@${interaction.user.id}> اكتب مشكلتك هنا والطاقم هيرد عليك.`,
                    components: buildTicketControlRow({ claimed_by: null }),
                });
            } catch (wErr2) {
                console.error('[tickets] welcome fallback send failed:', wErr2?.message ?? wErr2);
            }
        }
        if (welcomeMsg) welcomeMsgIds.set(channel.id, welcomeMsg.id);

        // 🤖 المساعد الذكي — توليد رد مساعدة فوري واقتراح حلول
        void (async () => {
            try {
                const aiAnswer = await autoAnswerTicket({
                    subject: fullSubject,
                    detail,
                    category: categoryValue,
                    username: interaction.user.username,
                });
                if (aiAnswer && channel) {
                    const aiEmbed = new EmbedBuilder()
                        .setTitle('🤖 حلول مقترحة أولية — 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋')
                        .setColor(0x38bdf8)
                        .setDescription(aiAnswer)
                        .setFooter({ text: 'تم إرسال هذا الرد آلياً للمساعدة السريعة لحين وصول فريق الدعم • TOKYO BOT' })
                        .setTimestamp();
                    await channel.send({ embeds: [aiEmbed] }).catch(() => {});
                }
            } catch (aiErr) {
                console.error('[tickets] AI auto-reply error:', aiErr?.message ?? aiErr);
            }
        })();

        // ── سجل فتح التذكرة (في الخلفية — مش معيّق — السرعة أهم) ──
        void sendTicketLog(guild, cfg, new EmbedBuilder()
            .setTitle(`🎫 تذكرة جديدة #${number}`)
            .setColor(0x22c55e)
            .addFields(
                { name: 'العضو',   value: `<@${interaction.user.id}>`, inline: true },
                { name: 'القسم',   value: categoryLabel,               inline: true },
                { name: 'الموضوع', value: fullSubject.slice(0, 1024),  inline: false },
            )
            .setFooter({ text: '🎫 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • نظام التذاكر' })
            .setTimestamp(), { ping: true }).catch((logErr) => console.error('[tickets] open log failed:', logErr?.message ?? logErr));

        if (acked) await interaction.editReply({
            content: `✅ تم فتح تذكرتك في <#${channel.id}>.`,
        }).catch(() => {});
        console.log(`[tickets] تذكرة #${number} اتفتحت كاملة في ${Date.now() - openStart}ms`);
        } catch (err) {
            console.error('[tickets] فشل فتح تذكرة جديدة:', err?.stack ?? err);
            // لو القناة اتعملت والإغلاق في الداتابيز لسه ماتسجلش → نمسحه ونرجّع الرقم
            if (channel && !finalized) {
                if (number != null) releaseTicketNumber(db, guild.id, number);
                await channel.delete('Ticket open failed').catch(() => {});
            }
            if (acked) await interaction.editReply({
                content: (channel && finalized)
                    ? `✅ اتفتحت تذكرتك في <#${channel.id}> — بس حصل خلل في تأكيد الخطوة الأخيرة. تقدر تكمّل الكلام عادي في القناة.`
                    : '❌ حصل خطأ أثناء فتح التذكرة — جرّب تاني بعد لحظات، ولو اتكررت كلّم الإدارة.',
            }).catch(() => {});
        }
    });

// ── In-ticket control buttons: close / claim / transcript / ping / transfer ──

    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isButton?.()) return;
        const id = interaction.customId;
        const CONTROL_IDS = new Set([
            TICKET_CLOSE_ID, TICKET_CLAIM_ID, TICKET_TRANSCRIPT_ID,
            TICKET_PINGSTAFF_ID, TICKET_TRANSFER_ID,
        ]);
        if (!CONTROL_IDS.has(id)) return;

        const guild = interaction.guild;
        if (!guild) return;
        const cfg = getTicketsConfig(db, guild.id);
        const ticket = ticketFromInteraction(interaction);
        if (!ticket) {
            return interaction.reply({
                content: 'لم يتم العثور على تذكرة لهذه القناة.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const isOwner = interaction.user.id === ticket.user_id;

        // ── إغلاق: تأكيد بكود (مودال سبب الإغلاق) ──
        if (id === TICKET_CLOSE_ID) {
            if (!isOwner && !checkStaff(interaction, cfg)) {
                return interaction.reply({
                    content: 'فقط صاحب التذكرة أو الطاقم.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            if (ticket.status !== 'open') {
                return interaction.reply({
                    content: 'التذكرة مقفولة بالفعل.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            const modal = new ModalBuilder()
                .setCustomId(`ticket_close_modal:${ticket.number}`)
                .setTitle(`🔒 إغلاق التذكرة #${ticket.number}`);
            const reasonInput = new TextInputBuilder()
                .setCustomId('close_reason')
                .setLabel('سبب الإغلاق')
                .setStyle(TextInputStyle.Paragraph)
                .setRequired(true)
                .setMaxLength(500);
            modal.addComponents(new ActionRowBuilder().addComponents(reasonInput));
            return interaction.showModal(modal);
        }

        // ── استلام (مع تحديث اللون للحالة) ──
        if (id === TICKET_CLAIM_ID) {
            if (!checkStaff(interaction, cfg)) {
                return interaction.reply({
                    content: 'الطاقم فقط.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            if (!canClaimTicket(ticket, interaction.user.id)) {
                return interaction.reply({
                    content: 'التذكرة مقفولة أو مستلمة من طاقم آخر.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            setTicketClaimed(db, ticket.guild_id, ticket.number, interaction.user.id);
            // ⚡ الرد يروح فوراً — updateWelcomeState/اللوج بياخدوا REST بعده
            const replyAck = interaction.reply({
                content: '🙋‍♂️ تم استلام التذكرة. الطاقم سيتابع معاك الآن.',
                flags: MessageFlags.Ephemeral,
            }).catch(() => {});
            try {
                await interaction.message.edit({ components: buildTicketControlRow({ claimed_by: interaction.user.id }) });
            } catch {}
            await updateWelcomeState(interaction.channel, 'claimed').catch(() => {});
            await sendTicketLog(guild, cfg, new EmbedBuilder()
                .setTitle(`🙋‍♂️ استلام تذكرة #${ticket.number}`)
                .setColor(0x22c55e)
                .addFields(
                    { name: 'صاحب التذكرة', value: `<@${ticket.user_id}>`,     inline: true },
                    { name: 'المستلِم',     value: `<@${interaction.user.id}>`, inline: true },
                )
                .setFooter({ text: '🎫 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • نظام التذاكر' })
                .setTimestamp()).catch(() => {});
            await replyAck;
            return replyAck;
        }

        // ── تحميل نسخة المحادثة (ملف .txt مباشر) ──
        if (id === TICKET_TRANSCRIPT_ID) {
            if (!isOwner && !checkStaff(interaction, cfg)) {
                return interaction.reply({
                    content: 'فقط صاحب التذكرة أو الطاقم.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            const msgs = listTicketMessages(db, ticket.channel_id);
            const updated = getTicketByNumber(db, ticket.guild_id, ticket.number);
            const txt = formatTranscriptAsText(updated, msgs);
            return interaction.reply({
                content: `📥 نسخة المحادثة — **${msgs.length}** رسالة`,
                files: [{ name: `ticket-${ticket.number}.txt`, attachment: Buffer.from(txt, 'utf8') }],
                flags: MessageFlags.Ephemeral,
            });
        }

        // ── نداء المشرفين (مرة كل 15 دقيقة) ──
        if (id === TICKET_PINGSTAFF_ID) {
            if (!isOwner && !checkStaff(interaction, cfg)) {
                return interaction.reply({
                    content: 'فقط صاحب التذكرة أو الطاقم.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            const last = pingCooldowns.get(interaction.channel.id) ?? 0;
            const waitMs = 15 * 60 * 1000 - (Date.now() - last);
            if (waitMs > 0) {
                return interaction.reply({
                    content: `⏳ استنى شوية — تقدر تنادي المشرفين تاني <t:${Math.floor((Date.now() + waitMs) / 1000)}:R>.`,
                    flags: MessageFlags.Ephemeral,
                });
            }
            pingCooldowns.set(interaction.channel.id, Date.now());
            const staffMentions = ticketStaffRoleIds(guild, cfg).map(id => `<@&${id}>`).join(' ');
            const staffMention = staffMentions || '@Staff';
            await interaction.channel.send(`📣 <@${interaction.user.id}> بينادي المشرفين المتاحين — ${staffMention}`);
            return interaction.reply({
                content: '📣 تم تنبيه المشرفين.',
                flags: MessageFlags.Ephemeral,
            });
        }

        // ── نقل الاستلام لمشرف آخر ──
        if (id === TICKET_TRANSFER_ID) {
            if (!checkStaff(interaction, cfg)) {
                return interaction.reply({
                    content: 'الطاقم فقط.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            if (ticket.status !== 'open') {
                return interaction.reply({
                    content: 'التذكرة مقفولة.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            if (!ticket.claimed_by) {
                return interaction.reply({
                    content: 'التذكرة لسه متاستلمتش — استلمها الأول.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            try { await interaction.deferReply({ flags: MessageFlags.Ephemeral }); } catch {}
            // ⚡ المرشحون من كاش الأعضاء + أعضاء رتب الطاقم مباشرة (بدون fetch كامل) —
            // ولو الكاش لسه غير مكتملة نعمل fetch مرة واحدة كاحتياط
            if (guild.members.cache.size < (guild.memberCount ?? 0)) {
                await guild.members.fetch().catch(() => null);
            }
            const seenIds = new Set();
            const candidates = [];
            const pushCandidate = (m) => {
                if (!m || m.user?.bot) return;
                if (seenIds.has(m.id)) return;
                seenIds.add(m.id);
                candidates.push(m);
            };
            for (const roleId of ticketStaffRoleIds(guild, cfg)) {
                const role = guild.roles.cache.get(roleId);
                if (!role) continue;
                for (const m of role.members.values()) pushCandidate(m);
            }
            for (const m of guild.members.cache.values()) {
                if (m.permissions?.has?.(PermissionFlagsBits.Administrator)) pushCandidate(m);
            }
            const opts = candidates
                .filter(m => memberIsTicketStaff(m, guild, cfg))
                .slice(0, 25)
                .map(m => ({ label: m.user.username, value: m.id }));
            if (!opts.length) {
                return interaction.editReply({ content: 'مفيش مشرفين متاحين للتحويل.' }).catch(() => {});
            }
            const select = new StringSelectMenuBuilder()
                .setCustomId(`ticket_transfer_select:${ticket.number}`)
                .setPlaceholder('🎯 اختر المشرف الجديد')
                .addOptions(opts);
            return interaction.editReply({
                content: '🔄 اختر المشرف اللي هيكمل مع العضو:',
                components: [new ActionRowBuilder().addComponents(select)],
            });
        }
    });

    // ── Modal: سبب الإغلاق → تنفيذ الإغلاق ──
    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isModalSubmit?.()) return;
        if (!interaction.customId.startsWith('ticket_close_modal:')) return;

        const guild = interaction.guild;
        if (!guild) return;
        const cfg = getTicketsConfig(db, guild.id);
        const number = Number(interaction.customId.split(':')[1]);
        const ticket = getTicketByNumber(db, guild.id, number);
        if (!ticket) {
            return interaction.reply({ content: 'التذكرة مش موجودة.', flags: MessageFlags.Ephemeral });
        }
        // إعادة التحقق قبل الإغلاق الفعلي — نفس فحص زر الإغلاق (959).
        const closeIsOwner = interaction.user.id === ticket.user_id;
        if (!closeIsOwner && !checkStaff(interaction, cfg)) {
            return interaction.reply({ content: 'فقط صاحب التذكرة أو الطاقم.', flags: MessageFlags.Ephemeral });
        }
        const reason = interaction.fields.getTextInputValue('close_reason')?.trim() || 'بدون سبب';
        try { await interaction.deferReply({ flags: MessageFlags.Ephemeral }); } catch {}
        try {
            await performClose(guild, interaction.channel, cfg, ticket, reason, interaction.user);
            return interaction.editReply({ content: `🔒 تم إغلاق التذكرة #${number}.` }).catch(() => {});
        } catch (err) {
            console.error(`[tickets] فشل إغلاق التذكرة #${number}:`, err?.stack ?? err);
            return interaction.editReply({
                content: `❌ حصلت مشكلة أثناء إغلاق التذكرة #${number} — حاول تاني.`,
            }).catch(() => {});
        }
    });

    // ── زر إعادة فتح التذكرة (خلال نافذة 5 دقايق) ──
    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isButton?.()) return;
        if (interaction.customId !== TICKET_REOPEN_ID) return;

        const guild = interaction.guild;
        if (!guild) return;
        const cfg = getTicketsConfig(db, guild.id);
        const ticket = ticketFromInteraction(interaction);
        if (!ticket) {
            return interaction.reply({ content: 'مفيش تذكرة للروم ده.', flags: MessageFlags.Ephemeral });
        }
        const isOwner = interaction.user.id === ticket.user_id;
        if (!isOwner && !checkStaff(interaction, cfg)) {
            return interaction.reply({ content: 'فقط صاحب التذكرة أو الطاقم.', flags: MessageFlags.Ephemeral });
        }
        if (ticket.status !== 'closed') {
            return interaction.reply({ content: 'التذكرة مفتوحة أصلاً.', flags: MessageFlags.Ephemeral });
        }
        try { await interaction.deferReply({ flags: MessageFlags.Ephemeral }); } catch {}
        reopenTicket(db, ticket.guild_id, ticket.number);
        openTicketChannels.add(String(ticket.channel_id));

        const timer = pendingCloses.get(interaction.channel.id);
        if (timer) { clearTimeout(timer); pendingCloses.delete(interaction.channel.id); }

        await setTicketPermissions(guild, interaction.channel, ticket.user_id, cfg?.staff_role_id, false);
        await updateWelcomeState(interaction.channel, 'pending');

        // امسح رسالة الإغلاق (اللي عليها زرار إعادة الفتح)
        try {
            const msgs = await interaction.channel.messages.fetch({ limit: 8 });
            for (const m of msgs.values()) {
                if (m.embeds?.some(e => String(e.title ?? '').includes('اتقفلت'))) {
                    await m.delete().catch(() => {});
                }
            }
        } catch {}

        await sendTicketLog(guild, cfg, new EmbedBuilder()
            .setTitle(`🔓 إعادة فتح تذكرة #${ticket.number}`)
            .setColor(0xf59e0b)
            .addFields(
                { name: 'بواسطة',   value: `<@${interaction.user.id}>`, inline: true },
                { name: 'السبب',    value: ticket.close_reason ?? '—',  inline: false },
            )
            .setFooter({ text: '🎫 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • نظام التذاكر' })
            .setTimestamp());

        return interaction.editReply({ content: '🔓 تمت إعادة فتح التذكرة بنجاح.' }).catch(() => {});
    });

    // ── Select: نقل الاستلام ──
    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isStringSelectMenu?.()) return;
        if (!interaction.customId.startsWith('ticket_transfer_select:')) return;

        const guild = interaction.guild;
        if (!guild) return;
        const cfg = getTicketsConfig(db, guild.id);
        const number = Number(interaction.customId.split(':')[1]);
        const ticket = getTicketByNumber(db, guild.id, number);
        const newStaff = interaction.values?.[0];
        if (!ticket || !newStaff) {
            return interaction.reply({ content: 'حصلت مشكلة أثناء النقل.', flags: MessageFlags.Ephemeral });
        }
        // إعادة التحقق قبل النقل الفعلي (زر النقل كان مقيّداً بالطاقم).
        if (!checkStaff(interaction, cfg)) {
            return interaction.reply({ content: 'هذا الإجراء للطاقم فقط.', flags: MessageFlags.Ephemeral });
        }
        try { await interaction.deferReply({ flags: MessageFlags.Ephemeral }); } catch {}
        transferTicketClaim(db, guild.id, number, newStaff);

        // حدّث أزرار التحكم في رسالة الترحيب
        try {
            const welcomeId = welcomeMsgIds.get(ticket.channel_id);
            if (welcomeId) {
                const ch = await interaction.client.channels.fetch(ticket.channel_id).catch(() => null);
                if (ch) {
                    const msg = await ch.messages.fetch(welcomeId).catch(() => null);
                    if (msg) await msg.edit({ components: buildTicketControlRow({ claimed_by: newStaff }) }).catch(() => {});
                }
            }
        } catch {}

        await sendTicketLog(guild, cfg, new EmbedBuilder()
            .setTitle(`🔄 نقل استلام تذكرة #${ticket.number}`)
            .setColor(0x3b82f6)
            .addFields(
                { name: 'صاحب التذكرة', value: `<@${ticket.user_id}>`, inline: true },
                { name: 'المشرف الجديد', value: `<@${newStaff}>`,       inline: true },
            )
            .setFooter({ text: '🎫 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • نظام التذاكر' })
            .setTimestamp());

        return interaction.editReply({ content: `🔄 تم نقل الاستلام إلى <@${newStaff}>.` }).catch(() => {});
    });

    // ── زر التقييم (من DM) → مودال النجوم ──
    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isButton?.()) return;
        if (!interaction.customId.startsWith('ticket_rating_btn:')) return;

        const number = Number(interaction.customId.split(':')[1]);
        const modal = new ModalBuilder()
            .setCustomId(`ticket_rating_modal:${number}`)
            .setTitle('⭐ تقييم خدمة الدعم');
        // ⚠️ ديسكورد (المودال API) مش بيقبل غير TextInput جوه المودالات —
        //    "Value of type must be one of (4,)" → السيليكت هنا كان بيطاير
        //    50035 Invalid Form Body وخلاص زرار التقييم ميشغّلش أبداً.
        //    التقييم بقى خانة نص بسيطة (رقم واحد من 1 لـ 5) بيتحقّق في الـ submit.
        const stars = new TextInputBuilder()
            .setCustomId('rating')
            .setLabel('عدد النجوم من 1 إلى 5')
            .setPlaceholder('⭐⭐⭐⭐⭐ = 5')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMinLength(1)
            .setMaxLength(1);
        const note = new TextInputBuilder()
            .setCustomId('rating_note')
            .setLabel('ملاحظاتك (اختياري)')
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(false)
            .setMaxLength(500);
        modal.addComponents(
            new ActionRowBuilder().addComponents(stars),
            new ActionRowBuilder().addComponents(note),
        );
        return interaction.showModal(modal);
    });

    // ── Submit التقييم → لوج في قناة لوج التذاكر ──
    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isModalSubmit?.()) return;
        if (!interaction.customId.startsWith('ticket_rating_modal:')) return;

        // The rating button arrives by DM, so interaction.guild is null here.
        // Resolve the guild from the stored ticket instead of dropping the rating.
        const number = Number(interaction.customId.split(':')[1]);
        const guild = interaction.guild
            ?? [...client.guilds.cache.values()]
                .find((g) => getTicketByNumber(db, g.id, number) !== null)
            ?? null;
        if (!guild) {
            return interaction.reply({ content: '✅ شكراً لتقييمك!', flags: MessageFlags.Ephemeral });
        }
        const cfg = getTicketsConfig(db, guild.id);
        const ticket = getTicketByNumber(db, guild.id, number);
        // discord.js exposes getStringSelectValues() for a modal String Select;
        // the old getSelectMenuValues() call didn't exist and always fell back to 5.
        // التقييم بقى TextInput — بنقري الرقم ونسيبه غير صالح → الافتراضي 5
        const rawStars = String(interaction.fields.getTextInputValue('rating') ?? '').trim();
        const parsedStars = Number(rawStars.slice(0, 1));
        let stars = (Number.isInteger(parsedStars) && parsedStars >= 1 && parsedStars <= 5)
            ? String(parsedStars)
            : '5';
        const note = interaction.fields.getTextInputValue('rating_note')?.trim() || '—';
        const starsEmoji = '⭐'.repeat(Math.min(5, Math.max(1, Number(stars) || 5)));
        try { await interaction.deferReply({ ephemeral: true }); } catch {}
        await sendTicketLog(guild, cfg, new EmbedBuilder()
            .setTitle('⭐ تقييم جديد')
            .setColor(0xf59e0b)
            .addFields(
                { name: 'التذكرة', value: `#${number}`,                                    inline: true },
                { name: 'العضو',   value: `<@${ticket?.user_id ?? interaction.user.id}>`,  inline: true },
                { name: 'التقييم', value: starsEmoji,                                      inline: true },
                { name: 'الملاحظة', value: String(note).slice(0, 1024) },
            )
            .setFooter({ text: '🎫 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • نظام التذاكر' })
            .setTimestamp());
        return interaction.editReply({ content: '✅ شكراً لتقييمك! 💜' });
    });

    // ── زر الاعتراض (من DM) → فتح تذكرة اعتراض + تنبيه كل المشرفين ──
    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isButton?.()) return;
        if (!interaction.customId.startsWith('ticket_appeal_btn:')) return;

        const number = Number(interaction.customId.split(':')[1]);
        // الاعتراض بيجي من الـ DM — نجيب السيرفر من التذكرة المخزنة
        const guild = interaction.guild
            ?? [...client.guilds.cache.values()].find((g) => getTicketByNumber(db, g.id, number) !== null)
            ?? null;
        if (!guild) {
            return interaction.reply({ content: 'التذكرة مش موجودة.', flags: MessageFlags.Ephemeral });
        }
        const cfg = getTicketsConfig(db, guild.id);
        const original = getTicketByNumber(db, guild.id, number);
        if (!original) {
            return interaction.reply({ content: 'التذكرة مش موجودة.', flags: MessageFlags.Ephemeral });
        }
        if (original.user_id !== interaction.user.id) {
            return interaction.reply({ content: '⚖️ الاعتراض يخص صاحب التذكرة الأصلية بس.', flags: MessageFlags.Ephemeral });
        }

        // ⚡ ACK فوري (نفس درس فلو الفتح — كل اللي بعده REST)
        const appealStart = Date.now();
        let acked = false;
        try {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            acked = true;
        } catch (errInEphem) {
            // الـ DM ممكن يرفض الـ ephemeral — نجرّب ack عادي قبل مانستسلم
            try {
                await interaction.deferReply();
                acked = true;
            } catch (err2) {
                console.error('[tickets] appeal defer failed (هنكمل برضه):', err2?.message ?? err2);
            }
        }

        let channel = null;
        let finalized = false;
        let resNum = null;
        try {
            const appealCatId = cfg?.category_id || process.env.TICKET_CATEGORY_ID || '1558924466954969098';
            // self-heal + حد التذاكر العادي
            await closeDeadChannelTickets(guild, interaction.user.id);
            const openCount = listOpenTicketsForUser(db, guild.id, interaction.user.id).length;
            if (!canUserOpenTicket(openCount, cfg.max_active_per_user ?? 1)) {
                if (acked) await interaction.editReply({
                    content: `❌ عندك تذكرة نشطة بالفعل — اقفلها الأول قبل الاعتراض. (الحد: ${cfg.max_active_per_user ?? 1})`,
                }).catch(() => {});
                return;
            }

            const reservation = reserveTicketNumber(db, {
                guild_id: guild.id,
                user_id: interaction.user.id,
                subject: `[appeal] اعتراض على نتيجة تذكرة #${original.number}`,
                category: 'appeal',
            });
            resNum = reservation.number;

            // ⚡ overwrites كلها مع الإنشاء — مفيش PATCH منفصل (سرعة)
            const everyoneIdA = guild.roles.everyone.id;
            const overwriteListA = [
                { id: everyoneIdA, deny: [PermissionFlagsBits.ViewChannel] },
                { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] },
                { id: interaction.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages] },
            ];
            const seenA = new Set(overwriteListA.map((ow) => String(ow.id)));
            if (cfg.staff_role_id && !seenA.has(String(cfg.staff_role_id))) {
                seenA.add(String(cfg.staff_role_id));
                overwriteListA.push({ id: cfg.staff_role_id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] });
            }
            for (const roleId of ticketStaffRoleIds(guild, cfg)) {
                if (seenA.has(String(roleId))) continue;
                seenA.add(String(roleId));
                overwriteListA.push({ id: roleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] });
            }
            const quarRoleIdA = getQuarantineRoleId(guild);
            if (quarRoleIdA && !seenA.has(String(quarRoleIdA))) {
                seenA.add(String(quarRoleIdA));
                overwriteListA.push({ id: quarRoleIdA, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] });
            }

            channel = await guild.channels.create({
                name: `appeal-${original.number}-${interaction.user.username}`.slice(0, 90),
                type: ChannelType.GuildText,
                parent: appealCatId,
                permissionOverwrites: overwriteListA,
                reason: `Ticket #${original.number} appeal opened by ${interaction.user.tag}`,
            }).catch(async (err) => {
                console.error('[tickets] appeal channel create with category failed, retrying without parent:', err.message);
                return guild.channels.create({
                    name: `appeal-${original.number}-${interaction.user.username}`.slice(0, 90),
                    type: ChannelType.GuildText,
                    permissionOverwrites: overwriteListA,
                    reason: `Ticket #${original.number} appeal opened by ${interaction.user.tag} (fallback)`,
                }).catch(err2 => {
                    console.error('[tickets] appeal channel create fallback failed:', err2.message);
                    return null;
                });
            });

            if (!channel) {
                releaseTicketNumber(db, guild.id, resNum);
                if (acked) await interaction.editReply({ content: '❌ تعذّر إنشاء قناة الاعتراض. تحقق من صلاحيات البوت.' }).catch(() => {});
                return;
            }

            finalizeTicketChannel(db, guild.id, resNum, channel.id);
            openTicketChannels.add(channel.id);
            finalized = true;

            // 🚨 أمر لكل المشرفين يجوا فوراً — "يأخذوا حق العضو لو الإغلاق كان ظلم"
            const staffIds = ticketStaffRoleIds(guild, cfg);
            const staffMentions = staffIds.map((id) => `<@&${id}>`).join(' ');
            const pingContent = staffMentions
                ? `🚨 **اعتراض جديد** — ${staffMentions}\nالعضو <@${interaction.user.id}> اعترض على إغلاق تذكرة **#${original.number}** — المطلوب: مراجعة فورية وقرار واضح، ولو القرار كان ظالم أو متحيّز **يتم إرجاع الحق للعضو**.`
                : `🚨 **اعتراض جديد**\nالعضو <@${interaction.user.id}> اعترض على إغلاق تذكرة **#${original.number}** — المطلوب: مراجعة فورية وقرار واضح، ولو القرار كان ظالم أو متحيّز **يتم إرجاع الحق للعضو**.`;
            await channel.send({
                content: pingContent,
                allowedMentions: staffMentions ? { roles: [...new Set(staffIds)] } : undefined,
            });

            const createdTs = Math.floor(Date.now() / 1000);
            const appealEmbed = new EmbedBuilder()
                .setTitle(`⚖️ اعتراض على نتيجة تذكرة #${original.number}`)
                .setAuthor({
                    name: `${interaction.user.tag} — صاحب التذكرة الأصلية`,
                    iconURL: interaction.user.displayAvatarURL(),
                })
                .setDescription(
                    'العضو حسّى إن إغلاق تذكرته كان غلط أو الحكم كان ظالم/متحيّز.\n\n' +
                    '**📌 إرشادات الطاقم:**\n' +
                    '> • راجعو تفاصيل التذكرة الأصلية قبل أي استنتاج\n' +
                    '> • استلموا التذكرة (🙋‍♂️) وحد يتابع الجلسة\n' +
                    '> • القرار النهائي يكتب هنا بوضوح — والحق يرجع لو ظلمت\n' +
                    '> • العضو ده محتاج ردّ أسرع من العادي — ده اعتراض رسمي\n\n' +
                    `⏱️ اتفتح: <t:${createdTs}:R>`
                )
                .setColor(0xef4444)
                .addFields(
                    { name: '🧾 التذكرة الأصلية',  value: `#${original.number}`, inline: true },
                    { name: '📝 موضوعها',          value: String(original.subject ?? '—').slice(0, 200), inline: true },
                    { name: '🔒 سبب إغلاقها',      value: String(original.close_reason ?? '—').slice(0, 900), inline: false },
                    { name: '⏱️ تقفلت يوم',         value: original.closed_at
                        ? `<t:${Math.floor(Date.parse(String(original.closed_at).replace(' ', 'T') + 'Z') / 1000)}:R>`
                        : '—', inline: true },
                )
                .setFooter({ text: `Ticket #${resNum} • نظام الاعتراض` })
                .setTimestamp();

            const member = interaction.member ?? await guild.members.fetch(interaction.user.id).catch(() => null);
            let profile = null;
            try { profile = member ? await buildProfileCard(guild, member) : null; } catch (pErr) {
                console.error('[tickets] appeal profile card failed:', pErr?.message ?? pErr);
            }

            let welcomeMsg = null;
            try {
                welcomeMsg = await channel.send({
                    embeds: profile ? [appealEmbed, profile] : [appealEmbed],
                    components: buildTicketControlRow({ claimed_by: null }),
                });
            } catch (wErr) {
                console.error('[tickets] appeal embed send failed:', wErr?.message ?? wErr);
                try {
                    welcomeMsg = await channel.send({
                        content: `⚖️ اعتراض على تذكرة #${original.number} — أهلاً <@${interaction.user.id}>، الطاقم هيراجع ويرد عليك هنا.`,
                        components: buildTicketControlRow({ claimed_by: null }),
                    });
                } catch (wErr2) {
                    console.error('[tickets] appeal fallback send failed:', wErr2?.message ?? wErr2);
                }
            }
            if (welcomeMsg) welcomeMsgIds.set(channel.id, welcomeMsg.id);

            // لوج الاعتراض في قناة لوج التذاكر — مع منشن الطاقم (في الخلفية مش معيّق)
            void sendTicketLog(guild, cfg, new EmbedBuilder()
                .setTitle(`⚖️ اعتراض جديد على تذكرة #${original.number}`)
                .setColor(0xef4444)
                .addFields(
                    { name: 'العضو',        value: `<@${interaction.user.id}>`, inline: true },
                    { name: 'تذكرة الاعتراض', value: `#${resNum}`,                inline: true },
                    { name: 'تقفلت بسبب',     value: String(original.close_reason ?? '—').slice(0, 900), inline: false },
                )
                .setFooter({ text: '🎫 𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • نظام الاعتراض' })
                .setTimestamp(), { ping: true }).catch((logErr) => console.error('[tickets] appeal log failed:', logErr?.message ?? logErr));

            if (acked) await interaction.editReply({
                content: `✅ اتفتح اعتراضك في <#${channel.id}> — وننبهنا المشرفين كله يجوا يراجعوا القرار.`,
            }).catch(() => {});
            console.log(`[tickets] اعتراض على تذكرة #${original.number} اتفتح في ${Date.now() - appealStart}ms`);
        } catch (err) {
            console.error('[tickets] فشل فتح اعتراض:', err?.stack ?? err);
            if (channel && !finalized) {
                if (resNum != null) releaseTicketNumber(db, guild.id, resNum);
                await channel.delete('Appeal open failed').catch(() => {});
            }
            if (acked) await interaction.editReply({
                content: (channel && finalized)
                    ? `✅ اتفتح الاعتراض في <#${channel.id}> — خلل صغير في الخطوة الأخيرة بس تقدر تكمّل عادي.`
                    : '❌ حصل خطأ أثناء فتح الاعتراض — جرّب تاني بعد لحظات ولو اتكررت كلّم الإدارة.',
            }).catch(() => {});
        }
    });

    // ── تنظيف رومات التذاكر المقفولة بعد إعادة تشغيل البوت ──
    // بنحترم نافذة إعادة الفتح (5 دقايق): اللي لسه جوه النافذة بنأجّل حذفه
    // بدل ما نمسحه فوراً مع إعادة التشغيل (ده اللي كان بيسبب "الجلتش").
    setTimeout(async () => {
        try {
            for (const g of client.guilds.cache.values()) {
                const closedTickets = db.prepare(
                    "SELECT * FROM tickets WHERE guild_id=? AND status='closed'"
                ).all(g.id);
                for (const t of closedTickets) {
                    const closedMs = Date.parse(String(t.closed_at || '').replace(' ', 'T') + 'Z');
                    const remaining = Number.isFinite(closedMs)
                        ? (closedMs + REOPEN_WINDOW_MS) - Date.now()
                        : 0;
                    const ch = await g.channels.fetch(t.channel_id).catch(() => null);
                    if (!ch?.deletable) continue;
                    if (remaining > 1000) {
                        // لسه في نافذة إعادة الفتح — جدول الحذف للباقي بس
                        scheduleDelete(ch, t, remaining);
                    } else {
                        await ch.delete(`Ticket #${t.number} purge after restart`).catch(() => {});
                    }
                }
            }
        } catch (err) {
            console.error('[tickets] closed-channel purge failed:', err.message);
        }
    }, 60 * 1000);

    // ── حذف القناة من برا البوت (يدوي) → يحسب فوراً ويترجع عليه كل حاجة ──
    // (قبل كده كان مستني محاولة فتح جديدة أو reboot — دلوقتي لحظي عشان نحسب الحذف س يع.)
    client.on('channelDelete', async (channel) => {
        try {
            if (!channel?.guildId) return;
            const ticket = getTicketByChannel(db, channel.id);
            if (!ticket || ticket.status !== 'open') return; // إغلاق عادي أو حذف من البوت نفسه
            const guild = client.guilds.cache.get(channel.guildId);
            if (!guild) return;
            const cfg = getTicketsConfig(db, guild.id);
            closeTicket(db, guild.id, ticket.number, '⚙️ اتقفلت تلقائياً — قناة التذكرة اتحذفت من الديسكورد');
            openTicketChannels.delete(String(channel.id));
            console.log(`[tickets] channelDelete → auto-closed #${ticket.number} (${guild.name})`);
            // تنفيذ كامل: DM فيه تقييم + زرار الاعتراض + لوج
            await sendRatingDM(guild, ticket, cfg).catch(() => {});
            await sendTicketLog(guild, cfg, new EmbedBuilder()
                .setTitle('🧹 تذكرة اتقفلت تلقائياً')
                .setColor(0x94a3b8)
                .setDescription(`• **#${ticket.number}** لـ <@${ticket.user_id}> — الأدمن حذف القناة يدوي، فقفلها اتسجل فوراً واتبعتله في الخاص زرار الاعتراض ⚖️.`)
                .setTimestamp()).catch(() => {});
        } catch (err) {
            console.error('[tickets] channelDelete handler failed:', err?.message ?? err);
        }
    });


    // ── Record every message in a ticket channel for transcripts ──

    client.on('messageCreate', async (message) => {
        if (message.author?.bot) return;
        if (!message.guild) return;
        // فحص الكاش أولاً — البحث في الداتابيز لكل رسالة في كل روم كان إهدار
        if (!openTicketChannels.has(message.channel.id)) return;
        const ticket = getTicketByChannel(db, message.channel.id);
        if (!ticket) return;
        if (!message.content && (!message.attachments || message.attachments.size === 0)) return;
        const attachment = message.attachments?.first?.();
        recordTicketMessage(db, {
            channel_id:     message.channel.id,
            author:         message.author.id,
            author_display: message.author.tag ?? message.author.username,
            content:        message.content ?? '',
            attachment_url: attachment?.url ?? null,
        });
    });
}
