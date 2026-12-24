// zzz_server_defaults.js
// Reconciles the configured guild's core bot settings on every boot.
// This keeps punisher, tickets, private categories, and commands
// usable after a restart or a fresh ephemeral Render filesystem.
import { openDb as openDbCommon } from '../lib/db-common.js';
import { DATA_DIR, ensureDataDir } from '../lib/data-dir.js';
import { join } from 'path';
import { ChannelType, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionFlagsBits } from 'discord.js';
import { writeFileSync, existsSync } from 'node:fs';
import { initTicketsSchema } from '../lib/tickets-db.js';
import {
    buildPanelEmbed,
    buildPanelSelectMenu,
    buildPanelOpenButton,
    TICKET_OPEN_BUTTON_ID,
} from '../lib/tickets.js';

import { GUILD_ID } from '../config.js';
import { allRankRoleDefs } from '../lib/tokyo-ranks.js';
const COMMAND_CHANNEL_ID = process.env.COMMAND_CHANNEL_ID || '1558936639731015763';            // 🤖│أوامر-البوت
const SECURITY_LOG_CHANNEL_ID = process.env.SECURITY_LOG_CHANNEL_ID || '1558936639731015763';  // 📋│اللوجات
const PUNISHER_LOG_CHANNEL_ID = process.env.PUNISHER_LOG_CHANNEL_ID || '1558936639731015763';  // 📋│اللوجات
const TICKET_CATEGORY_ID = process.env.TICKET_CATEGORY_ID || '1558924466954969098';
const TICKET_LOG_CHANNEL_ID = process.env.TICKET_LOG_CHANNEL_ID || '1568910298679873557';      // لوج-التذاكر
const TICKET_PANEL_CHANNEL_ID = process.env.TICKET_PANEL_CHANNEL_ID || '1562870763143299132';  // 🎫│open-ticket
const SUPPORT_ROLE_IDS = (process.env.TICKET_STAFF_ROLE_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const VERIFIED_ROLE_ID = process.env.VERIFIED_ROLE_ID || '1558925386786799687';                // ✅ | Verified
const UNVERIFIED_ROLE_ID = process.env.UNVERIFIED_ROLE_ID || '1558925400384733264';            // ❌ | Unverified
const MEMBER_ROLE_ID = process.env.MEMBER_ROLE_ID || '1585297333426327613';                     // 𝑴𝑬𝑴𝑩𝑬𝑹

function openDb(file, baseDir = DATA_DIR) {
    ensureDataDir(baseDir);
    return openDbCommon(join(baseDir, file));
}

function resolveTicketCategory(client) {
    const guild = client.guilds.cache.get(GUILD_ID);
    if (!guild) return TICKET_CATEGORY_ID;
    const byName = guild.channels.cache.find((channel) =>
        channel.type === ChannelType.GuildCategory &&
        (channel.name.includes('TICKETS') || channel.name.includes('التذاكر'))
    );
    return TICKET_CATEGORY_ID || byName?.id || null;
}

function reconcileTickets(client) {
    const db = openDb('tickets.sqlite');
    try {
        initTicketsSchema(db); // نظمن إن الجداول موجودة قبل أي إدخال
        const categoryId = resolveTicketCategory(client);
        // Seed on first boot (fresh ephemeral FS), but never revert an already
        // configured value: log_channel_id / staff_role_id are edited from the
        // dashboard (lib/dashboard.js DASHBOARD_FIELDS), so clobbering them here
        // silently rolled back every admin change on the next restart.
        db.prepare(`
            INSERT INTO tickets_config (
                guild_id, panel_channel_id, log_channel_id, category_id, staff_role_id, max_active_per_user
            ) VALUES (?, ?, ?, ?, ?, 1)
            ON CONFLICT(guild_id) DO UPDATE SET
                panel_channel_id = COALESCE(excluded.panel_channel_id, tickets_config.panel_channel_id),
                log_channel_id   = COALESCE(tickets_config.log_channel_id, excluded.log_channel_id),
                category_id      = COALESCE(excluded.category_id, tickets_config.category_id),
                staff_role_id    = COALESCE(tickets_config.staff_role_id, excluded.staff_role_id)
        `).run(
            GUILD_ID,
            TICKET_PANEL_CHANNEL_ID,
            TICKET_LOG_CHANNEL_ID,
            categoryId,
            SUPPORT_ROLE_IDS[0] ?? null,
        );

        if (!categoryId) console.log('⚠️ [Defaults] ticket category not resolved; existing category config preserved');
    } finally {
        db.close();
    }
}

function reconcilePrivateCategories() {
    const db = openDb('private_categories.db');
    try {
        // Seed on first boot only: handleSetLogChannel() (/tokyo panel) writes this
        // value, so an unconditional upsert silently reverted the admin's chosen
        // log channel on every restart (same defect M15 fixed for tickets_config).
        db.prepare(`
            INSERT INTO private_config (guild_id, log_channel_id)
            VALUES (?, ?)
            ON CONFLICT(guild_id) DO UPDATE SET
                log_channel_id = COALESCE(private_config.log_channel_id, excluded.log_channel_id)
        `).run(GUILD_ID, SECURITY_LOG_CHANNEL_ID);
    } finally {
        db.close();
    }
}

function reconcileCommandChannel() {
    const db = openDb('cmd_channels.db');
    try {
        db.prepare(`
            INSERT INTO command_channels (guild_id, channel_id, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(guild_id) DO UPDATE SET
                channel_id = excluded.channel_id,
                updated_at = excluded.updated_at
        `).run(GUILD_ID, COMMAND_CHANNEL_ID, new Date().toISOString());
    } finally {
        db.close();
    }
}


async function reconcileTicketPanel(client) {
    const guild = client.guilds.cache.get(GUILD_ID);
    if (!guild) return;
    const channel = await guild.channels.fetch(TICKET_PANEL_CHANNEL_ID).catch(() => null);
    if (!channel?.isTextBased?.()) return;

    try {
        const messages = await channel.messages.fetch({ limit: 10 }).catch(() => null);
        const hasPanel = messages?.some((m) =>
            m.author.id === client.user.id &&
            m.components?.some((row) =>
                row.components?.some((c) => c.customId === TICKET_OPEN_BUTTON_ID || c.customId === 'ticket_open_select')
            )
        );

        if (!hasPanel) {
            console.log(`[Defaults] Ticket panel missing in <#${TICKET_PANEL_CHANNEL_ID}>, posting fresh panel...`);
            const embed = buildPanelEmbed({ guildName: guild.name, thumbnailUrl: guild.iconURL() });
            const selectRow = new ActionRowBuilder().addComponents(buildPanelSelectMenu());
            const buttonRow = new ActionRowBuilder().addComponents(buildPanelOpenButton());
            await channel.send({ embeds: [embed], components: [selectRow, buttonRow] });
            console.log(`[Defaults] Ticket panel posted successfully in <#${TICKET_PANEL_CHANNEL_ID}>`);
        }
    } catch (err) {
        console.error(`[Defaults] Failed to reconcile ticket panel: ${err.message}`);
    }
}


function reconcileSuggestions() {
    const db = openDb('suggestions.sqlite');
    try {
        db.prepare(`
            CREATE TABLE IF NOT EXISTS suggestions_config (
                guild_id           TEXT PRIMARY KEY,
                channel_id         TEXT,
                archive_channel_id TEXT,
                staff_role_id      TEXT,
                allow_self_vote    INTEGER NOT NULL DEFAULT 0,
                updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
            )
        `).run();
        db.prepare(`
            INSERT INTO suggestions_config (guild_id, channel_id, staff_role_id)
            VALUES (?, ?, ?)
            ON CONFLICT(guild_id) DO UPDATE SET
                channel_id = COALESCE(suggestions_config.channel_id, excluded.channel_id),
                staff_role_id = COALESCE(suggestions_config.staff_role_id, excluded.staff_role_id)
        `).run(GUILD_ID, process.env.SUGGESTIONS_CHANNEL_ID || null, SUPPORT_ROLE_IDS[0] ?? null);
    } finally {
        db.close();
    }
}

function reconcileVerification() {
    const db = openDb('verification.db');
    try {
        db.prepare(`
            CREATE TABLE IF NOT EXISTS verification_config (
                guild_id         TEXT PRIMARY KEY,
                enabled          INTEGER NOT NULL DEFAULT 0,
                role_id          TEXT,
                age_limit_days   INTEGER NOT NULL DEFAULT 0,
                captcha_enabled  INTEGER NOT NULL DEFAULT 0,
                log_channel_id   TEXT,
                welcome_message  TEXT,
                updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
            )
        `).run();
        db.prepare(`
            INSERT INTO verification_config (guild_id, enabled, role_id, captcha_enabled, log_channel_id)
            VALUES (?, 1, ?, 0, ?)
            ON CONFLICT(guild_id) DO UPDATE SET
                enabled = 1,
                captcha_enabled = 0,
                role_id = COALESCE(verification_config.role_id, excluded.role_id),
                log_channel_id = COALESCE(verification_config.log_channel_id, excluded.log_channel_id)
        `).run(GUILD_ID, VERIFIED_ROLE_ID, SECURITY_LOG_CHANNEL_ID);
    } finally {
        db.close();
    }
}

async function reconcileVerificationPanel(client) {
    const guild = client.guilds.cache.get(GUILD_ID);
    if (!guild) return;
    const channelId = process.env.VERIFY_CHANNEL_ID || '1558935574050639872';
    const channel = await guild.channels.fetch(channelId).catch(() => null);
    if (!channel?.isTextBased?.()) return;

    try {
        const messages = await channel.messages.fetch({ limit: 10 }).catch(() => null);
        const hasPanel = messages?.some((m) =>
            m.author.id === client.user.id &&
            m.components?.some((row) =>
                row.components?.some((c) => c.customId === 'verify_open')
            )
        );

        if (!hasPanel) {
            console.log(`[Defaults] Verification panel missing in <#${channelId}>, posting fresh panel...`);
            const embed = new EmbedBuilder()
                .setTitle('✅ نظام التحقق — مرحباً بك في السيرفر')
                .setColor(0x22c55e)
                .setDescription(
                    'أهلاً بك في **𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬** 👋\n\n' +
                    'للوصول إلى قنوات السيرفر والتفاعل مع الأعضاء، اضغط على زر **✅ بدء التحقق** بالأسفل.\n' +
                    'سيتم منحك رتبة العضو الموثق تلقائياً.'
                )
                .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • الحماية والأمان' })
                .setTimestamp();
            const buttonRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId('verify_open')
                    .setLabel('✅ بدء التحقق')
                    .setStyle(ButtonStyle.Success)
            );
            await channel.send({ embeds: [embed], components: [buttonRow] });
            console.log(`[Defaults] Verification panel posted successfully in <#${channelId}>`);
        }
    } catch (err) {
        console.error(`[Defaults] Failed to reconcile verification panel: ${err.message}`);
    }
}

function reconcileWelcome() {
    const db = openDb('welcome.db');
    try {
        db.prepare(`
            CREATE TABLE IF NOT EXISTS welcome_config (
                guild_id            TEXT PRIMARY KEY,
                enabled             INTEGER NOT NULL DEFAULT 0,
                welcome_channel_id  TEXT,
                welcome_message     TEXT,
                auto_role_ids       TEXT,
                image_enabled       INTEGER NOT NULL DEFAULT 0,
                image_url           TEXT,
                leave_channel_id    TEXT,
                leave_message       TEXT,
                updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
            )
        `).run();
        const welcomeChannelId = process.env.WELCOME_CHANNEL_ID || '1558935653478039592';
        db.prepare(`
            INSERT INTO welcome_config (guild_id, enabled, welcome_channel_id, auto_role_ids, image_enabled)
            VALUES (?, 1, ?, ?, 1)
            ON CONFLICT(guild_id) DO UPDATE SET
                enabled = 1,
                welcome_channel_id = COALESCE(welcome_config.welcome_channel_id, excluded.welcome_channel_id),
                auto_role_ids = CASE
                    WHEN welcome_config.auto_role_ids IS NULL
                         OR welcome_config.auto_role_ids = ''
                         OR welcome_config.auto_role_ids NOT LIKE '[%'
                         OR welcome_config.auto_role_ids LIKE '%1558925400384733264%'
                    THEN excluded.auto_role_ids
                    ELSE welcome_config.auto_role_ids
                END,
                image_enabled = 1
        `).run(GUILD_ID, welcomeChannelId, JSON.stringify([MEMBER_ROLE_ID]));
    } finally {
        db.close();
    }
}

function reconcileGameRooms() {
    const filePath = join(DATA_DIR, 'game_rooms.json');
    if (!existsSync(filePath)) {
        const games = [
            { name: 'Valorant', role_id: '1558929032601534576', channel_id: '1558936456834064484' },
            { name: 'Minecraft', role_id: '1558929033985659105', channel_id: '1558936456834064484' },
            { name: 'Fortnite', role_id: '1558929035533353051', channel_id: '1558936456834064484' },
            { name: 'GTA V', role_id: '1558929037068603534', channel_id: '1558936456834064484' },
            { name: 'PUBG', role_id: '1558929038460981420', channel_id: '1558936456834064484' },
            { name: 'Call of Duty', role_id: '1558929039744303134', channel_id: '1558936456834064484' },
            { name: 'Rocket League', role_id: '1558929041833201665', channel_id: '1558936456834064484' },
            { name: 'Counter-Strike 2', role_id: null, channel_id: '1558936456834064484' },
            { name: 'Rainbow Six Siege', role_id: null, channel_id: '1558936456834064484' },
        ];
        writeFileSync(filePath, JSON.stringify({ games }, null, 2), 'utf8');
    }
}

async function reconcileRankRoles(client) {
    const guild = client.guilds.cache.get(GUILD_ID);
    if (!guild) return;
    await guild.roles.fetch().catch(() => {});
    const botMember = guild.members?.me ?? await guild.members?.fetchMe?.().catch(() => null);
    const botPerms = botMember?.permissions;
    const canManageRoles = botPerms?.has?.(PermissionFlagsBits.Administrator)
        || botPerms?.has?.(PermissionFlagsBits.ManageRoles);
    if (!botMember || !canManageRoles) {
        console.log('⚠️ [Defaults] bot lacks Manage Roles — skip rank role creation');
        return;
    }

    const defs = allRankRoleDefs();
    let created = 0;
    const roleIdByName = new Map();
    for (const def of defs) {
        let role = guild.roles.cache.find((r) => r.name === def.name);
        if (!role) {
            try {
                role = await guild.roles.create({
                    name: def.name,
                    color: def.color,
                    hoist: def.hoist,
                    mentionable: false,
                    reason: 'Tokyo rank roles setup',
                });
                created += 1;
            } catch (err) {
                console.error(`⚠️ [Defaults] failed to create role ${def.name}: ${err.message}`);
                continue;
            }
        }
        roleIdByName.set(def.name, role.id);
    }

    // ربط رتب المستويات تلقائياً في جدول المستويات
    try {
        const db = openDb('leveling.db');
        try {
            db.exec(`
                CREATE TABLE IF NOT EXISTS leveling_auto_roles (
                    guild_id TEXT NOT NULL,
                    level    INTEGER NOT NULL,
                    role_id  TEXT NOT NULL,
                    PRIMARY KEY (guild_id, level)
                )
            `);
            const insert = db.prepare(`
                INSERT INTO leveling_auto_roles (guild_id, level, role_id)
                VALUES (?, ?, ?)
                ON CONFLICT(guild_id, level) DO NOTHING
            `);
            for (const def of defs) {
                if (def.group !== 'tier' || !(def.level >= 1)) continue;
                const roleId = roleIdByName.get(def.name);
                if (roleId) insert.run(GUILD_ID, def.level, roleId);
            }
        } finally {
            db.close();
        }
    } catch (err) {
        console.error(`⚠️ [Defaults] leveling auto-roles link failed: ${err.message}`);
    }

    console.log(created > 0
        ? `✅ [Defaults] created ${created} rank role(s) for ${guild.name}`
        : '✅ [Defaults] all rank roles already exist');
}

async function reconcileMemberRole(client) {
    const guild = client.guilds.cache.get(GUILD_ID);
    if (!guild) return;
    const botMember = guild.members?.me ?? await guild.members?.fetchMe?.().catch(() => null);
    const botPerms = botMember?.permissions;
    const canManageRoles = botPerms?.has?.(PermissionFlagsBits.Administrator)
        || botPerms?.has?.(PermissionFlagsBits.ManageRoles);
    if (!botMember || !canManageRoles) {
        console.log('⚠️ [Defaults] bot lacks Manage Roles — skip MEMBER role sync');
        return;
    }
    const memberRole = guild.roles.cache.get(MEMBER_ROLE_ID)
        ?? await guild.roles.fetch(MEMBER_ROLE_ID).catch(() => null);
    if (!memberRole) {
        console.log(`⚠️ [Defaults] MEMBER role ${MEMBER_ROLE_ID} not found — skip role sync`);
        return;
    }
    const members = await guild.members.fetch().catch(() => null);
    if (!members) return;
    let added = 0;
    for (const member of members.values()) {
        if (member.user?.bot) continue;
        if (member.roles.cache.has(MEMBER_ROLE_ID)) continue;
        try {
            await member.roles.add(memberRole, 'Tokyo: ensure MEMBER role for all members');
            added += 1;
        } catch { /* نتجاوز */ }
    }
    console.log(added > 0
        ? `✅ [Defaults] assigned MEMBER role to ${added} member(s)`
        : '✅ [Defaults] all members already have MEMBER role');
}

function verifyDiscordLayout(client) {
    const guild = client.guilds.cache.get(GUILD_ID);
    if (!guild) {
        console.log(`⚠️ [Defaults] guild ${GUILD_ID} is not cached`);
        return;
    }
    const required = [
        ['command channel', COMMAND_CHANNEL_ID],
        ['security log channel', SECURITY_LOG_CHANNEL_ID],
        ['punisher log channel', PUNISHER_LOG_CHANNEL_ID],
        ['ticket log channel', TICKET_LOG_CHANNEL_ID],
        ['ticket panel channel', TICKET_PANEL_CHANNEL_ID],
        ...SUPPORT_ROLE_IDS.map((id, index) => [`support role ${index + 1}`, id]),
        ...(SUPPORT_ROLE_IDS.length ? [] : [['support role', 'not set']]),
        ['verified role', VERIFIED_ROLE_ID],
        ['unverified role', UNVERIFIED_ROLE_ID],
    ];
    const missing = required
        .filter(([, id]) => !guild.channels.cache.has(id) && !guild.roles.cache.has(id))
        .map(([label, id]) => `${label}=${id}`);
    if (missing.length) console.log(`⚠️ [Defaults] missing Discord objects: ${missing.join(', ')}`);
    else console.log(`✅ [Defaults] Discord layout verified for ${guild.name}`);
}

export async function setup(client) {
    if (!GUILD_ID) {
        console.log('  ⏭️  [Defaults] skipped (GUILD_ID غير معرّف في .env — الوحده دي خاصة بسيرفر محدد)');
        return;
    }
    const verificationEnabled = process.env.VERIFICATION_ENABLED !== 'false';
    if (!verificationEnabled) {
        console.log('  ⏭️  [Defaults] verification disabled via VERIFICATION_ENABLED=false — skip config/panel');
    }
    const steps = [
        ['tickets', () => reconcileTickets(client)],
        ['ticket panel', () => reconcileTicketPanel(client)],
        ['private categories', () => reconcilePrivateCategories()],
        ['command channel', () => reconcileCommandChannel()],
        ['suggestions', () => reconcileSuggestions()],
        ...(verificationEnabled ? [
            ['verification', () => reconcileVerification()],
            ['verification panel', () => reconcileVerificationPanel(client)],
        ] : []),
        ['welcome', () => reconcileWelcome()],
        ['game rooms', () => reconcileGameRooms()],
        ['rank roles', () => reconcileRankRoles(client)],
        ['member role', () => reconcileMemberRole(client)],
        ['discord layout', () => verifyDiscordLayout(client)],
    ];
    let failed = 0;
    for (const [name, run] of steps) {
        try {
            await run();
        } catch (err) {
            failed += 1;
            console.error(`❌ [Defaults] ${name} reconciliation failed: ${err.message}`);
        }
    }
    if (failed === 0) {
        console.log(`✅ [Defaults] tickets, private categories, and command channel reconciled for ${GUILD_ID}`);
    } else {
        console.log(`⚠️ [Defaults] ${failed} reconciliation step(s) failed for ${GUILD_ID}`);
    }
}
