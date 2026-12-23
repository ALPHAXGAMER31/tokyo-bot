// ═══════════════════════════════════════════════════════════════
//  🧭  cogs/menu.js — 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋 JS two-command hub dispatcher
//
//   Registers exactly TWO slash commands:
//
//     /tokyo        — member hub  (public, always visible)
//     /tokyo-admin  — admin/owner hub (Administrator permission only)
//
//   Every other cog keeps working, but none of them upload their own
//   slash command any more. Their features are reachable through the
//   hub buttons, which route to one of:
//
//     • the dynamic menu registry   (tickets/security/welcome/…)
//     • an internal slash command   (rank/leaderboard/stats/media/…)
//     • a modal + command           (suggest/play/reload/…)
//
//   On ready the cog wipes every stale command on the bot and
//   re-registers only the two hub commands.
// ═══════════════════════════════════════════════════════════════

import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} from 'discord.js';

import { createMenuRegistry } from '../lib/menu-registry.js';
import { resolveOwnerIds } from '../lib/owners.js';
import {
    buildHelpEmbed,
    buildStaffHelpEmbed,
    buildMasterRegistrationPlan,
    canUserAccessAdminAction,
} from '../lib/menu.js';
import {
    HUB_ACTIONS,
    PANELS,
    parseHubId,
    isHubId,
    buildPanelMessage,
    buildRow,
    backRow,
    mainPanelForScope,
    buildModal,
    readModal,
    parseModalId,
    isMediaGated,
    REMOVED_HUB_ACTIONS,
    BRAND_NAME,
    ADMIN_COLOR,
    OK_COLOR,
} from '../lib/hub.js';
import { buildPanelSelectMenu, buildPanelOpenButton } from '../lib/tickets.js';

// ── Helpers ──────────────────────────────────────────────────

// 👑 قائمة الأونرز — مصدر الحقيقة الواحد (lib/owners.js):
//  guild.ownerId أولًا (لو السيرفر معروف) ثم OWNER_IDS من الـenv.
function ownerIds(guild = null, client = null) {
    return resolveOwnerIds(client, guild);
}

// 🎵 موسيقى/قرآن: نشتغل بس لما MEDIA_ENABLED=true (نفس نمط
// ownerIds() — قراءة مباشرة من env؛ index.js هو اللي بيحمّل dotenv).
function mediaEnabled() {
    return process.env.MEDIA_ENABLED === 'true';
}

// 👑 هو مالك؟ (أشد صرامة من isAdmin) — مصدر الحقيقة الواحد (lib/owners.js):
//  guild.ownerId أولًا ثم OWNER_IDS من الـenv. نفس مرجع باقي البوابات
//  (owner-commands/leveling كلها بتستخدم resolveOwnerIds).
function isOwner(interaction) {
    const ids = ownerIds(interaction?.guild ?? null, interaction?.client ?? null);
    if (ids.length === 0) return false;
    const uid = interaction.user?.id
        ?? interaction.member?.user?.id
        ?? interaction.member?.id
        ?? null;
    return !!(uid && ids.includes(uid));
}

function ctxFrom(interaction) {
    return {
        guildName  : interaction.guild?.name ?? 'السيرفر',
        memberCount: interaction.guild?.memberCount ?? 0,
        mediaEnabled: mediaEnabled(),
    };
}

async function isAdmin(interaction) {
    let member = interaction.member ?? null;
    if (!member && interaction.guild && interaction.user) {
        member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
    }
    return canUserAccessAdminAction(member, { ownerIds: ownerIds(interaction?.guild ?? null, interaction?.client ?? null) });
}

function ephemeral(content) {
    return { content, flags: MessageFlags.Ephemeral };
}

function appendBackRow(payload, scope) {
    if (!payload || typeof payload !== 'object') return payload;
    const comps = Array.isArray(payload.components) ? payload.components.slice() : [];
    if (comps.length < 5) comps.push(backRow(scope));
    return { ...payload, components: comps };
}

// ── Synthetic interaction adapter ────────────────────────────
//
// Lets the hub run any legacy slash command "as if" the interaction
// were a chat-input command. We proxy the real component interaction
// and override only `options` + the reply methods, so every other
// property (guild, member, client, voice states, …) passes through
// untouched.

function makeOptionResolver({ subcommand = null, options = {} }) {
    const opt = { ...options };
    return {
        getSubcommand     : (required) => {
            if (subcommand) return subcommand;
            if (required) throw new Error('subcommand required');
            return null;
        },
        getSubcommandGroup: () => null,
        getString         : (n) => { const v = opt[n]; return v == null ? null : String(v); },
        getInteger        : (n) => { const v = opt[n]; if (v == null) return null; const i = parseInt(v, 10); return Number.isNaN(i) ? null : i; },
        getNumber         : (n) => { const v = opt[n]; if (v == null) return null; const i = Number(v); return Number.isNaN(i) ? null : i; },
        getBoolean        : (n) => { const v = opt[n]; if (v == null) return null; return v === true || ['true', '1', 'on', 'enable', 'enabled'].includes(String(v).toLowerCase()); },
        getUser           : (n) => opt[n] ?? null,
        getMember         : (n) => opt[n] ?? null,
        getChannel        : (n) => opt[n] ?? null,
        getRole           : (n) => opt[n] ?? null,
        getMentionable    : (n) => opt[n] ?? null,
        getAttachment     : (n) => opt[n] ?? null,
        getFocused        : () => null,
        get               : (n) => opt[n] ?? null,
        data              : [],
    };
}

function makeCommandProxy(real, { commandName, subcommand = null, options = {}, scope = 'public' }) {
    const overrides = {
        commandName,
        options: makeOptionResolver({ subcommand, options }),
        isChatInputCommand: () => true,
        isButton          : () => false,
        isModalSubmit     : () => false,
        isAnySelectMenu   : () => false,
        isStringSelectMenu: () => false,
        deferReply        : async (o = {}) => {
            if (real.deferred || real.replied) return;
            try { return await real.deferReply(o); } catch { /* already acknowledged */ }
        },
        reply: async (payload) => {
            const out = appendBackRow(payload, scope);
            if (real.deferred || real.replied) return real.editReply(out);
            return real.reply(out);
        },
        editReply: (payload) => real.editReply(appendBackRow(payload, scope)),
        followUp : (payload) => real.followUp(appendBackRow(payload, scope)),
        deferUpdate: async () => { try { return await real.deferUpdate(); } catch { /* ignore */ } },
        update: (payload) => real.update(payload),
        showModal: (m) => real.showModal(m),
    };

    return new Proxy(real, {
        get(target, prop, receiver) {
            if (prop in overrides) return overrides[prop];
            const value = Reflect.get(target, prop, receiver);
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
}

async function runCommand(client, interaction, name, { subcommand = null, options = {}, scope = 'public' } = {}) {
    const cmd = client.slashCommands?.get?.(name);
    if (!cmd || typeof cmd.execute !== 'function') {
        const payload = ephemeral(`❌ الميزة «${name}» غير متاحة حالياً.`);
        try {
            if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
            else await interaction.reply(payload);
        } catch { /* ignore */ }
        return;
    }
    const proxy = makeCommandProxy(interaction, { commandName: name, subcommand, options, scope });
    await cmd.execute(proxy, client);
}

// ── Rendering ────────────────────────────────────────────────

async function panelExtraRows(interaction, panelId) {
    if (panelId === 'public_tickets') {
        return [
            new ActionRowBuilder().addComponents(buildPanelSelectMenu()),
            new ActionRowBuilder().addComponents(buildPanelOpenButton()),
        ];
    }
    if (panelId === 'public_rooms' && await isAdmin(interaction)) {
        return [buildRow(['rooms-admin'], 'public')];
    }
    return [];
}

async function renderPanel(interaction, panelId) {
    const scope = (PANELS[panelId]?.scope) ?? 'public';
    try { await interaction.deferUpdate(); } catch {}
    const extra = await panelExtraRows(interaction, panelId);
    const msg = buildPanelMessage(panelId, ctxFrom(interaction), extra);
    return interaction.editReply({ embeds: msg.embeds, components: msg.components });
}

async function renderHelp(interaction, scope) {
    try { await interaction.deferUpdate(); } catch {}
    const ctx = ctxFrom(interaction);
    const embed = scope === 'admin'
        ? buildStaffHelpEmbed(ctx, interaction.client.menuRegistry)
        : buildHelpEmbed(ctx, interaction.client.menuRegistry);
    embed.setColor(scope === 'admin' ? ADMIN_COLOR : OK_COLOR).setFooter({ text: BRAND_NAME });
    return interaction.editReply({ embeds: [embed], components: [buildRow(['back'], scope)] });
}

// ── ⚠️ Confirmation step (ux/hub-redesign Task C) ────────────
//
// الإجراءات الخطرة (قفل السيرفر / إعادة تشغيل / إعادة تحميل /
// الصيانة / الإذاعة) مبتتنفذش على طول: الأول رسالة مؤقتة فيها
// ✅ تأكيد / ❌ إلغاء — نفس اللي دس هو الوحيد اللي يقدر يأكد
// (الرسالة ephemeral + المفتاح مربوط بـuserId)، والتأكيد بينتهي
// بعد 30 ثانية. ما بنغيّرش إيه اللي بيحصل بعدها إطلاقاً.
//
// 🧹 تصفير المستوى (level-reset) مش هنا — ليه مساره الخاص (ux/polish
// Task P): المودال الأول (عضو بس) → تأكيد ephemeral بيقول **مين** العضو
// ومستواه/XP الحالي → وبعدها التنفيذ. عشان المالك يأكد وهو شايف الهدف.

const CONFIRM_REQUIRED = new Set(['lockdown-on', 'restart', 'reload', 'maintenance', 'broadcast']);
const CONFIRM_TIMEOUT_MS = 30_000;

// إجراء → تأكيد. pending: `${userId}:${actionId}` →
//   { expiresAt: ms, ...توتار إضافي } (level-reset بيحمّل targetUser/memberName)
// استهلاك الاستخدام الواحد: get+delete على أول ضغطة (✅ أو ❌ أو منتهية).
const pendingConfirms = new Map();

// 🔬 للاختبارات بس — محاكاة انتهاء الصلاحية من غير انتظار 30 ثانية.
export const _pendingConfirms = pendingConfirms;

const CONFIRM_LABELS = {
    'lockdown-on': 'قفل السيرفر بالكامل (Lockdown)',
    'restart': 'إعادة تشغيل البوت',
    'reload': 'إعادة تحميل الـcogs',
    'maintenance': 'تبديل وضع الصيانة',
    'broadcast': 'إرسال إذاعة',
};

function confirmRow(actionId) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`at:admin:confirm:${actionId}`)
            .setLabel('تأكيد')
            .setEmoji('✅')
            .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
            .setCustomId(`at:admin:cancel:${actionId}`)
            .setLabel('إلغاء')
            .setEmoji('❌')
            .setStyle(ButtonStyle.Secondary),
    );
}

async function promptAdminConfirm(interaction, actionId) {
    pendingConfirms.set(
        `${interaction.user.id}:${actionId}`,
        { expiresAt: Date.now() + CONFIRM_TIMEOUT_MS },
    );
    const note = (actionId === 'maintenance' || actionId === 'broadcast' || actionId === 'reload')
        ? 'بعد التأكيد هتظهرلك نافذة تكتب فيها التفاصيل.'
        : 'بعد التأكيد هيتنفّد على طول.';
    return interaction.reply({
        content:
            `⚠️ **تأكيد مطلوب** — إنت عايز تنفّذ: **${CONFIRM_LABELS[actionId] ?? actionId}**\n` +
            `${note}\n` +
            'التأكيد صالح لمدة **30 ثانية**، ودوس ✅ تأكيد لو إنت متأكد.',
        components: [confirmRow(actionId)],
        flags: MessageFlags.Ephemeral,
    }).catch(() => {});
}

// 🧹 تصفير المستوى — التدفق الجديد (ux/polish Task P): المودال جمع العضو،
// وهنا بنعرض تأكيد ephemeral بيقول مين العضو بالظبط (اسم الظهور/التاق/ID
// والمستوى والـXP الحاليين) — وبعد ✅ بس بينفّذ نفس أمر reset-level
// (runCommand — مفيش منطق تصفير مكرر هنا).
async function startResetLevelConfirm(client, interaction, data, resolvedMembers) {
    const targetUser = data.options.user;
    const member = resolvedMembers?.get('user') ?? null;

    let rec = null;
    try { rec = client.levelingPeek?.(interaction.guild.id, targetUser.id) ?? null; } catch { rec = null; }

    const name = member?.displayName ?? targetUser.username ?? targetUser.id;
    const tag = targetUser.tag ?? targetUser.username ?? targetUser.id;
    const levelLine = (rec && (rec.level > 0 || rec.total_xp > 0))
        ? `📊 **الحالة الحالية:** Level ${rec.level} — ${rec.total_xp} XP`
        : '📊 **الحالة الحالية:** مفيش بيانات مستوى محفوظة للعضو ده.';

    pendingConfirms.set(
        `${interaction.user.id}:level-reset`,
        {
            expiresAt: Date.now() + CONFIRM_TIMEOUT_MS,
            targetUser,
            memberName: name,
        },
    );

    return interaction.reply({
        content:
            `⚠️ **تأكيد تصفير مستوى** — إنت عايز تصفّر مستوى العضو ده؟\n` +
            `👤 **العضو:** ${name} — ${tag} — ID: \`${targetUser.id}\`\n` +
            `${levelLine}\n` +
            'التصفير بيمسح كل الـXP والمستوى بتاعه، والتأكيد صالح لمدة **30 ثانية** — دوس ✅ تأكيد لو إنت متأكد.',
        components: [confirmRow('level-reset')],
        flags: MessageFlags.Ephemeral,
    }).catch(() => {});
}

async function handleConfirmButton(client, interaction, verb, actionId) {
    const key = `${interaction.user.id}:${actionId}`;
    const pending = pendingConfirms.get(key);
    pendingConfirms.delete(key);

    if (verb === 'cancel') {
        return interaction.reply(ephemeral('❌ اتلغى — مفيش حاجة اتحرّكت.')).catch(() => {});
    }

    // نفس الإجراء لازم يكون قائم ولسه صالح
    if (!pending || !pending.expiresAt || pending.expiresAt < Date.now()) {
        return interaction.reply(ephemeral('⌛ انتهت صلاحية التأكيد — دوس الزر الأصلي من جديد.')).catch(() => {});
    }

    const action = HUB_ACTIONS[actionId];
    if (!action) {
        return interaction.reply(ephemeral('❌ إجراء التأكيد مش معروف.')).catch(() => {});
    }

    // الحواجز بتتطبق تاني وقت التأكيد كمان
    if (action.scope === 'admin' && !(await isAdmin(interaction))) {
        return interaction.reply(ephemeral('❌ هذا الإجراء للإدارة والمالك فقط.')).catch(() => {});
    }
    if (action.ownerOnly && !isOwner(interaction)) {
        return interaction.reply(ephemeral('❌ ده للمالك فقط.')).catch(() => {});
    }

    // 🧹 تصفير المستوى: العضو اتحسم في المودال ومتخزن في التأكيد —
    // نفّذ نفس أمر reset-level (بدون مودال تاني).
    if (actionId === 'level-reset') {
        if (!pending.targetUser) {
            return interaction.reply(ephemeral('❌ إجراء التأكيد مش معروف.')).catch(() => {});
        }
        try {
            await interaction.update({ content: '✅ اتأكد — جاري التنفيذ…', components: [] });
        } catch { /* ignore */ }
        return runCommand(client, interaction, 'reset-level', { options: { user: pending.targetUser }, scope: 'admin' });
    }

    if (action.kind === 'modal') {
        // النموذج بيتفتح من التفاعل الجديد الفاضي
        return interaction.showModal(buildModal(action.target));
    }

    // cmd/reg: علام «جاري التنفيذ» ثم ننفّذ — مُخرج الأمر هيعوّض الرسالة
    try {
        await interaction.update({ content: '✅ اتأكد — جاري التنفيذ…', components: [] });
    } catch { /* ignore */ }
    return runResolvedAction(client, interaction, action);
}

// ── Resolved action execution (cmd / reg / modal) ─────────────

async function runResolvedAction(client, interaction, action) {
    switch (action.kind) {
        case 'reg': {
            const registry = client.menuRegistry;
            const item = registry?.findByCustomId?.(action.target) ?? null;
            if (!item) {
                return interaction.reply(ephemeral('⚠️ هذه الميزة غير مسجّلة (تأكد أن الـcog اتحمّل).')).catch(() => {});
            }
            // Strong gate: rooms-admin must be used by administrators
            if ((action.target === 'pc:admin' || item.id === 'rooms-admin')) {
                const isAdm = await isAdmin(interaction);
                if (!isAdm) {
                    return interaction.reply(ephemeral('❌ هذه الميزة للإدارة فقط.')).catch(() => {});
                }
            }
            const result = await registry.dispatch(action.target, {
                interaction,
                item,
                ownerIds: ownerIds(interaction?.guild ?? null, interaction?.client ?? null),
            });
            if (result?.ok === false) {
                const payload = ephemeral(`❌ ${result.error ?? 'فشل تنفيذ الإجراء'}`);
                try {
                    if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
                    else await interaction.reply(payload);
                } catch {}
            }
            return;
        }

        case 'cmd':
            return runCommand(client, interaction, action.target, {
                subcommand: action.subcommand ?? null,
                options: action.options ?? {},
                scope: action.scope,
            });

        case 'modal': {
            const modal = buildModal(action.target);
            if (!modal) return interaction.reply(ephemeral('❌ النموذج غير متاح.')).catch(() => {});
            return interaction.showModal(modal);
        }

        default:
            return interaction.reply(ephemeral('❌ إجراء غير مدعوم.')).catch(() => {});
    }
}

// ── Button router ────────────────────────────────────────────

async function handleHubButton(client, interaction, parsed) {
    // ⚠️ أزرار التأكيد/الإلغاء (at:admin:confirm:<actionId>) — بنقرا الـcustomId
    // كامل قبل ما parseHubId يقطع الـpayload.
    const confirm = /^at:admin:(confirm|cancel):([a-z0-9_-]+)$/.exec(interaction.customId ?? '');
    if (confirm) {
        return handleConfirmButton(client, interaction, confirm[1], confirm[2]);
    }

    const { scope, id } = parsed;

    if (id === 'back') {
        return renderPanel(interaction, mainPanelForScope(scope));
    }

    const action = HUB_ACTIONS[id];
    if (!action) {
        // أزرار نسخ قديمة من اللوحة (اتحذفت) — رد لطيف بدل «زر غير معروف».
        if (REMOVED_HUB_ACTIONS.has(id)) {
            const hint = scope === 'admin' ? '/tokyo-admin' : '/tokyo';
            return interaction.reply(ephemeral(`الزر ده اتشال — اكتب ${hint} من جديد 🧭`)).catch(() => {});
        }
        return interaction.reply(ephemeral('❌ زر غير معروف.')).catch(() => {});
    }

    // 🎵 الموسيقى والقرآن: مش متاحين لما MEDIA_ENABLED غير مفعّل —
    // بيشملهم الأزرار الجاية من اللوحة الحالية وأي أزرار قديمة في رسائل موجودة.
    if (isMediaGated(id, { mediaEnabled: mediaEnabled() })) {
        return interaction.reply(ephemeral('❌ الموسيقى والقرآن مقفولين حالياً — الميزة مش مفعّلة من الإعدادات.')).catch(() => {});
    }

    if (action.scope === 'admin' && !(await isAdmin(interaction))) {
        return interaction.reply(ephemeral('❌ هذا الإجراء للإدارة والمالك فقط.')).catch(() => {});
    }

    // 👑 أدوات المالك — من غير المالك: مفيش تنفيذ ولا تأكيد
    if (action.ownerOnly && !isOwner(interaction)) {
        return interaction.reply(ephemeral('❌ ده للمالك فقط.')).catch(() => {});
    }

    // ⚠️ الإجراءات الخطرة بتمر على شاشة التأكيد أولاً
    if (CONFIRM_REQUIRED.has(id)) {
        return promptAdminConfirm(interaction, id);
    }

    switch (action.kind) {
        case 'nav':
            if (isMediaGated(action.target, { mediaEnabled: mediaEnabled() })) {
                return interaction.reply(ephemeral('❌ الموسيقى والقرآن مقفولين حالياً — الميزة مش مفعّلة من الإعدادات.')).catch(() => {});
            }
            // 👑 لوحة المالك نفسها — للمالك بس
            if (action.ownerOnly && !isOwner(interaction)) {
                return interaction.reply(ephemeral('❌ دي لوحة المالك بس.')).catch(() => {});
            }
            return renderPanel(interaction, action.target);

        case 'help':
            return renderHelp(interaction, action.scope);

        case 'reg':
        case 'cmd':
        case 'modal':
            return runResolvedAction(client, interaction, action);

        default:
            return interaction.reply(ephemeral('❌ إجراء غير مدعوم.')).catch(() => {});
    }
}

// ── Modal router ─────────────────────────────────────────────

async function handleHubModal(client, interaction, modalName) {
    let data;
    try {
        data = readModal(modalName, interaction.fields);
    } catch (err) {
        return interaction.reply(ephemeral(`❌ ${err?.message ?? 'فشل قراءة النموذج'}`)).catch(() => {});
    }
    if (!data) return interaction.reply(ephemeral('❌ نموذج غير معروف.')).catch(() => {});

    // Resolve channel-id fields into real channel objects.
    for (const key of data.resolveChannel ?? []) {
        const raw = String(data.options[key] ?? '').replace(/[<#>]/g, '');
        let ch = null;
        try { ch = await interaction.guild?.channels?.fetch(raw); } catch { ch = null; }
        if (ch) data.options[key] = ch;
        else {
            return interaction.reply(ephemeral('❌ القناة غير موجودة أو الـID غير صحيح.')).catch(() => {});
        }
    }

    // Resolve user fields (mention or raw ID) into real user objects.
    const resolvedMembers = new Map();
    for (const key of data.resolveUser ?? []) {
        const raw = String(data.options[key] ?? '').replace(/[<@!>]/g, '').trim();
        if (!/^\d{15,21}$/.test(raw)) {
            return interaction.reply(ephemeral('❌ العضو غير صحيح — اكتب منشن للعضو أو الـID الرقمي بتاعه.')).catch(() => {});
        }
        const member = await interaction.guild?.members?.fetch(raw).catch(() => null);
        if (!member) {
            return interaction.reply(ephemeral('❌ العضو مش موجود في السيرفر — تأكد من المنشن أو الـID.')).catch(() => {});
        }
        resolvedMembers.set(key, member);
        data.options[key] = member.user;
    }

    // Public modals allowed for all members
    const PUBLIC_MODALS = new Set(['suggest', 'play', 'search', 'ai', 'eco-pay', 'eco-buy', 'eco-coinflip']);
    const isPublic = PUBLIC_MODALS.has(data.name);

    if (!isPublic && !(await isAdmin(interaction))) {
        return interaction.reply(ephemeral('❌ هذا الإجراء للإدارة والمالك فقط.')).catch(() => {});
    }

    // 🧹 تصفير المستوى (ux/polish Task P): المودال بيحسم العضو الأول،
    //  وبعدين تأكيد بيقول مين العضو بالظبط — والتنفيذ بعد ✅ بس.
    if (data.name === 'reset-level') {
        return startResetLevelConfirm(client, interaction, data, resolvedMembers);
    }

    try {
        await runCommand(client, interaction, data.name, { options: data.options, scope: isPublic ? 'public' : 'admin' });
    } catch (err) {
        const payload = ephemeral(`❌ ${err?.message ?? 'فشل تنفيذ الإجراء'}`);
        try {
            if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
            else await interaction.reply(payload);
        } catch {}
    }
}

// ═══════════════════════════════════════════════════════════════
//  Cog setup
// ═══════════════════════════════════════════════════════════════

export async function setup(client) {
    if (!client.menuRegistry) client.menuRegistry = createMenuRegistry();
    if (!client.slashCommands) client.slashCommands = new Map();

    const plan = buildMasterRegistrationPlan();

    // ── /tokyo ──────────────────────────────────────────────────
    const aoCmd = {
        data: plan.keep[0].data,
        async execute(interaction) {
            try {
                if (!interaction.deferred && !interaction.replied) {
                    await interaction.deferReply({ ephemeral: false });
                }
            } catch { /* already deferred */ }
            const msg = buildPanelMessage('public_home', ctxFrom(interaction), [], { mediaEnabled: mediaEnabled() });
            return interaction.editReply({ embeds: msg.embeds, components: msg.components });
        },
    };

    // ── /tokyo-admin ────────────────────────────────────────────
    const atAdminCmd = {
        data: plan.keep[1].data,
        async execute(interaction) {
            if (!(await isAdmin(interaction))) {
                try {
                    if (!interaction.deferred && !interaction.replied) {
                        await interaction.deferReply({ ephemeral: true });
                    }
                } catch {}
                return interaction.editReply({ content: '❌ اللوحة دي للأدمن والمالك فقط.' });
            }
            try {
                if (!interaction.deferred && !interaction.replied) {
                    await interaction.deferReply({ ephemeral: true });
                }
            } catch {}
            const ctx = { ...ctxFrom(interaction), ownerIs: isOwner(interaction) };
            const msg = buildPanelMessage('admin_home', ctx, [], { mediaEnabled: mediaEnabled(), ownerIs: isOwner(interaction) });
            return interaction.editReply({ embeds: msg.embeds, components: msg.components });
        },
    };

    client.slashCommands.set(aoCmd.data.name,      aoCmd);
    client.slashCommands.set(atAdminCmd.data.name, atAdminCmd);

    // ── Command registration is owned by index.js ────────────
    //
    // index.js#syncCommands() uploads ONLY the allow-listed hub
    // commands (ALLOWED_COMMAND_NAMES) to Discord and clears the
    // rest. We deliberately do NOT register here as well — running
    // two registration paths on startup raced and could wipe the
    // freshly-uploaded guild commands.
    if (plan.keep.length !== 2) {
        console.warn('⚠️  [menu] expected exactly 2 hub commands in the registration plan');
    }

    // ── Interaction router ───────────────────────────────────
    client.on?.('interactionCreate', async (interaction) => {
        try {
            if (interaction.isChatInputCommand?.()) return;

            // Modals first (their customId also starts with "at:").
            if (interaction.isModalSubmit?.()) {
                const modalName = parseModalId(interaction.customId);
                if (modalName) await handleHubModal(client, interaction, modalName);
                return;
            }

            if (interaction.isButton?.() && isHubId(interaction.customId)) {
                const parsed = parseHubId(interaction.customId);
                if (parsed) await handleHubButton(client, interaction, parsed);
                return;
            }
        } catch (err) {
            console.error('⚠️  [menu] interaction error:', err?.message ?? err);
            const payload = ephemeral(`❌ ${err?.message ?? 'حصل خطأ غير متوقع'}`);
            try {
                if (interaction.isRepliable?.() && !interaction.replied && !interaction.deferred) {
                    await interaction.reply(payload);
                } else if (interaction.deferred) {
                    await interaction.editReply({ content: payload.content });
                }
            } catch { /* ignore */ }
        }
    });
}
