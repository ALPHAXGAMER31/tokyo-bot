// ═══════════════════════════════════════════════════════════════
//  👑 RED Tests — admin /tokyo-admin restructure (Task C)
//
//   Pins the split admin hub contract:
//     1. admin_home = 4 sub-panel nav buttons (owner sees 4, admin sees 3)
//     2. each sub-panel has its own rows + back button, ≤5 per row
//     3. owner tools are owner-only (visible + usable), stricter than admin
//     4. dangerous actions (lockdown-on/restart/reload/maintenance/broadcast)
//        require ✅ تأكيد / ❌ إلغاء (30s, same user only, ephemeral)
//     5. exact old customIds still work (backward compatible)
// ═══════════════════════════════════════════════════════════════

process.env.OWNER_IDS = 'owner-u1,owner-u2';   // قبل الاستيراد (بيتقرا runtime)

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    HUB_ACTIONS,
    PANELS,
    buildPanelMessage,
} from '../lib/hub.js';

// dynamic import عشان env يبقى متظبط قبل تحميل cogs/menu.js
const { setup } = await import('../cogs/menu.js');

// ── helpers ──

const idsOf = (payload) => payload.components
    .flatMap(row => row.toJSON().components.map(b => b.custom_id));

const OWNER = 'owner-u1';
const OWNER_MEMBER = { id: OWNER };

function makeFakeClient() {
    const slash = new Map();
    const handlers = new Map();
    return {
        user: { id: 'bot-id-1', setPresence: () => {} },
        guilds: { cache: { size: 1, values: () => [], forEach: () => {} } },
        menuRegistry: null,
        slashCommands: slash,
        on: (event, handler) => handlers.set(event, handler),
        once: () => {},
        application: { commands: { set: async (arr) => arr, cache: { size: 0 } } },
        _handlers: handlers,
    };
}

function makeInteraction(opts = {}) {
    const i = {
        isChatInputCommand: () => false,
        isModalSubmit: () => false,
        isButton: () => true,
        customId: opts.customId ?? 'at:admin:back',
        user: { id: opts.userId ?? OWNER },
        member: opts.member ?? OWNER_MEMBER,
        guild: { id: 'g1' },
        channel: { id: 'c1' },
        deferred: false,
        replied: false,
        replies: [],
        updates: [],
        modals: [],
        showModal: async (m) => { i.modals.push(m); },
        reply: async (p) => { i.replies.push(p); },
        editReply: async (p) => { i.updates.push(p); i.replies.push(p); },
        deferUpdate: async () => { i.deferred = true; },
        followUp: async (p) => { i.replies.push(p); },
        update: async (p) => { i.updates.push(p); i.replies.push(p); },
        isRepliable: () => true,
    };
    return i;
}

// ── 1) admin home ──

test('admin_home (owner view): 5 sub-panel nav buttons (incl. economy)', () => {
    const payload = buildPanelMessage(
        'admin_home',
        { ownerIs: true },
        [],
        { ownerIs: true },
    );
    assert.deepEqual(idsOf(payload), [
        'at:admin:admin-systems',
        'at:admin:admin-security',
        'at:admin:admin-owner',
        'at:admin:admin-backups',
        'at:admin:admin-economy',
    ]);
    // الوصف بيتكلم عن الأقسام + سطر المالك ظاهر
    const desc = payload.embeds[0].data.description;
    assert.match(desc, /5 أقسام/);
    assert.match(desc, /أدوات المالك/);
    assert.equal(payload.components.length, 1);
});

test('admin_home (non-owner view): 4 buttons — owner nav hidden + no owner line', () => {
    const payload = buildPanelMessage(
        'admin_home',
        { ownerIs: false },
        [],
        { ownerIs: false },
    );
    const ids = idsOf(payload);
    assert.equal(ids.length, 4);
    assert.ok(!ids.includes('at:admin:admin-owner'));
    assert.ok(ids.includes('at:admin:admin-economy'));
    const desc = payload.embeds[0].data.description;
    assert.doesNotMatch(desc, /ظاهرولك/); // سطر «ظاهرولك لأنك مالك» مش موجود
});

test('all 4 sub-panels exist in PANELS with back buttons', () => {
    for (const p of ['admin_systems', 'admin_security', 'admin_owner', 'admin_backups']) {
        const panel = PANELS[p];
        assert.ok(panel, p + ' missing');
        assert.equal(panel.scope, 'admin');
        assert.ok(panel.rows[0][0] === 'back', p + ' first row starts with back');
    }
});

test('sub-panel rows: systems/security/owner/backups contents + ≤5 per row', () => {
    const ownerOpts = { ownerIs: true };

    const systems = idsOf(buildPanelMessage('admin_systems', {}, [], ownerOpts));
    for (const want of ['ticket-config', 'verify-config', 'welcome-config', 'suggest-config', 'level-config', 'set-logs', 'roles', 'command-channel', 'staff-help']) {
        assert.ok(systems.includes(`at:admin:${want}`), want);
    }

    const security = idsOf(buildPanelMessage('admin_security', {}, [], ownerOpts));
    for (const want of ['security-config', 'punisher', 'punisher-status', 'lockdown-on', 'lockdown-off', 'backups-list', 'backups-create']) {
        assert.ok(security.includes(`at:admin:${want}`), want);
    }

    const ownerPanel = idsOf(buildPanelMessage('admin_owner', {}, [], ownerOpts));
    for (const want of ['restart', 'maintenance', 'broadcast', 'reload', 'owner-status', 'owner-log', 'owner-perms']) {
        assert.ok(ownerPanel.includes(`at:admin:${want}`), want);
    }

    const backups = idsOf(buildPanelMessage('admin_backups', {}, [], ownerOpts));
    for (const want of ['backup-db', 'backup-db-create', 'backup-export']) {
        assert.ok(backups.includes(`at:admin:${want}`), want);
    }
    // ❌ /import محتاج مرفق ملف — مودال مبيوصلوش → مفيش زر له
    assert.ok(!backups.some(id => /import/.test(id)));

    // كل الصفوف ≤5 في اللوحات الأربعة
    for (const p of ['admin_systems', 'admin_security', 'admin_owner', 'admin_backups']) {
        const payload = buildPanelMessage(p, {}, [], ownerOpts);
        assert.ok(payload.components.length <= 5, p + ' row count');
        for (const row of payload.components) {
            assert.ok(row.toJSON().components.length <= 5, p + ' row size');
        }
    }
});

test('owner tools are neither rendered nor usable by plain admins', () => {
    // ownerOnly flag على الأنواع الثمانية
    for (const key of ['restart', 'maintenance', 'broadcast', 'reload', 'owner-status', 'owner-log', 'owner-perms', 'backup-db', 'backup-db-create', 'backup-export', 'admin-owner']) {
        assert.equal(HUB_ACTIONS[key].ownerOnly, true, key);
    }
    // لوحة المالك لغير المالك: صفوف فاضية تختفي — الكليكفيه واقفة في الديسباشر
    const payload = buildPanelMessage('admin_owner', {}, [], { ownerIs: false });
    const ids = idsOf(payload);
    assert.ok(!ids.some(id => /restart|maintenance|broadcast|reload|owner-|backup-/.test(id)));
});

// ── 2) dispatcher: owner gating + confirm flow ──

test('non-owner admin pressing restart gets the owner-only reply', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    // ناخد: Administrator permission بس (مش في OWNER_IDS)
    const i = makeInteraction({
        customId: 'at:admin:restart',
        member: {
            id: 'plain-admin',
            permissions: { has: () => true },
        },
        userId: 'plain-admin',
    });
    await handler(i);

    assert.equal(i.replies.length, 1);
    assert.match(i.replies[0].content, /للمالك فقط/);
});

test('owner pressing restart gets a confirm prompt (registry untouched yet)', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    // أمر restart مسجل داخلياً
    const ran = [];
    client.slashCommands.set('restart', {
        async execute(proxy) { ran.push('restart'); return proxy.reply({}); },
    });

    const i = makeInteraction({ customId: 'at:admin:restart' });
    await handler(i);

    assert.equal(ran.length, 0, 'must NOT run before confirmation');
    assert.equal(i.replies.length, 1);
    const r = i.replies[0];
    assert.match(r.content, /تأكيد مطلوب/);
    assert.match(r.content, /إعادة تشغيل البوت/);
    const ids = r.components[0].toJSON().components.map(b => b.custom_id);
    assert.deepEqual(ids, ['at:admin:confirm:restart', 'at:admin:cancel:restart']);
});

test('same-user confirm runs the action; different/absent pending is rejected', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    // registry item للـlockdown (kind=reg)
    const calls = [];
    client.menuRegistry.register({
        scope: 'mod',
        id: 'lockdown-on',
        label: 'قفل السيرفر',
        emoji: '🔒',
        section: 'protection',
        button: { type: 2, customId: 'security:lockdown:enable', label: 'قفل', style: 4 },
        handler: async () => { calls.push('lockdown'); return { ok: true }; },
    });

    // 1) دس القفل → برومبت (بدون تنفيذ)
    const press = makeInteraction({ customId: 'at:admin:lockdown-on' });
    await handler(press);
    assert.deepEqual(calls, [], 'not dispatched before confirm');

    // 2) مستخدم تاني يدس تأكيد → رفض (pending مربوط بالمستخدم الأول)
    const stranger = makeInteraction({
        customId: 'at:admin:confirm:lockdown-on',
        userId: 'someone-else',
        member: { id: 'someone-else' },
    });
    await handler(stranger);
    assert.match(stranger.replies[0].content, /انتهت صلاحية التأكيد/);
    assert.deepEqual(calls, []);

    // 3) نفس المستخدم يؤكد → التنفيذ يشتغل + الرسالة تتأشر
    const confirmer = makeInteraction({ customId: 'at:admin:confirm:lockdown-on' });
    await handler(confirmer);
    assert.deepEqual(calls, ['lockdown']);
    assert.ok(confirmer.updates.some(u => /جاري التنفيذ/.test(u.content ?? '')));
});

test('confirm without prior press is rejected (timeout path)', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    // «reload» مش مضروب في أي اختبار قبل كده → مفيش pending → مسار الصلاحية
    const i = makeInteraction({ customId: 'at:admin:confirm:reload' });
    await handler(i);
    assert.match(i.replies[0].content, /انتهت صلاحية التأكيد/);
});

test('cancel answers graciously and nothing runs', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const ran = [];
    client.slashCommands.set('restart', {
        async execute(proxy) { ran.push('restart'); return proxy.reply({}); },
    });

    const press = makeInteraction({ customId: 'at:admin:restart' });
    await handler(press);
    assert.equal(press.replies.length, 1);

    const cancel = makeInteraction({ customId: 'at:admin:cancel:restart' });
    await handler(cancel);
    assert.match(cancel.replies[0].content, /اتلغى/);
    assert.deepEqual(ran, []);
});

test('modal-type confirm (broadcast) opens the modal on confirm', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const press = makeInteraction({ customId: 'at:admin:broadcast' });
    await handler(press);
    assert.match(press.replies[0].content, /إذاعة/);
    assert.equal(press.modals.length, 0, 'no modal before confirm');

    const confirm = makeInteraction({ customId: 'at:admin:confirm:broadcast' });
    await handler(confirm);
    assert.equal(confirm.modals.length, 1);
    // الـmodal customId زي ما هو = at:modal:broadcast (التوافق مع MODALS)
    assert.equal(confirm.modals[0].data.custom_id ?? confirm.modals[0].customId, 'at:modal:broadcast');
});

test('old customIds still resolve: lockdown-off, punisher, owner-status categories intact', () => {
    // الأزرار القديمة كلها لسه في الكتالوج — الرسايل القديمة مش بتبوظ
    for (const key of ['ticket-config', 'verify-config', 'welcome-config', 'suggest-config', 'level-config', 'set-logs', 'roles', 'command-channel', 'security-config', 'punisher', 'punisher-status', 'lockdown-on', 'lockdown-off', 'backups-list', 'backups-create', 'owner-status', 'owner-log', 'owner-perms', 'backup-db', 'maintenance', 'broadcast', 'reload', 'restart', 'staff-help']) {
        assert.ok(HUB_ACTIONS[key], key + ' still in HUB_ACTIONS');
    }
});
