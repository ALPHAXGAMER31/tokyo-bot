// ═══════════════════════════════════════════════════════════════
//  اختبارات scripts/make-review-zip.js — على git repo مؤقّت
//  (مفيش أسرار حقيقية — كل القيم وهمية وواضحة إنها fake)
// ═══════════════════════════════════════════════════════════════
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(fileURLToPath(new URL('.', import.meta.url)), '..', 'scripts', 'make-review-zip.js');

// ── شكل توكن ديسكورد — مركّب وقت التشغيل عشان الملف ده نفسه ميطابقش النمط ──
function fakeTokenShape() {
    return `${'A'.repeat(24)}.${'B'.repeat(6)}.${'C'.repeat(27)}`;
}

function git(repo, args) {
    const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout;
}

function makeFixture() {
    const root = mkdtempSync(path.join(tmpdir(), 'at-review-fixture-'));
    const repo = path.join(root, 'repo');
    const out  = path.join(root, 'TOKYO-BOT-REVIEW-test.zip');

    mkdirSync(path.join(repo, 'lib'), { recursive: true });
    mkdirSync(path.join(repo, 'data'), { recursive: true });
    writeFileSync(path.join(repo, 'index.js'), 'console.log("bot");\n');
    writeFileSync(path.join(repo, 'lib', 'app.js'), 'export const x = 1;\n');
    writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.env\ndata/\n*.log\n');
    // .env وهمية (محتوى fake) — لازم متخرجش في الـzip مهما كانت الحالة
    writeFileSync(path.join(repo, '.env'), 'DISCORD_TOKEN=FAKE_NOT_A_REAL_TOKEN\nDASHBOARD_PASSWORD=fake-pass-123\n');
    // .env.example بمفتاح سر وقيمة فاضية — دي مسموحة (example)
    writeFileSync(path.join(repo, '.env.example'), 'DISCORD_TOKEN=\nDASHBOARD_PASSWORD=\n');
    writeFileSync(path.join(repo, 'welcome_settings.json'), '{}\n');
    writeFileSync(path.join(repo, 'data', 'x.db'), 'fake-db-bytes');
    // me.png أكبر من 300KB → لازم تتستبعد
    writeFileSync(path.join(repo, 'me.png'), Buffer.alloc(301 * 1024, 7));

    git(repo, ['init']);
    git(repo, ['config', 'user.email', 'test@example.com']);
    git(repo, ['config', 'user.name', 'Test']);
    // force-add عشان data/x.db تبقى متتبَّعة عمداً — السكريبت لازم ينضّفها من الفهرس
    git(repo, ['add', '-f', 'data/x.db']);
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-m', 'fixture']);

    return { root, repo, out };
}

function runScript(repo, out, extraArgs = []) {
    return spawnSync(process.execPath, [SCRIPT, `--out=${out}`, ...extraArgs], { cwd: repo, encoding: 'utf8' });
}

function cleanup(root) {
    rmSync(root, { recursive: true, force: true });
}

// ── parse لقائمة الملفات من stdout (سطور مُزوّدة بمسافتين بعد علامة 📋) ──
function parseList(stdout) {
    const start = stdout.indexOf('📋 الملفات اللي جوه الـzip:');
    if (start === -1) return null;
    return stdout.slice(start).split('\n')
        .filter(l => l.startsWith('  '))
        .map(l => l.slice(2).trim());
}

test('review-zip: repo نضيف → نجاح + استبعاد كل الأنماط الممنوعة', () => {
    const { root, repo, out } = makeFixture();
    try {
        const r = runScript(repo, out, ['--list']);
        assert.equal(r.status, 0, `فشل: ${r.stderr}`);
        assert.ok(existsSync(out), 'الـzip اتعمل');

        const list = parseList(r.stdout);
        assert.ok(list, 'القائمة اتعملت');
        assert.ok(list.includes('index.js'), 'index.js موجود');
        assert.ok(list.includes('lib/app.js'), 'lib/app.js موجودة');
        // .env.example النضيفة (قيم فاضية/placeholder) بتعدّي فحص الأسرار → داخل الـzip
        assert.ok(list.includes('.env.example'), '.env.example النضيفة داخل الـzip');
        // الممنوعات: .env وأي .env.* غير example
        assert.ok(!list.some(p => p === '.env' || (p.startsWith('.env.') && p !== '.env.example')), 'ملفات .env* المستبعدة مش موجودة');
        assert.ok(!list.some(p => p.startsWith('data/') || p.includes('.db')), 'data/ وملفات .db مش موجودة');
        assert.ok(!list.includes('me.png'), 'me.png (>300KB) مستبعدة');
        assert.ok(!list.includes('welcome_settings.json'), 'welcome_settings.json مستبعدة');
        assert.ok(!list.some(p => p.includes('node_modules')), 'node_modules مش موجود');
        assert.ok(list.includes('.gitignore'), 'ملفات عادية متتبَّعة موجودة');

        const size = statSync(out).size;
        assert.ok(size > 0);
        assert.ok(r.stdout.includes('عدد الملفات'));
        assert.ok(r.stdout.includes('الحجم'));
    } finally {
        cleanup(root);
    }
});

test('review-zip: شكل توكن في ملف → فشل عالي + الـzip اتحذف', () => {
    const { root, repo, out } = makeFixture();
    try {
        // التوكن مركّب runtime — الملف في الريبو الحقيقي مفيهوش النمط
        writeFileSync(path.join(repo, 'leak.txt'), `token=${fakeTokenShape()}\n`);
        git(repo, ['add', '-A']);
        git(repo, ['commit', '-m', 'leak']);

        const r = runScript(repo, out);
        assert.notEqual(r.status, 0, 'لازم يفشل');
        assert.equal(existsSync(out), false, 'الـzip لازم ايتحذف');
        assert.ok(`${r.stderr}${r.stdout}`.includes('مشبوهة'), 'فيه رسالة تحذير واضحة');
    } finally {
        cleanup(root);
    }
});

test('review-zip: سطر env-file بسر حقيقي → فشل، وplaceholder → نجاح', () => {
    const { root, repo, out } = makeFixture();
    try {
        // سر شكله حقيقي (ASCII) في سطر env-file → لازم يضبط
        writeFileSync(path.join(repo, 'deploy.env'), 'DASHBOARD_PASSWORD=SuperSecretValue99\n');
        git(repo, ['add', '-A']);
        git(repo, ['commit', '-m', 'env-secret']);
        let r = runScript(repo, out);
        assert.notEqual(r.status, 0, 'سر ASCII لازم يتضبط');
        assert.equal(existsSync(out), false);
        assert.ok(`${r.stderr}${r.stdout}`.includes('deploy.env'));

        // placeholder واضح → ميتضبطش
        writeFileSync(path.join(repo, 'deploy.env'), 'DASHBOARD_PASSWORD=your-password-here\n');
        git(repo, ['add', '-A']);
        git(repo, ['commit', '-m', 'env-placeholder']);
        r = runScript(repo, out);
        assert.equal(r.status, 0, `placeholder مايفروضش يضبط: ${r.stderr}`);
    } finally {
        cleanup(root);
    }
});

test('review-zip: شجرة متسخة من غير --with-uncommitted → فشل قبل إنشاء أي zip', () => {
    const { root, repo, out } = makeFixture();
    try {
        writeFileSync(path.join(repo, 'uncommitted.txt'), 'work in progress\n');
        const r = runScript(repo, out);
        assert.notEqual(r.status, 0);
        assert.equal(existsSync(out), false, 'مفيش zip اتعلم في الحتة دي');
        assert.ok(`${r.stderr}${r.stdout}`.includes('--with-uncommitted'));
    } finally {
        cleanup(root);
    }
});

test('review-zip: --with-uncommitted بيلتقط الملفات الجديدة وبيتجاهل المهمَل', () => {
    const { root, repo, out } = makeFixture();
    try {
        // baseline على شجرة نضيفة قبل أي تغيير
        const baseline = runScript(repo, out, ['--list']);
        assert.equal(baseline.status, 0, `فشل: ${baseline.stderr}`);
        assert.ok(!parseList(baseline.stdout).includes('brand-new.js'), 'الملف الجديد مش موجود قبل التغيير');

        // ملف جديد + ملف متعدّل (مش متكومِتين)
        writeFileSync(path.join(repo, 'brand-new.js'), 'export const fresh = true;\n');
        writeFileSync(path.join(repo, 'index.js'), 'console.log("bot v2");\n');
        // وملف ignored (مطلوب يتجاهل)
        writeFileSync(path.join(repo, 'debug.log'), 'noise\n');

        const r = runScript(repo, out, ['--with-uncommitted', '--list']);
        assert.equal(r.status, 0, `فشل: ${r.stderr}`);
        const list = parseList(r.stdout);
        assert.ok(list.includes('brand-new.js'), 'الملف الجديد داخل الـzip');
        assert.ok(list.includes('index.js'), 'الملف المتعدّل لسه متتبَّع');
        assert.ok(!list.includes('debug.log'), 'الـ*.log المهمَل مستبعد حتى مع --with-uncommitted');

        // ومن غير الفلاغ → فشل (الشجرة متسخة)
        const dirty = runScript(repo, out);
        assert.notEqual(dirty.status, 0);
    } finally {
        cleanup(root);
    }
});

test('review-zip: .env.example بقيمة شكل توكن → بتستبعد بتحذير والـzip بيفضل موجود', () => {
    const { root, repo, out } = makeFixture();
    try {
        // التوكن مركّب runtime — ملف الاختبارات نفسه مفيهوش النمط
        writeFileSync(path.join(repo, '.env.example'),
            `DISCORD_TOKEN=${fakeTokenShape()}\nDASHBOARD_PASSWORD=your-password-here\n`);
        git(repo, ['add', '-A']);
        git(repo, ['commit', '-m', 'dirty example']);

        const r = runScript(repo, out, ['--list']);
        assert.equal(r.status, 0, `الملف الملوث بيستبعد — السكريبت ميفروضش يفشل: ${r.stderr}`);
        assert.ok(existsSync(out), 'الـzip متعمل (الملف الملوث بس هو اللي استُبعد)');
        const list = parseList(r.stdout);
        assert.ok(!list.includes('.env.example'), '.env.example الملوث مش داخل الـzip');
        assert.ok(r.stdout.includes('استُبعد .env.example'), 'فيه تحذير استبعاد للملف');
        assert.ok(r.stdout.includes('شكل توكن ديسكورد'), 'السبب مذكور');
        // القيمة مُقنَّعة — مش مطبوعة كاملة
        assert.ok(!r.stdout.includes(fakeTokenShape()), 'القيمة السرية مش مطبوعة كاملة');
    } finally {
        cleanup(root);
    }
});

test('review-zip: .env حقيقية حتى لو متتبَّعة بالغلط → مستبعدة دايمًا بالمسار', () => {
    const { root, repo, out } = makeFixture();
    try {
        // نعمل .env متتبَّعة عمداً (force-add بمحتوى وهمي شكله سر) —
        // لازم تتستبعد بالمسار مباشرة من غير أي استثناء
        writeFileSync(path.join(repo, '.env'),
            `DISCORD_TOKEN=${fakeTokenShape()}\nDASHBOARD_PASSWORD=real-looking-pass-777\n`);
        git(repo, ['add', '-f', '.env']);
        git(repo, ['commit', '-m', 'accidentally tracked env']);

        const r = runScript(repo, out, ['--list']);
        assert.equal(r.status, 0, `فشل: ${r.stderr}`);
        const list = parseList(r.stdout);
        assert.ok(!list.includes('.env'), '.env مش موجودة في الـzip مهما كانت الحالة');
        assert.ok(list.includes('.env.example'), '.env.example النضيفة موجودة');
        // الاستبعاد بالمسار (رسالة الاستبعاد العادية — مش فحص محتوى)
        assert.ok(r.stdout.includes('🚫 استُبعد من الـzip: .env'), '.env اتفلترت بالمسار');
    } finally {
        cleanup(root);
    }
});

test('review-zip: repo من غير كوميتات → فشل برسالة واضحة', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'at-review-nogit-'));
    try {
        const repo = path.join(root, 'repo');
        mkdirSync(repo);
        writeFileSync(path.join(repo, 'a.js'), '1;\n');
        git(repo, ['init']);
        git(repo, ['config', 'user.email', 't@e.c']);
        git(repo, ['config', 'user.name', 'T']);
        const out = path.join(root, 'x.zip');
        const r = spawnSync(process.execPath, [SCRIPT, `--out=${out}`], { cwd: repo, encoding: 'utf8' });
        assert.notEqual(r.status, 0);
        assert.ok(`${r.stderr}${r.stdout}`.includes('commit'));
    } finally {
        cleanup(root);
    }
});
