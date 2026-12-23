// ═══════════════════════════════════════════════════════════════
//  ⏱️  lib/profiler.js — قياس أداء حقيقي (معطّل افتراضيًا)
//
//  - مفعّل فقط لو process.env.PROFILE === '1' — بدون كده كل الدوال
//    no-op بصفر تكلفة (wrapListener بيرجّع نفس مرجع الدالة من غير لفّ)
//  - بيلف listeners الأحداث (messageCreate / interactionCreate /
//    componentInteraction) المسجّلين عبر client.on — الـdispatcher
//    المركزي والكوجات — بـprocess.hrtime.bigint() بدون تعديل أي cog
//  - لكل listener: count/total/p50/p95/max في الذاكرة فقط
//    (عيّنات مُكبّرة بحد أقصى 1000 عيّنة — reservoir sampling)
//  - تقرير مُدمج كل 10 دقائق + SIGUSR2 + عند الإيقاف النظيف:
//    أعلى 10 listeners بالـp95 + rss/heapUsed + حجم كاش الأعضاء
//    والرسائل + عدد مقابض SQLite المفتوحة (lib/db-common.js → liveHandles)
//  - توقيت الإقلاع: من بداية الـprocess حتى ClientReady + زمن تحميل كل cog
// ═══════════════════════════════════════════════════════════════

import { liveHandles } from './db-common.js';

// ── الأحداث المتتبَّعة — أي تسجيل على حدث تاني بيتعدّي عادي من غير لفّ ──
export const PROFILED_EVENTS = new Set(['messageCreate', 'interactionCreate', 'componentInteraction']);

// حد أقصى للعيّنات لكل listener (ذاكرة ثابتة مهما طال التشغيل)
const SAMPLE_CAP_DEFAULT = 1000;

// ── المئينات: nearest-rank على نسخة مترتّبة (idx = ceil(p/100·n) − 1) ──
export function nearestRankPercentile(samples, p) {
    if (!Array.isArray(samples) || samples.length === 0) return null;
    const n      = samples.length;
    const idx    = Math.min(n - 1, Math.max(0, Math.ceil((p / 100) * n) - 1));
    const sorted = [...samples].sort((a, b) => a - b);
    return sorted[idx];
}

export function createProfiler({
    enabled          = process.env.PROFILE === '1',
    sampleCap        = SAMPLE_CAP_DEFAULT,
    reportIntervalMs = 10 * 60 * 1000,
    log              = console.log,
} = {}) {
    const records    = new Map(); // الاسم → { count, totalMs, maxMs, samples[] }
    const cogTimings = new Map(); // ملف الـcog → ms
    const seqByEvent = new Map(); // الحدث → آخر رقم تسلسل
    let trackedClient  = null;
    let reportTimer    = null;
    let sigusr2Handler = null;

    function ensureRecord(name) {
        let rec = records.get(name);
        if (!rec) {
            rec = { count: 0, totalMs: 0, maxMs: 0, samples: [] };
            records.set(name, rec);
        }
        return rec;
    }

    function recordSample(rec, ms) {
        rec.count   += 1;
        rec.totalMs += ms;
        if (ms > rec.maxMs) rec.maxMs = ms;
        if (rec.samples.length < sampleCap) {
            rec.samples.push(ms);
        } else if (Math.random() < sampleCap / rec.count) {
            // reservoir: احتمال الحفظ بيقل مع الزمن — توزيع تمثيلي بذاكرة ثابتة
            rec.samples[(Math.random() * sampleCap) | 0] = ms;
        }
    }

    // ── لفّ listener: بيقيس زمن التنفيذ ويحفظ العيّنة ──
    function wrapListener(name, fn) {
        if (!enabled) return fn; // no-op: نفس المرجع بالظبط (صفر تكلفة)
        const rec     = ensureRecord(name);
        const wrapped = async (...args) => {
            const start = process.hrtime.bigint();
            try {
                return await fn(...args);
            } finally {
                recordSample(rec, Number(process.hrtime.bigint() - start) / 1e6);
            }
        };
        wrapped.__profilerWrapped = true;
        return wrapped;
    }

    // ── لفّ client.on للأحداث المتتبَّعة (بدون تعديل أي cog) ──
    function patchClient(client) {
        if (!enabled || !client || typeof client.on !== 'function') return;
        if (client.__profilerPatched) return;
        client.__profilerPatched = true;

        const originalOn = client.on;
        client.on = function (event, fn, ...rest) {
            if (PROFILED_EVENTS.has(event) && typeof fn === 'function' && !fn.__profilerWrapped) {
                const seq     = (seqByEvent.get(event) ?? 0) + 1;
                seqByEvent.set(event, seq);
                const wrapped = wrapListener(`${event}#${seq}`, fn);
                return originalOn.call(this, event, wrapped, ...rest);
            }
            return originalOn.call(this, event, fn, ...rest);
        };
    }

    // ── قياس زمن تحميل cog (بيشغّل الدالة ويحسب الزمن) ──
    async function timeCog(file, fn) {
        if (!enabled) {
            await fn();
            return 0;
        }
        const start = process.hrtime.bigint();
        await fn();
        const ms = Number(process.hrtime.bigint() - start) / 1e6;
        cogTimings.set(file, ms);
        log(`  ⏱️  [profile] ${String(file).padEnd(26)} ${ms.toFixed(2)}ms`);
        return ms;
    }

    // ── لقطة الذاكرة/الكاشات/مقابض SQLite ──
    function snapshot() {
        const mu       = process.memoryUsage();
        let members    = 0;
        let messages   = 0;
        try {
            for (const g  of trackedClient?.guilds?.cache.values()   ?? []) members  += g.members?.cache?.size ?? 0;
            for (const ch of trackedClient?.channels?.cache.values() ?? []) messages += ch.messages?.cache?.size ?? 0;
        } catch { /* كلينت تجريبي/ناقص — تجاهل */ }
        return {
            rssMB         : mu.rss / 1048576,
            heapUsedMB    : mu.heapUsed / 1048576,
            members,
            messages,
            sqliteHandles : liveHandles.size,
        };
    }

    // ── إحصائيات لكل listener (للتقارير والاختبارات) ──
    function stats() {
        return [...records.entries()].map(([name, r]) => ({
            name,
            count   : r.count,
            totalMs : r.totalMs,
            p50     : nearestRankPercentile(r.samples, 50),
            p95     : nearestRankPercentile(r.samples, 95),
            maxMs   : r.maxMs,
        }));
    }

    // ── بناء نص التقرير (أعلى 10 بالـp95 + الذاكرة + الكاشات + المقابض) ──
    function buildReport(reason) {
        const s    = snapshot();
        const fmt  = (v) => v == null ? '     -' : v.toFixed(2).padStart(8);
        const rows = stats()
            .filter(r => r.count > 0)
            .sort((a, b) => (b.p95 ?? 0) - (a.p95 ?? 0))
            .slice(0, 10);
        const lines = [];
        lines.push(`⏱️  [profile] ${reason} — أعلى ${rows.length} listeners بالـp95:`);
        if (rows.length === 0) {
            lines.push('  (لا يوجد عيّنات مسجّلة بعد)');
        } else {
            lines.push('  listener                             count     total        p50        p95        max  (ms)');
            for (const r of rows) {
                lines.push(
                    `  ${r.name.padEnd(38)} ${String(r.count).padStart(7)} ${r.totalMs.toFixed(2).padStart(10)} ${fmt(r.p50)} ${fmt(r.p95)} ${fmt(r.maxMs)}`,
                );
            }
        }
        lines.push(`🧠 rss=${s.rssMB.toFixed(1)}MB heapUsed=${s.heapUsedMB.toFixed(1)}MB`);
        lines.push(`📦 membersCache=${s.members} messagesCache=${s.messages} sqliteHandles=${s.sqliteHandles}`);
        return lines.join('\n');
    }

    function reportNow(reason = 'تقرير') {
        if (!enabled) return;
        log(buildReport(reason));
    }

    // ── تقرير الإقلاع: من بداية الـprocess حتى الآن + زمن كل cog ──
    function logStartup() {
        if (!enabled) return;
        const upMs = process.uptime() * 1000;
        let text = `⏱️  [profile] الإقلاع: ${upMs.toFixed(0)}ms من بداية الـprocess حتى ClientReady (+تحميل الكوجات)`;
        const rows = [...cogTimings.entries()].sort((a, b) => b[1] - a[1]);
        if (rows.length) {
            text += '\n⏱️  [profile] زمن تحميل الكوجات (الأبطأ أولاً):\n'
                + rows.map(([f, ms]) => `  ${String(f).padEnd(26)} ${ms.toFixed(2)}ms`).join('\n');
        }
        log(text);
    }

    // ── التقارير الدورية + SIGUSR2 (الإشارة دي مابتوصلش على Windows) ──
    function startReporting(client) {
        if (!enabled) return;
        trackedClient = client ?? trackedClient;
        if (reportTimer) return;
        reportTimer = setInterval(() => reportNow('دوري (10 دقائق)'), reportIntervalMs);
        reportTimer.unref?.();
        sigusr2Handler = () => reportNow('SIGUSR2');
        process.on('SIGUSR2', sigusr2Handler);
    }

    // ── تنظيف (للاختبارات) ──
    function stop() {
        if (reportTimer) { clearInterval(reportTimer); reportTimer = null; }
        if (sigusr2Handler) { process.removeListener('SIGUSR2', sigusr2Handler); sigusr2Handler = null; }
    }

    return {
        enabled,
        wrapListener,
        patchClient,
        timeCog,
        logStartup,
        startReporting,
        reportNow,
        buildReport,
        stats,
        snapshot,
        records,
        stop,
    };
}

// ── Singleton: بيقرأ env وقت الـimport — index.js بيستخدم ده ──
export const profiler = createProfiler();
