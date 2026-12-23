// ═══════════════════════════════════════════════════════════════
//  🏗️  Infrastructure Cog — المرحلة 5 (بنود 71–85)
//
//  1) معالجة أخطاء الاتصال 🔌
//     - client error / warn / rateLimit / invalidated (session recovery)
//     - unhandledRejection / uncaughtException → لوج موحّد من غير كراش
//  2) مراقبة قواعد البيانات 🗄️
//     - فحص سلامة دوري لكل ملفات .db + تقرير في لوج الأمان
//  3) كل التنبيهات بتروح لقناة اللوجات الموحدة (styledLog)
// ═══════════════════════════════════════════════════════════════

import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { styledLog, LOG_COLOR } from '../lib/logstyle.js';
import { projectDataDir, listDbFiles, dbIntegrityCheck, dbFileSizeKB } from '../lib/db-common.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const DEFAULT_COOLDOWN = 60 * 1000;   // دقيقة بين اللوجات المتشابهة
const RECONNECT_COOLDOWN = 5 * 60 * 1000; // إعادة الدخول مرة كل 5 دقايق كحد أقصى
const DB_CHECK_INTERVAL = 24 * 60 * 60 * 1000;

const lastSent = new Map();

// ── مصدّات لوجات: نفس الحدث مايتكررش بسبام (دالة نقية للاختبار) ──
export function shouldLog(key, cooldownMs = DEFAULT_COOLDOWN) {
    const now = Date.now();
    const last = lastSent.get(key) ?? 0;
    if (now - last < cooldownMs) return false;
    lastSent.set(key, now);
    return true;
}

async function sendInfraLog(client, { color = LOG_COLOR.warn, title, description }) {
    try {
        const channelId = process.env.SECURITY_LOG_CHANNEL_ID;
        if (!channelId) return;
        const channel = await client.channels.fetch(channelId).catch(() => null);
        if (!channel?.isTextBased?.()) return;
        await channel.send({ embeds: [styledLog({ color, title, description })] }).catch(() => {});
    } catch { /* نتجاوز */ }
}

// ── فحص سلامة كل قواعد البيانات ──
async function runDbCheck(client) {
    const dir = projectDataDir(ROOT);
    const files = listDbFiles(dir);
    if (files.length === 0) return;

    const lines = [];
    let bad = 0;
    for (const f of files) {
        const { ok, result } = dbIntegrityCheck(join(dir, f));
        const sizeKB = dbFileSizeKB(join(dir, f));
        if (!ok) bad++;
        lines.push(`• \`${f}\` — ${sizeKB}KB — ${ok ? '✅' : `❌ ${String(result).slice(0, 80)}`}`);
    }

    await sendInfraLog(client, {
        color: bad > 0 ? LOG_COLOR.danger : LOG_COLOR.success,
        title: bad > 0 ? '⚠️ فحص قواعد البيانات — فيه مشاكل' : '✅ فحص قواعد البيانات',
        description: lines.join('\n'),
    });
    console.log(`🏗️ [Infra] DB check: ${files.length} DB — ${bad === 0 ? 'الكل سليم' : `${bad} فيه مشاكل`}`);
}

export function setup(client) {
    console.log('🏗️ [Infrastructure] معالجة أخطاء الاتصال + فحص قواعد البيانات → loaded');
    if (!client) return;

    // ── 1) أخطاء الـ Client / الاتصال ──
    client.on('error', (err) => {
        const msg = String(err?.message ?? err);
        console.error('🏗️ [Infra] client error:', msg);
        if (err?.stack) console.error(String(err.stack).split('\n').slice(0, 6).join('\n'));
        if (msg.includes('Received one or more errors') || msg.includes('ECONNRESET') || msg.includes('EPIPE') || msg.includes('WebSocket')) return;
        if (shouldLog('client-error')) {
            sendInfraLog(client, {
                color: LOG_COLOR.danger,
                title: 'خطأ اتصال ديسكورد',
                description: "```" + msg.slice(0, 400) + "```",
            });
        }
    });

    client.on('warn', (msg) => {
        console.warn('🏗️ [Infra] client warn:', String(msg).slice(0, 300));
    });

    client.on('rateLimit', (info) => {
        if (!shouldLog('rate-limit')) return;
        console.warn(`🏗️ [Infra] rateLimit: ${info.route} → انتظر ${(info.timeout / 1000).toFixed(1)}s`);
        sendInfraLog(client, {
            color: LOG_COLOR.warn,
            title: 'Rate Limit',
            description: `المسار \`${info.route}\` طلب مهلة ${Math.round(info.timeout / 1000)} ثانية.`,
        });
    });

    // الجلسة انبطلت (توكن/ويب سوكيت) — نحاول ندخل تاني
    client.on('invalidated', async () => {
        if (!shouldLog('invalidated', RECONNECT_COOLDOWN)) return;
        console.error('🏗️ [Infra] الجلسة انبطلت — بجرب أعيد تسجيل الدخول...');
        try {
            client.destroy();
            await client.login(process.env.DISCORD_TOKEN);
            console.log('🏗️ [Infra] ✅ اتسجلنا تاني');
        } catch (err) {
            console.error('🏗️ [Infra] فشل إعادة الدخول:', err.message);
        }
    });

    // ── 2) أخطاء العملية (ما نخلّيش البوت يقع صامت) ──
    process.on('unhandledRejection', (reason) => {
        const msg = reason instanceof Error ? reason.message : String(reason);
        console.error('🏗️ [Infra] unhandledRejection:', msg);
        if (shouldLog('unhandled-rejection')) {
            sendInfraLog(client, {
                color: LOG_COLOR.warn,
                title: 'وعد غير معالج',
                description: "```" + msg.slice(0, 400) + "```",
            });
        }
    });

    process.on('uncaughtException', (err) => {
        console.error('🏗️ [Infra] uncaughtException:', err?.message ?? err);
        if (shouldLog('uncaught-exception')) {
            sendInfraLog(client, {
                color: LOG_COLOR.danger,
                title: 'استثناء غير معالج',
                description: `\`\`\`${String(err?.stack ?? err).slice(0, 800)}\`\`\``,
            });
        }
    });

    // ── 3) فحص قواعد البيانات: بعد التشغيل + كل 24 ساعة ──
    setTimeout(() => { runDbCheck(client); }, 2 * 60 * 1000).unref();
    setInterval(() => { runDbCheck(client); }, DB_CHECK_INTERVAL).unref();
}