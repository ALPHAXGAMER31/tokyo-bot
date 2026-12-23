// ═══════════════════════════════════════════════════════════════
//  📈 اختبارات لوحة المستويات (ux/finish Task L)
//
//   بتثبّت:
//     1. لوحة admin_levels موجودة بأزرارها السبعة + رجوع، ≤5 لكل صف
//     2. admin_systems فيها زر اللوحة + إلغاء قناة الأوامر جنب قناة الأوامر
//     3. كل الأزرار admin-scope — غير الأدمن مش بيعرف يستخدمها
//     4. level-debug / unsetcommandchannel = أزرار cmd مباشرة
//     5. add-xp / remove-xp / set-level / simulate-xp = مودالات بتستدعي
//        نفس أمر السلاش الأصلي (المصادق عليه) — بتحقق رقمي وبحث عضو
//     6. reset-level = مودال (عضو بس) → تأكيد ephemeral بيقول **مين** العضو
//        (اسم الظهور/التاق/ID + المستوى والـXP الحاليين) → بعد ✅ بس بينفذ
//        (ux/polish Task P)
// ═══════════════════════════════════════════════════════════════

process.env.OWNER_IDS = 'owner-u1,owner-u2';   // قبل الاستيراد (بيتقرا runtime)

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    HUB_ACTIONS,
    PANELS,
    buildPanelMessage,
    MODALS,
    readModal,
    buildModal,
} from '../lib/hub.js';

// dynamic import عشان env يبقى متظبط قبل تحميل cogs/menu.js
const { setup, _pendingConfirms } = await import('../cogs/menu.js');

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
        levelingPeek: null,   // الاختبارات بتظبطها لكل حالة (زي التوصيل الحقيقي من cogs/leveling.js)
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
        guild: opts.guild ?? { id: 'g1' },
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

// تفاعل مودال (isModalSubmit) بحقول نصية
function makeModalInteraction({ modalName, values = {}, member, userId, guildMembers = {} }) {
    const gid = userId ?? OWNER;
    const i = {
        isChatInputCommand: () => false,
        isModalSubmit: () => true,
        isButton: () => false,
        customId: `at:modal:${modalName}`,
        user: { id: gid },
        member: member ?? OWNER_MEMBER,
        guild: {
            id: 'g1',
            members: { fetch: async (id) => guildMembers[id] ?? null },
        },
        channel: { id: 'c1' },
        fields: { getTextInputValue: (id) => values[id] ?? null },
        deferred: false,
        replied: false,
        replies: [],
        updates: [],
        showModal: async () => {},
        reply: async (p) => { i.replies.push(p); },
        editReply: async (p) => { i.updates.push(p); i.replies.push(p); },
        followUp: async (p) => { i.replies.push(p); },
        isRepliable: () => true,
    };
    return i;
}

// ── 1) بنية اللوحات ──

test('admin_systems فيها زر لوحة المستويات + إلغاء قناة الأوامر، وكل صف ≤5', () => {
    const payload = buildPanelMessage('admin_systems', {}, [], { ownerIs: true });
    const ids = idsOf(payload);
    for (const want of ['admin-levels', 'unsetcommandchannel', 'command-channel', 'level-config']) {
        assert.ok(ids.includes(`at:admin:${want}`), want);
    }
    assert.ok(payload.components.length <= 5);
    for (const row of payload.components) {
        assert.ok(row.toJSON().components.length <= 5, 'row size');
    }
    // إلغاء قناة الأوامر جنب قناة الأوامر في نفس الصف
    const rowWithChannel = payload.components
        .map(r => r.toJSON().components.map(b => b.custom_id))
        .find(ids => ids.includes('at:admin:command-channel'));
    assert.ok(rowWithChannel.includes('at:admin:unsetcommandchannel'));
});

test('admin_levels: موجودة، رجوع أول صف، فيها الأدوات السبعة، و≤5 لكل صف', () => {
    const panel = PANELS.admin_levels;
    assert.ok(panel, 'admin_levels missing');
    assert.equal(panel.scope, 'admin');
    assert.ok(panel.rows[0][0] === 'back');

    const ids = idsOf(buildPanelMessage('admin_levels', {}, [], {}));
    for (const want of ['level-debug', 'level-add-xp', 'level-remove-xp', 'level-set', 'level-reset', 'level-simulate', 'level-config']) {
        assert.ok(ids.includes(`at:admin:${want}`), want);
    }
    assert.ok(ids.includes('at:admin:back'));
    const payload = buildPanelMessage('admin_levels', {}, [], {});
    assert.ok(payload.components.length <= 5);
    for (const row of payload.components) {
        assert.ok(row.toJSON().components.length <= 5, 'row size');
    }
});

test('أنواع الإجراءات: level-debug وunsetcommandchannel = cmd، والباقي مودالات', () => {
    assert.equal(HUB_ACTIONS['level-debug'].kind, 'cmd');
    assert.equal(HUB_ACTIONS['unsetcommandchannel'].kind, 'cmd');
    for (const key of ['level-add-xp', 'level-remove-xp', 'level-set', 'level-reset', 'level-simulate']) {
        assert.equal(HUB_ACTIONS[key].kind, 'modal', key);
        assert.equal(HUB_ACTIONS[key].scope, 'admin', key);
    }
});

// ── 2) أزرار cmd المباشرة ──

test('غير الأدمن: أزرار المستويات مرفوضة والأمر مش بينفذ', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const ran = [];
    client.slashCommands.set('level-debug', { async execute() { ran.push('level-debug'); } });

    const i = makeInteraction({
        customId: 'at:admin:level-debug',
        member: { id: 'plain-user', permissions: { has: () => false } },
        userId: 'plain-user',
    });
    await handler(i);

    assert.deepEqual(ran, []);
    assert.match(i.replies[0].content, /للإدارة والمالك فقط/);
});

test('level-debug زر مباشر: أدمن يدوس → الأمر ينفذ', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const ran = [];
    client.slashCommands.set('level-debug', {
        async execute(proxy) { ran.push('level-debug'); return proxy.reply({ content: '🔧 ok' }); },
    });

    const i = makeInteraction({ customId: 'at:admin:level-debug' });
    await handler(i);
    assert.deepEqual(ran, ['level-debug']);
});

test('unsetcommandchannel زر مباشر: أدمن يدوس → الأمر ينفذ', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const ran = [];
    client.slashCommands.set('unsetcommandchannel', {
        async execute(proxy) { ran.push('unset'); return proxy.reply({ content: '✅' }); },
    });

    const i = makeInteraction({ customId: 'at:admin:unsetcommandchannel' });
    await handler(i);
    assert.deepEqual(ran, ['unset']);
});

// ── 3) مودالات المستويات ──

test('زر إضافة XP بيفتح مودال، والإرسال بينفذ نفس أمر add-xp بالعضو والكمية', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    // 1) الضغطة تفتح المودال (بدون تنفيذ)
    const press = makeInteraction({ customId: 'at:admin:level-add-xp' });
    await handler(press);
    assert.equal(press.modals.length, 1);
    assert.equal(press.replies.length, 0, 'مفيش تنفيذ قبل المودال');
    assert.equal(press.modals[0].toJSON().custom_id, 'at:modal:addxp');

    // 2) الإرسال بينفذ أمر add-xp الأصلي
    const ran = [];
    client.slashCommands.set('add-xp', {
        async execute(proxy) {
            const target = proxy.options.getUser('user');
            const amount = proxy.options.getInteger('amount');
            ran.push({ userId: target.id, username: target.username, amount });
            return proxy.reply({ content: `✅ ${target.username} +${amount}` });
        },
    });

    const targetUser = { id: '111111111111111111', username: 'target-user' };
    const submit = makeModalInteraction({
        modalName: 'addxp',
        values: { user: `<@${targetUser.id}>`, amount: '250' },
        guildMembers: { [targetUser.id]: { user: targetUser } },
    });
    await handler(submit);

    assert.deepEqual(ran, [{ userId: targetUser.id, username: 'target-user', amount: 250 }]);
    assert.ok(submit.replies.some(r => (r.content ?? '').includes('target-user')));
});

test('addxp: كمية غير رقمية أو خارج المدى → خطأ عربي والأمر مش بينفذ', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const ran = [];
    client.slashCommands.set('add-xp', { async execute() { ran.push('add-xp'); } });

    const memberFor = (id) => ({ user: { id, username: 'u-' + id } });
    for (const [values, pattern] of [
        [{ user: '<@111111111111111111>', amount: 'abc' }, /رقم صحيح/],
        [{ user: '<@111111111111111111>', amount: '0' }, /بين 1 و 1000000/],
        [{ user: '<@111111111111111111>', amount: '2000000' }, /بين 1 و 1000000/],
    ]) {
        const i = makeModalInteraction({
            modalName: 'addxp',
            values,
            guildMembers: { '111111111111111111': memberFor('111111111111111111') },
        });
        await handler(i);
        assert.match(i.replies[0].content, pattern, JSON.stringify(values));
    }
    assert.deepEqual(ran, [], 'الأمر ما نفذش في أي حالة فاشلة');
});

test('addxp: عضو مش موجود في السيرفر → خطأ عربي والأمر مش بينفذ', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const ran = [];
    client.slashCommands.set('add-xp', { async execute() { ran.push('add-xp'); } });

    const i = makeModalInteraction({
        modalName: 'addxp',
        values: { user: '111111111111111999', amount: '100' },
        guildMembers: {}, // مفيش عضو بالـID ده
    });
    await handler(i);

    assert.deepEqual(ran, []);
    assert.match(i.replies[0].content, /مش موجود في السيرفر/);
});

test('addxp: member ID مش رقمي → خطأ تنسيق والأمر مش بينفذ', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const ran = [];
    client.slashCommands.set('add-xp', { async execute() { ran.push('add-xp'); } });

    const i = makeModalInteraction({
        modalName: 'addxp',
        values: { user: 'not-an-id', amount: '100' },
    });
    await handler(i);

    assert.deepEqual(ran, []);
    assert.match(i.replies[0].content, /منشن للعضو أو الـID/);
});

test('مودال submit من غير الأدمن → مرفوض والأمر مش بينفذ', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const ran = [];
    client.slashCommands.set('add-xp', { async execute() { ran.push('add-xp'); } });

    const targetUser = { id: '111111111111111111', username: 'x' };
    const i = makeModalInteraction({
        modalName: 'addxp',
        values: { user: `<@${targetUser.id}>`, amount: '50' },
        member: { id: 'plain-user', permissions: { has: () => false } },
        userId: 'plain-user',
        guildMembers: { [targetUser.id]: { user: targetUser } },
    });
    await handler(i);

    assert.deepEqual(ran, []);
    assert.match(i.replies[0].content, /للإدارة والمالك فقط/);
});

test('set-level: مستوى خارج المدى → خطأ عربي؛ مستوى صحيح → الأمر ينفذ بنفس المنطق', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const ran = [];
    client.slashCommands.set('set-level', {
        async execute(proxy) {
            const target = proxy.options.getUser('user');
            const level = proxy.options.getInteger('level');
            ran.push({ userId: target.id, level });
            return proxy.reply({ content: '✅' });
        },
    });

    const targetUser = { id: '111111111111111112', username: 'lvl-target' };
    const members = { [targetUser.id]: { user: targetUser } };

    const bad = makeModalInteraction({
        modalName: 'setlevel', values: { user: `<@${targetUser.id}>`, level: '101' },
        guildMembers: members,
    });
    await handler(bad);
    assert.deepEqual(ran, []);
    assert.match(bad.replies[0].content, /بين 1 و 100/);

    const good = makeModalInteraction({
        modalName: 'setlevel', values: { user: `<@${targetUser.id}>`, level: '42' },
        guildMembers: members,
    });
    await handler(good);
    assert.deepEqual(ran, [{ userId: targetUser.id, level: 42 }]);
});

test('simulate-xp: المودال بيفتح والإرسال بينفذ أمر simulate-xp الأصلي', async () => {
    const client = makeFakeClient();
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const press = makeInteraction({ customId: 'at:admin:level-simulate' });
    await handler(press);
    assert.equal(press.modals.length, 1);
    assert.equal(press.modals[0].toJSON().custom_id, 'at:modal:simulate');

    const ran = [];
    client.slashCommands.set('simulate-xp', {
        async execute(proxy) {
            const target = proxy.options.getUser('user');
            const content = proxy.options.getString('content');
            ran.push({ userId: target.id, content });
            return proxy.reply({ content: '✅' });
        },
    });

    const targetUser = { id: '111111111111111113', username: 'sim-user' };
    const submit = makeModalInteraction({
        modalName: 'simulate',
        values: { user: `<@${targetUser.id}>`, content: 'رسالة تجربة للـXP' },
        guildMembers: { [targetUser.id]: { user: targetUser } },
    });
    await handler(submit);

    assert.deepEqual(ran, [{ userId: targetUser.id, content: 'رسالة تجربة للـXP' }]);
});

// ── 4) reset-level: مودال → تأكيد بيقول مين العضو → تنفيذ (ux/polish Task P) ──

test('reset-level: الضغطة بتفتح المودال على طول، والإرسال بيعرض تأكيد بيقول مين العضو، و✅ بينفذ مرة واحدة بس', async () => {
    const client = makeFakeClient();
    client.levelingPeek = () => ({ level: 3, total_xp: 1500 });
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    // 1) الضغطة → المودال على طول (من غير برومبت تأكيد مسبق)
    const press = makeInteraction({ customId: 'at:admin:level-reset' });
    await handler(press);
    assert.equal(press.modals.length, 1);
    assert.equal(press.modals[0].toJSON().custom_id, 'at:modal:resetlevel');

    // 2) إرسال المودال → تأكيد ephemeral بيقول مين العضو بالظبط (من غير تنفيذ)
    const ran = [];
    client.slashCommands.set('reset-level', {
        async execute(proxy) {
            const target = proxy.options.getUser('user');
            ran.push({ userId: target.id });
            return proxy.reply({ content: '✅ تم التصفير' });
        },
    });
    const targetUser = { id: '111111111111111114', username: 'reset-target', tag: 'reset-target#0001' };
    const submit = makeModalInteraction({
        modalName: 'resetlevel',
        values: { user: `<@${targetUser.id}>` },
        guildMembers: { [targetUser.id]: { user: targetUser, displayName: 'عضو التجربة' } },
    });
    await handler(submit);
    assert.deepEqual(ran, [], 'التأكيد لازم يسبق التنفيذ');

    const confirmMsg = submit.replies[0];
    assert.match(confirmMsg.content, /تأكيد تصفير مستوى/);
    assert.match(confirmMsg.content, /عضو التجربة/, 'اسم الظهور');
    assert.match(confirmMsg.content, /reset-target#0001/, 'التاق');
    assert.match(confirmMsg.content, /111111111111111114/, 'الـID');
    assert.match(confirmMsg.content, /Level 3 — 1500 XP/, 'المستوى والـXP الحاليين');
    const confirmIds = confirmMsg.components[0].toJSON().components.map(b => b.custom_id);
    assert.deepEqual(confirmIds, ['at:admin:confirm:level-reset', 'at:admin:cancel:level-reset']);

    // مدخول التأكيد شايل العضو المستهدف ومربوط بنفس المستخدم
    const pending = _pendingConfirms.get(`${OWNER}:level-reset`);
    assert.ok(pending, 'مدخول التأكيد موجود');
    assert.equal(pending.targetUser.id, targetUser.id);

    // 3) ✅ → تنفيذ أمر reset-level الأصلي (بنفس الـhandler — من غير منطق مكرر)
    const confirmer = makeInteraction({ customId: 'at:admin:confirm:level-reset' });
    await handler(confirmer);
    assert.deepEqual(ran, [{ userId: targetUser.id }]);
    assert.ok(confirmer.updates.some(u => /اتأكد/.test(u.content ?? '')));

    // 4) استخدام واحد: الضغطة التانية مرفوضة
    const again = makeInteraction({ customId: 'at:admin:confirm:level-reset' });
    await handler(again);
    assert.match(again.replies[0].content, /انتهت صلاحية التأكيد/);
    assert.deepEqual(ran, [{ userId: targetUser.id }], 'مفيش تنفيذ تاني');
});

test('reset-level: الإلغاء ❌ بيرد بلطف، بيستهلك التأكيد، ومفيش تنفيذ', async () => {
    const client = makeFakeClient();
    client.levelingPeek = () => ({ level: 0, total_xp: 0 });
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const ran = [];
    client.slashCommands.set('reset-level', { async execute() { ran.push('reset-level'); } });

    const targetUser = { id: '111111111111111115', username: 'cancel-target' };
    const submit = makeModalInteraction({
        modalName: 'resetlevel',
        values: { user: `<@${targetUser.id}>` },
        guildMembers: { [targetUser.id]: { user: targetUser } },
    });
    await handler(submit);
    assert.ok(_pendingConfirms.has(`${OWNER}:level-reset`), 'مدخول التأكيد موجود');

    const cancel = makeInteraction({ customId: 'at:admin:cancel:level-reset' });
    await handler(cancel);
    assert.match(cancel.replies[0].content, /اتلغى/);
    assert.equal(cancel.modals.length, 0);
    assert.equal(_pendingConfirms.has(`${OWNER}:level-reset`), false, 'التأكيد اتستهلك');
    assert.deepEqual(ran, [], 'الإلغاء ما نفذش حاجة');
});

test('reset-level: التأكيد المنتهي (30 ثانية) بيرفض وبينمسح ومفيش تنفيذ', async () => {
    const client = makeFakeClient();
    client.levelingPeek = () => ({ level: 1, total_xp: 10 });
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const ran = [];
    client.slashCommands.set('reset-level', { async execute() { ran.push('reset-level'); } });

    const targetUser = { id: '111111111111111116', username: 'expired-target' };
    const submit = makeModalInteraction({
        modalName: 'resetlevel',
        values: { user: `<@${targetUser.id}>` },
        guildMembers: { [targetUser.id]: { user: targetUser } },
    });
    await handler(submit);

    // محاكاة مرور 30 ثانية من غير انتظار — نفس مدخول التأكيد بالظبط
    const pending = _pendingConfirms.get(`${OWNER}:level-reset`);
    assert.ok(pending, 'مدخول التأكيد موجود قبل الانتهاء');
    pending.expiresAt = Date.now() - 1;

    const late = makeInteraction({ customId: 'at:admin:confirm:level-reset' });
    await handler(late);
    assert.match(late.replies[0].content, /انتهت صلاحية التأكيد/);
    assert.equal(_pendingConfirms.has(`${OWNER}:level-reset`), false, 'المدخول المنتهي اتمسح');
    assert.deepEqual(ran, [], 'الانتهاء ما نفذش حاجة');
});

test('reset-level: مستخدم تاني مينفعش يأكد — ومدخول المالك بيفضل سليم وهو اللي يقدر يأكد', async () => {
    const client = makeFakeClient();
    client.levelingPeek = () => ({ level: 2, total_xp: 40 });
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const ran = [];
    client.slashCommands.set('reset-level', {
        async execute(proxy) {
            const target = proxy.options.getUser('user');
            ran.push({ userId: target.id });
        },
    });

    const targetUser = { id: '111111111111111117', username: 'bound-target' };
    const submit = makeModalInteraction({
        modalName: 'resetlevel',
        values: { user: `<@${targetUser.id}>` },
        guildMembers: { [targetUser.id]: { user: targetUser } },
    });
    await handler(submit);

    // مستخدم تاني — المفتاح مربوط بالمستخدم الأصلي، فمفيش عنده مدخول
    const stranger = makeInteraction({
        customId: 'at:admin:confirm:level-reset',
        userId: 'someone-else',
        member: { id: 'someone-else' },
    });
    await handler(stranger);
    assert.match(stranger.replies[0].content, /انتهت صلاحية التأكيد/);
    assert.deepEqual(ran, []);

    // مدخول المالك ما اتأثر — ونفس المالك يقدر يأكد بعدها
    const pending = _pendingConfirms.get(`${OWNER}:level-reset`);
    assert.ok(pending, 'مدخول المالك سليم');
    assert.equal(pending.targetUser.id, targetUser.id);

    const owner = makeInteraction({ customId: 'at:admin:confirm:level-reset' });
    await handler(owner);
    assert.deepEqual(ran, [{ userId: targetUser.id }]);
});

test('reset-level: عضو مش موجود في السيرفر → خطأ ومفيش مدخول تأكيد ولا تنفيذ', async () => {
    const client = makeFakeClient();
    client.levelingPeek = () => ({ level: 5, total_xp: 900 });
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const ran = [];
    client.slashCommands.set('reset-level', { async execute() { ran.push('reset-level'); } });

    const submit = makeModalInteraction({
        modalName: 'resetlevel',
        values: { user: '<@111111111111111118>' },
        guildMembers: {},   // fetch بيرجع null — العضو مش في السيرفر
    });
    await handler(submit);
    assert.match(submit.replies[0].content, /العضو مش موجود في السيرفر/);
    assert.equal(_pendingConfirms.has(`${OWNER}:level-reset`), false, 'مفيش مدخول تأكيد');
    assert.deepEqual(ran, []);
});

test('reset-level: غير الأدمن في المودال → مرفوض ومفيش مدخول تأكيد ولا تنفيذ', async () => {
    const client = makeFakeClient();
    client.levelingPeek = () => ({ level: 5, total_xp: 900 });
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const ran = [];
    client.slashCommands.set('reset-level', { async execute() { ran.push('reset-level'); } });

    const targetUser = { id: '111111111111111119', username: 'denied-target' };
    const submit = makeModalInteraction({
        modalName: 'resetlevel',
        values: { user: `<@${targetUser.id}>` },
        member: { id: 'plain-user', permissions: { has: () => false } },
        userId: 'plain-user',
        guildMembers: { [targetUser.id]: { user: targetUser } },
    });
    await handler(submit);
    assert.match(submit.replies[0].content, /للإدارة والمالك فقط/);
    assert.equal(_pendingConfirms.has('plain-user:level-reset'), false, 'مفيش مدخول تأكيد');
    assert.deepEqual(ran, []);
});

test('reset-level: مفيش بيانات مستوى محفوظة → رسالة التأكيد توضح كده بدل أرقام وهمية', async () => {
    const client = makeFakeClient();
    client.levelingPeek = () => null;
    await setup(client);
    const handler = client._handlers.get('interactionCreate');

    const targetUser = { id: '111111111111111120', username: 'fresh-target' };
    const submit = makeModalInteraction({
        modalName: 'resetlevel',
        values: { user: `<@${targetUser.id}>` },
        guildMembers: { [targetUser.id]: { user: targetUser, displayName: 'عضو جديد' } },
    });
    await handler(submit);
    assert.match(submit.replies[0].content, /تأكيد تصفير مستوى/);
    assert.match(submit.replies[0].content, /عضو جديد/);
    assert.match(submit.replies[0].content, /مفيش بيانات مستوى محفوظة/);
});

// ── 5) عقود المودالات ──

test('عقود المودالات الخمسة: command صحيح + user:true + تحقق رقمي في readModal', () => {
    assert.equal(MODALS.addxp.command, 'add-xp');
    assert.equal(MODALS.removexp.command, 'remove-xp');
    assert.equal(MODALS.setlevel.command, 'set-level');
    assert.equal(MODALS.resetlevel.command, 'reset-level');
    assert.equal(MODALS.simulate.command, 'simulate-xp');

    for (const name of ['addxp', 'removexp', 'setlevel', 'resetlevel', 'simulate']) {
        const userField = MODALS[name].fields.find(f => f.id === 'user');
        assert.ok(userField?.user, `${name}: user:true`);
        assert.ok(buildModal(name), `${name}: buildModal`);
    }

    // readModal: رقم صحيح داخل المدى
    const ok = readModal('addxp', { getTextInputValue: (id) => (id === 'user' ? '<@123>' : '500') });
    assert.deepEqual(ok.options, { user: '<@123>', amount: 500 });
    assert.deepEqual(ok.resolveUser, ['user']);

    // readModal: خارج المدى → خطأ
    assert.throws(() => readModal('setlevel', { getTextInputValue: (id) => (id === 'user' ? 'x' : '0') }), /بين 1 و 100/);
    assert.throws(() => readModal('addxp', { getTextInputValue: (id) => (id === 'user' ? 'x' : '1.5') }), /رقم صحيح/);
});
