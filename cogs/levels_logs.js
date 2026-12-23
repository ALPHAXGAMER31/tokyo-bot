// ═══════════════════════════════════════════════════════════════
//  📋  Levels & Logs Cog — المرحلة 6 (بنود 91–95)
//
//  1) لوج تعديل الصلاحيات المخصص (channelUpdate diff)      — بند 92
//  2) الملخص الأسبوعي للتذاكر في 📋│اللوجات                — بند 91
//  3) تنبيهات تأخر الرد على التذاكر (SLA للمشرفين)         — بند 94
//  (القفل الذكي النهائي + مسح التحذيرات في cogs أخرى)
//
//  كل المنطق النقي في lib/reports.js (قابل للاختبار).
// ═══════════════════════════════════════════════════════════════

import { join } from 'node:path';
import { openDb } from '../lib/db-common.js';
import { styledLog, LOG_COLOR } from '../lib/logstyle.js';
import { ensureDataDir } from '../lib/data-dir.js';
import { initTicketsSchema } from '../lib/tickets-db.js';
import { shouldLog } from './infrastructure.js';
import {
    buildWeeklySummary,
    diffPermissionOverwrites,
    classifyDelayedTickets,
    normalizeSqlDate,
} from '../lib/reports.js';
import { toBits as bits } from '../lib/perm-utils.js';

const dataDir = ensureDataDir();

const db = openDb(join(dataDir, 'tickets.sqlite'));
initTicketsSchema(db);

const SECURITY_LOG_CHANNEL_ID = String(process.env.SECURITY_LOG_CHANNEL_ID || '1558936639731015763').trim();
const UNVERIFIED_ROLE_ID = String(process.env.UNVERIFIED_ROLE_ID || '1558925400384733264').trim();
import { GUILD_ID } from '../config.js';

const WEEKLY_MS = 7 * 24 * 60 * 60 * 1000;      // كل أسبوع
const SLA_INTERVAL_MS = 60 * 60 * 1000;          // كل ساعة
const SLA_HOURS = Number(process.env.TICKET_SLA_HOURS) || 12; // مهلة الرد
const SLA_REALERT_MS = 12 * 60 * 60 * 1000;      // إعادة تنبيه كل 12 ساعة
const PERM_LOG_COOLDOWN_MS = 30 * 1000;          // دمج تعديلات متتالية لنفس القناة

const slaAlertedAt = new Map(); // channelId -> آخر وقت تنبيه

// ── تحويل cache الـ overwrites إلى خريطة نصية للدالة النقية ──
function toPlainOverwriteMap(cache) {
    const out = new Map();
    if (!cache) return out;
    for (const ov of cache.values()) {
        const allow = bits(ov.allow);
        const deny = bits(ov.deny);
        out.set(String(ov.id), { type: String(ov.type ?? ''), allow, deny });
    }
    return out;
}

async function sendLog(guild, { color, title, description }) {
    try {
        const channel = await guild.client.channels.fetch(SECURITY_LOG_CHANNEL_ID).catch(() => null);
        if (!channel?.isTextBased?.()) return;
        await channel.send({ embeds: [styledLog({ color, title, description })] }).catch(() => {});
    } catch {}
}

// ── قراءة الملخص الأسبوعي من DB التذاكر (بند 91) ──
function queryWeeklyTicketReport(ticketsDb, guildId, days = 7) {
    const since = `datetime('now', '-${days} days')`;
    const total = ticketsDb.prepare(
        `SELECT COUNT(*) AS c FROM tickets WHERE guild_id=? AND created_at >= ${since}`
    ).get(String(guildId))?.c ?? 0;
    const open = ticketsDb.prepare(
        `SELECT COUNT(*) AS c FROM tickets WHERE guild_id=? AND status='open' AND created_at >= ${since}`
    ).get(String(guildId))?.c ?? 0;
    const closed = ticketsDb.prepare(
        `SELECT COUNT(*) AS c FROM tickets WHERE guild_id=? AND status='closed' AND created_at >= ${since}`
    ).get(String(guildId))?.c ?? 0;
    const byCategory = ticketsDb.prepare(`
        SELECT category, COUNT(*) AS c FROM tickets
        WHERE guild_id=? AND created_at >= ${since}
        GROUP BY category ORDER BY c DESC
    `).all(String(guildId)).map((r) => ({ category: r.category, count: r.c }));
    const msgRow = ticketsDb.prepare(
        "SELECT COUNT(*) AS c, COUNT(DISTINCT channel_id) AS ch FROM ticket_messages WHERE created_at >= datetime('now', ?)"
    ).get(`-${days} days`) ?? { c: 0, ch: 0 };
    const avg = msgRow.ch > 0 ? Math.round((msgRow.c / msgRow.ch) * 10) / 10 : 0;
    return { total, open, closed, byCategory, avgMsgsPerTicket: avg };
}

async function runWeeklySummary(guild) {
    const report = queryWeeklyTicketReport(db, guild.id, 7);
    await sendLog(guild, {
        color: LOG_COLOR.info,
        title: '📊 الملخص الأسبوعي للتذاكر',
        description: buildWeeklySummary(report),
    });
    console.log(`📋 [LevelsLogs] weekly ticket summary sent (${report.total} tickets)`);
}

// ── لوج تعديل الصلاحيات المخصص (بند 92) ──
function resolveOverwriteLabel(guild, id, type) {
    const memberLike = type === 1 || type === 'member';
    if (memberLike) {
        const m = guild.members.cache.get(id);
        return m ? `👤 ${m.displayName}` : `<@${id}>`;
    }
    const r = guild.roles.cache.get(id);
    return r ? `🎭 ${r.name}` : `<@&${id}>`;
}

function registerPermissionLog(client, guildProvider) {
    client.on('channelUpdate', async (oldCh, newCh) => {
        try {
            if (!oldCh?.permissionOverwrites?.cache || !newCh?.permissionOverwrites?.cache) return;
            const guild = newCh.guild;
            if (!guild) return;
            const target = guildProvider();
            if (!target || guild.id !== target.id) return;

            const changes = diffPermissionOverwrites(
                toPlainOverwriteMap(newCh.permissionOverwrites.cache),
                toPlainOverwriteMap(oldCh.permissionOverwrites.cache),
                {
                    ignoreRoleId: UNVERIFIED_ROLE_ID,
                    labelFor: (id, type) => resolveOverwriteLabel(guild, id, type),
                },
            );
            if (!changes.length) return;
            // منع السبام: تعديلات متتالية على نفس القناة بتتدمج في لوج واحد كل 30 ثانية
            if (!shouldLog(`perm:${newCh.id}`, PERM_LOG_COOLDOWN_MS)) return;

            const channelIcon = newCh.isVoiceBased?.() ? '🎙️' : (newCh.isThread?.() ? '🧵' : '💬');
            const lines = changes.map((c) => {
                const parts = [
                    ...c.added.map((p) => `🟢 ${p.bit}: ${p.value}`),
                    ...c.removed.map((p) => `🔴 ${p.bit}: ${p.value}`),
                ];
                return `${c.label}\n${parts.join('\n') || '_تغيير في الـ overwrite نفسه_'}`;
            }).join('\n\n');

            await sendLog(guild, {
                color: LOG_COLOR.warn,
                title: `🔐 تعديل صلاحيات: ${channelIcon} ${newCh.name}`,
                description: lines,
            });
            console.log(`🔐 [LevelsLogs] permission change logged: #${newCh.name} (${changes.length} overwrite)`);
        } catch {}
    });
}

// ── تنبيهات تأخر الرد على التذاكر (بند 94) ──
async function runSlaCheck(guild) {
    const tickets = db.prepare(
        "SELECT * FROM tickets WHERE guild_id=? AND status='open'"
    ).all(guild.id);
    if (!tickets.length) return;

    // آخر نشاط لكل تذكرة: وقت الفتح مبدئياً، ثم آخر رسالة من غير صاحب التذكرة
    const lastActivity = new Map();
    for (const t of tickets) {
        lastActivity.set(t.channel_id, normalizeSqlDate(t.created_at) ?? Date.now());
    }
    for (const t of tickets) {
        const staff = db.prepare(
            "SELECT created_at FROM ticket_messages WHERE channel_id=? AND author<>? ORDER BY id DESC LIMIT 1"
        ).get(t.channel_id, t.user_id);
        if (staff) {
            const ms = normalizeSqlDate(staff.created_at);
            if (ms) lastActivity.set(t.channel_id, ms);
        }
    }

    const now = Date.now();
    const delayed = classifyDelayedTickets(tickets, lastActivity, now, SLA_HOURS);
    for (const d of delayed) {
        if ((slaAlertedAt.get(d.channel_id) ?? 0) > now - SLA_REALERT_MS) continue;
        slaAlertedAt.set(d.channel_id, now);
        const waitingH = Math.max(1, Math.round((d.waitingMs / 3600_000) * 10) / 10);
        await sendLog(guild, {
            color: LOG_COLOR.warn,
            title: `⏰ تذكرة #${d.number} مستنية رد (من ${waitingH} ساعة)`,
            description:
                `📥 صاحب التذكرة: <@${d.user_id}>\n` +
                `📎 القناة: <#${d.channel_id}>\n` +
                `🕐 آخر نشاط: <t:${Math.floor(d.lastActivityMs / 1000)}:R>\n` +
                `💡 يرجى مراجعة الرد على التذكرة.`,
        });
        console.log(`⏰ [LevelsLogs] SLA alert for ticket #${d.number}`);
    }
}

export function setup(client) {
    if (!GUILD_ID) {
        console.log('  ⏭️  [levels_logs] skipped (GUILD_ID غير معرّف في .env — الوحده دي خاصة بسيرفر محدد)');
        return;
    }
    const guildProvider = () => client.guilds.cache.get(GUILD_ID) ?? client.guilds.cache.first();

    registerPermissionLog(client, guildProvider);

    // بند 91: الملخص الأسبوعي — أول تشغيل بعد ساعتين ثم كل أسبوع
    const weekly = async () => {
        const guild = guildProvider();
        if (!guild) return;
        await runWeeklySummary(guild);
    };
    setTimeout(weekly, 2 * 60 * 60 * 1000).unref();
    setInterval(weekly, WEEKLY_MS).unref();

    // بند 94: فحص تأخر الرد — كل ساعة (أول فحص بعد ساعة)
    const sla = async () => {
        const guild = guildProvider();
        if (!guild) return;
        await runSlaCheck(guild);
    };
    setTimeout(sla, SLA_INTERVAL_MS).unref();
    setInterval(sla, SLA_INTERVAL_MS).unref();

    console.log('  📋 [LevelsLogs] سجل الصلاحيات + الملخص الأسبوعي + تنبيهات SLA → loaded');
}