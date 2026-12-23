// ═══════════════════════════════════════════════════════════════
//  🧭 RED Tests — lib/hub.js public home (ux/hub-redesign Task B
//                 + ux/slim-hub + fix/owner-infinite)
//
//   Pins the reshaped public hub contract:
//     1. verify/welcome/server-stats/bot-stats/ping removed (Task B),
//        old buttons answer the friendly fallback instead of failing
//     2. stats/ticket/help removed from the home panel (ux/slim-hub;
//        ticket briefly restored in fix/owner-infinite Task D, then
//        removed again by owner request) — stats/tickets/guide live
//        in their own dedicated channels
//     3. home rows: 4 core buttons (+ music/quran only with media)
//     4. media actions gated when MEDIA_ENABLED is off (default in
//        tests — cogs read process.env directly, no dotenv here)
// ═══════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags } from 'discord.js';
import {
    HUB_ACTIONS,
    PANELS,
    REMOVED_HUB_ACTIONS,
    MEDIA_ACTIONS,
    isMediaGated,
    buildRow,
    buildPanelMessage,
} from '../lib/hub.js';
import { setup } from '../cogs/menu.js';

// ── helpers ──

const idsOf = (payload) => payload.components
    .flatMap(row => row.toJSON().components.map(b => b.custom_id));

const CORE_HOME_IDS = [
    'at:public:rank',
    'at:public:leaderboard',
    'at:public:eco',
    'at:public:rooms',
    'at:public:suggest',
];

// 🧠 الصف التاني: البوت الذكي (اسأل + مسح المحادثة) — قبل الميديا
const AI_ROW_IDS = ['at:public:ai', 'at:public:ai-reset'];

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
        application: {
            commands: {
                set: async (arr) => arr,
                cache: { size: 0 },
            },
        },
        _handlers: handlers,
    };
}

// ── 1) removed actions / panels ──

test('removed actions: gone from catalog, listed in REMOVED_HUB_ACTIONS', () => {
    // ملاحظة: ticket رجع للوحة في Task D وبعدين اتشال تاني — بس السطر الحالي
    // في lib/hub.js لسه فيه ticket و ai؛ العقد الحالي: ticket مش في REMOVED
    for (const key of ['verify', 'welcome', 'server-stats', 'bot-stats', 'ping', 'stats', 'help']) {
        assert.ok(REMOVED_HUB_ACTIONS.has(key), key + ' should be listed as removed');
        assert.equal(HUB_ACTIONS[key], undefined, key + ' should not be in HUB_ACTIONS');
    }
});

test('removed panels: public_stats / public_verify / public_welcome / public_help gone', () => {
    assert.equal(PANELS.public_stats, undefined);
    assert.equal(PANELS.public_verify, undefined);
    assert.equal(PANELS.public_welcome, undefined);
    assert.equal(PANELS.public_help, undefined);
});

test('stale removed buttons answer the friendly fallback, ephemeral, without reaching old handlers', async () => {
    const client = makeFakeClient();
    await setup(client);
    const buttonHandler = client._handlers.get('interactionCreate');

    const replies = [];
    let deferCalls = 0;
    let updates = 0;
    const statsSeen = [];
    // عمود تجسيس: لو الزر وصل للهندلر القديم (runCommand) هيتنادى
    client.slashCommands.set('stats', {
        async execute() { statsSeen.push(1); return {}; },
    });

    const press = (customId) => buttonHandler({
        isChatInputCommand: () => false,
        isModalSubmit: () => false,
        isButton: () => true,
        customId,
        deferUpdate: async () => { deferCalls++; },
        reply: async (p) => { replies.push(p); },
        followUp: async () => {},
        update: async () => { updates++; },
    });

    await press('at:public:welcome');
    await press('at:public:verify');
    await press('at:public:ping');
    await press('at:public:bot-stats');
    // ux/slim-hub: stats/ticket/help — (ticket رجع مؤقتًا في Task D
    // وبعدين اتشال تاني بطلب المالك)
    await press('at:public:stats');
    await press('at:public:help');

    assert.equal(replies.length, 6);
    for (const r of replies) {
        assert.match(r.content, /الزر ده اتشال/);
        assert.match(r.content, /\/tokyo(?![a-z-])/);
        assert.equal(r.flags, MessageFlags.Ephemeral);
    }

    // مش بيوصّل للهندلرات القديمة: stats→runCommand (ما اتنفذش)،
    // ticket→renderPanel وhelp→renderHelp (الاتنين بيعملوا deferUpdate الأول)
    assert.deepEqual(statsSeen, []);
    assert.equal(deferCalls, 0);
    assert.equal(updates, 0);
});

// ── 3) home layout ──

test('public home (media off): core buttons + AI row, no media row', () => {
    const payload = buildPanelMessage('public_home', { mediaEnabled: false });
    assert.deepEqual(idsOf(payload), [...CORE_HOME_IDS, ...AI_ROW_IDS]);
    assert.equal(payload.components.length, 2);
    // لا صف ميديا — ووصف اللوحة مش بيشاور عليها
    assert.doesNotMatch(payload.embeds[0].data.description, /🎵/);
});

test('public home (media on): core + AI + music/quran row', () => {
    const payload = buildPanelMessage('public_home', { mediaEnabled: true }, [], { mediaEnabled: true });
    assert.deepEqual(
        idsOf(payload),
        [...CORE_HOME_IDS, ...AI_ROW_IDS, 'at:public:music', 'at:public:quran'],
    );
    assert.match(payload.embeds[0].data.description, /🎵 موسيقى/);
});

test('home rows stay ≤ 3 and ≤ 5 buttons per row in both states', () => {
    for (const media of [false, true]) {
        const payload = buildPanelMessage('public_home', { mediaEnabled: media }, [], { mediaEnabled: media });
        assert.ok(payload.components.length <= 3);
        for (const row of payload.components) {
            assert.ok(row.toJSON().components.length <= 5);
        }
    }
});

// ── 3b) hub invariants (ux/slim-hub Task 3 — مطابقة طلب المالك النهائي) ──

test('home embed description no longer mentions stats, tickets, or the guide', () => {
    for (const media of [false, true]) {
        const payload = buildPanelMessage('public_home', { mediaEnabled: media }, [], { mediaEnabled: media });
        const desc = payload.embeds[0].data.description ?? '';
        assert.doesNotMatch(desc, /تذكرة|تذاكر|إحصائيات|الدليل/);
    }
});

test('no removed action id appears in any public panel (media off and on)', () => {
    for (const [panelId, panel] of Object.entries(PANELS)) {
        if (panel.scope !== 'public') continue;
        for (const media of [false, true]) {
            const payload = buildPanelMessage(panelId, { mediaEnabled: media }, [], { mediaEnabled: media });
            for (const rid of REMOVED_HUB_ACTIONS) {
                assert.ok(
                    !idsOf(payload).includes(`at:public:${rid}`),
                    `${panelId} must not contain the removed id ${rid} (media=${media})`,
                );
            }
        }
    }
});

test('every panel (both scopes) stays within 5 rows × 5 buttons (media off and on)', () => {
    for (const [panelId] of Object.entries(PANELS)) {
        for (const media of [false, true]) {
            const payload = buildPanelMessage(panelId, { mediaEnabled: media }, [], { mediaEnabled: media });
            assert.ok(payload.components.length <= 5, `${panelId}: ${payload.components.length} rows`);
            for (const row of payload.components) {
                const n = row.toJSON().components.length;
                assert.ok(n <= 5, `${panelId}: a row has ${n} buttons`);
            }
        }
    }
});

// ── 4) media gating ──

test('isMediaGated: blocks all media actions/panels when off, passes when on', () => {
    for (const key of MEDIA_ACTIONS) {
        assert.equal(isMediaGated(key, { mediaEnabled: false }), true, key);
        assert.equal(isMediaGated(key, { mediaEnabled: true }), false, key);
    }
    assert.equal(isMediaGated('public_music', { mediaEnabled: false }), true);
    assert.equal(isMediaGated('public_quran', { mediaEnabled: false }), true);
    assert.equal(isMediaGated('rank'), false);
    assert.equal(isMediaGated('suggest'), false);
});

test('buildRow filters gated keys and returns null for an all-gated row', () => {
    const off = buildRow(['rooms', 'music', 'play'], 'public', { mediaEnabled: false });
    assert.deepEqual(
        off.toJSON().components.map(b => b.custom_id),
        ['at:public:rooms'],
    );
    assert.equal(buildRow(['music', 'quran'], 'public', { mediaEnabled: false }), null);
    const on = buildRow(['music'], 'public', { mediaEnabled: true });
    assert.deepEqual(on.toJSON().components.map(b => b.custom_id), ['at:public:music']);
});

test('unknown panel id (old public_stats) still falls back to the home panel', () => {
    const payload = buildPanelMessage('public_stats', { mediaEnabled: false });
    assert.deepEqual(idsOf(payload), [...CORE_HOME_IDS, ...AI_ROW_IDS]);
});

test('stale media button replies the disabled message (tests run without MEDIA_ENABLED)', async () => {
    const client = makeFakeClient();
    await setup(client);
    const buttonHandler = client._handlers.get('interactionCreate');

    const replies = [];
    const press = (customId) => buttonHandler({
        isChatInputCommand: () => false,
        isModalSubmit: () => false,
        isButton: () => true,
        customId,
        deferUpdate: async () => {},
        reply: async (p) => { replies.push(p); },
        followUp: async () => {},
        update: async () => {},
    });

    await press('at:public:music');
    await press('at:public:play');

    assert.equal(replies.length, 2);
    for (const r of replies) assert.match(r.content, /مقفولين/);
});
