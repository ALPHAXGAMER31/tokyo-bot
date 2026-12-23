// ═══════════════════════════════════════════════════════════════
//  اختبارات lib/profiler.js — حساب المئينات + وضع الـno-op + الوضع المفعّل
//  (بنستخدم الـfactory مباشرة — الـsingleton بيقرأ env وقت الـimport)
// ═══════════════════════════════════════════════════════════════
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProfiler, nearestRankPercentile, profiler, PROFILED_EVENTS } from '../lib/profiler.js';

// ── حساب المئينات (nearest-rank) ──

test('nearestRankPercentile: قائمة فاضية/ناقصة → null', () => {
    assert.equal(nearestRankPercentile([], 50), null);
    assert.equal(nearestRankPercentile(undefined, 50), null);
});

test('nearestRankPercentile: عنصر واحد → هو نفسه لأي مئين', () => {
    assert.equal(nearestRankPercentile([7], 50), 7);
    assert.equal(nearestRankPercentile([7], 95), 7);
    assert.equal(nearestRankPercentile([7], 100), 7);
});

test('nearestRankPercentile: 1..100 → p50=50 وp95=95 وp100=100', () => {
    const s = Array.from({ length: 100 }, (_, i) => i + 1);
    assert.equal(nearestRankPercentile(s, 50), 50);
    assert.equal(nearestRankPercentile(s, 95), 95);
    assert.equal(nearestRankPercentile(s, 100), 100);
});

test('nearestRankPercentile: قائمة غير مترتّبة بتترتب داخليًا (من غير تعديل الأصل)', () => {
    const src = [30, 10, 20];
    assert.equal(nearestRankPercentile(src, 50), 20);
    assert.deepEqual(src, [30, 10, 20]); // النسخة الأصلية متبقوش
});

// ── وضع الـno-op (PROFILE != 1) ──

test('وضع الـno-op: wrapListener بيرجّع نفس المرجع ومايسجّلش حاجة', async () => {
    const p  = createProfiler({ enabled: false });
    const fn = async () => 42;
    assert.strictEqual(p.wrapListener('messageCreate#1', fn), fn);
    assert.equal(p.records.size, 0);
});

test('وضع الـno-op: patchClient مايلفّش ولا تسجيل', () => {
    const p          = createProfiler({ enabled: false });
    const registered = [];
    const fake       = { on(event, fn) { registered.push([event, fn]); return this; } };
    p.patchClient(fake);
    const fn = async () => {};
    fake.on('messageCreate', fn);
    fake.on('componentInteraction', fn);
    assert.equal(registered.length, 2);
    assert.strictEqual(registered[0][1], fn); // نفس المرجع — صفر لفّ
    assert.strictEqual(registered[1][1], fn);
    assert.equal(p.records.size, 0);
});

test('وضع الـno-op: timeCog بيشغّل الدالة ويرجّع 0 والتقارير بلا أخطاء', async () => {
    const p = createProfiler({ enabled: false });
    let ran = false;
    assert.equal(await p.timeCog('x.js', async () => { ran = true; }), 0);
    assert.ok(ran);
    assert.doesNotThrow(() => p.reportNow('test'));
    assert.doesNotThrow(() => p.logStartup());
    p.startReporting({}); // no-op
    p.stop();
    assert.equal(p.records.size, 0);
});

// ── الوضع المفعّل (PROFILE === '1') ──

test('الوضع المفعّل: wrapListener بيلف ويسجّل count/total/p50/p95/max', async () => {
    const p = createProfiler({ enabled: true });
    let calls = 0;
    const wrapped = p.wrapListener('interactionCreate#1', async (x) => { calls++; return x; });
    assert.notStrictEqual(wrapped, undefined);
    assert.equal(wrapped.__profilerWrapped, true);
    assert.equal(await wrapped('a'), 'a'); // بيمرّر الـargs ويرجّع النتيجة
    await wrapped();
    assert.equal(calls, 2);
    const st = p.stats();
    assert.equal(st.length, 1);
    assert.equal(st[0].name, 'interactionCreate#1');
    assert.equal(st[0].count, 2);
    assert.ok(st[0].totalMs >= 0);
    assert.equal(typeof st[0].p50, 'number');
    assert.equal(typeof st[0].p95, 'number');
    assert.ok(st[0].maxMs >= 0);
});

test('حد العيّنات: الـcap بيمنع نمو الذاكرة والعدّاد بيكمل', async () => {
    const p = createProfiler({ enabled: true, sampleCap: 5 });
    const wrapped = p.wrapListener('messageCreate#1', async () => {});
    for (let i = 0; i < 20; i++) await wrapped();
    const rec = p.records.get('messageCreate#1');
    assert.equal(rec.count, 20);
    assert.ok(rec.samples.length <= 5);
    // والمئينات لسه بتتحسب من العيّنات المُكبّرة
    const st = p.stats()[0];
    assert.equal(typeof st.p50, 'number');
});

test('patchClient: بيلف أحداث التتبّع بس وبيسمّي بالتسلسل', () => {
    const p          = createProfiler({ enabled: true });
    const registered = [];
    const fake       = { on(event, fn) { registered.push([event, fn]); return this; } };
    p.patchClient(fake);
    const h1 = async () => {};
    const h2 = async () => {};
    const h3 = async () => {};
    const hOther = async () => {};
    fake.on('messageCreate', h1);
    fake.on('componentInteraction', h2);
    fake.on('interactionCreate', h3);
    fake.on('guildMemberAdd', hOther);  // حدث غير متتبَّع → بدون لفّ
    fake.on('messageCreate', h1);       // تسجيل تاني → اسم تسلسلي جديد
    assert.equal(registered.length, 5);
    assert.notStrictEqual(registered[0][1], h1);
    assert.equal(registered[0][1].__profilerWrapped, true);
    assert.strictEqual(registered[3][1], hOther); // الحدث الغريب عدّى زي ما هو
    const names = p.stats().map(s => s.name).sort();
    assert.deepEqual(names, [
        'componentInteraction#1',
        'interactionCreate#1',
        'messageCreate#1',
        'messageCreate#2',
    ]);
    // patchClient تاني مابيضاعفش اللفّ (حماية من التكرار)
    p.patchClient(fake);
    assert.equal(registered.length, 5);
});

test('patchClient: listener الملفوف بيتنادى فعلاً والقياس بيتسجّل', async () => {
    const p    = createProfiler({ enabled: true });
    let called = false;
    const fake = { on(event, fn) { this[`_${event}`] = fn; return this; } };
    p.patchClient(fake);
    fake.on('componentInteraction', async () => { called = true; });
    await fake._componentInteraction({ customId: 'x' });
    assert.ok(called);
    assert.equal(p.stats()[0].count, 1);
});

// ── التقارير ──

test('التقرير: أعلى listeners + الذاكرة + الكاشات + المقابض', async () => {
    const lines = [];
    const p = createProfiler({ enabled: true, log: (s) => lines.push(s) });
    const w = p.wrapListener('componentInteraction#1', async () => {});
    await w();
    p.reportNow('اختبار');
    assert.equal(lines.length, 1);
    assert.ok(lines[0].includes('اختبار'));
    assert.ok(lines[0].includes('componentInteraction#1'));
    assert.ok(lines[0].includes('rss='));
    assert.ok(lines[0].includes('heapUsed='));
    assert.ok(lines[0].includes('membersCache='));
    assert.ok(lines[0].includes('messagesCache='));
    assert.ok(lines[0].includes('sqliteHandles='));
});

test('التقرير: من غير عيّنات بيقول مفيش عيّنات', () => {
    const p = createProfiler({ enabled: true });
    const text = p.buildReport('فاضي');
    assert.ok(text.includes('فاضي'));
    assert.ok(text.includes('لا يوجد عيّنات'));
});

test('timeCog بيقيس الزمن وlogStartup بيعرض الكوجات الأبطأ أولاً', async () => {
    const lines = [];
    const p = createProfiler({ enabled: true, log: (s) => lines.push(s) });
    // ملحوظة: setTimeout ممكن ينفّذ بترقيم أقل من المطلوب على Windows — فمفيش حدود مطلقة
    const msSlow = await p.timeCog('zzz_test_cog.js', async () => {
        await new Promise(r => setTimeout(r, 30));
    });
    const msFast = await p.timeCog('aaa_fast_cog.js', async () => {});
    assert.ok(msSlow > 0);
    assert.ok(msSlow >= msFast); // اللي فيها sleep أبطأ من الفاضية
    p.logStartup();
    const startup = lines.filter(l => l.includes('[profile]')).join('\n');
    assert.ok(startup.includes('zzz_test_cog.js'));
    assert.ok(startup.includes('aaa_fast_cog.js'));
    // الأبطأ فوق
    assert.ok(startup.indexOf('zzz_test_cog.js') < startup.indexOf('aaa_fast_cog.js'));
});

// ── الـSingleton والواجهة العامة ──

test('الـsingleton: نفس واجهة الـfactory ومعطّل افتراضيًا (PROFILE غير مضبوط في npm test)', () => {
    assert.equal(typeof profiler.wrapListener, 'function');
    assert.equal(typeof profiler.patchClient, 'function');
    assert.equal(typeof profiler.timeCog, 'function');
    assert.equal(profiler.enabled, process.env.PROFILE === '1');
});

test('PROFILED_EVENTS: الأحداث الثلاثة المطلوبة بالظبط', () => {
    assert.deepEqual([...PROFILED_EVENTS].sort(), ['componentInteraction', 'interactionCreate', 'messageCreate']);
});
