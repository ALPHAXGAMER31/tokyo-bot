// ═══════════════════════════════════════════════════════════════
//  📡 RED Tests — cogs/menu.js (AT two-command hub)
//
//   Pins the contract the menu cog exposes at runtime:
//     1. registers exactly 2 commands: at, tokyo-admin
//     2. provides a registry factory used by every cog
//     3. wires hub buttons → registry dispatch
//     4. wipes old slash commands on startup
// ═══════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../cogs/menu.js';

function makeFakeClient() {
    const slash = new Map();
    const handlers = new Map();
    return {
        user: { id: 'bot-id-1', setPresence: () => {} },
        guilds: { cache: { size: 1, values: () => [], forEach: () => {} } },
        ownerIds: new Set(['1343208964971692042']),
        menuRegistry: null,           // will be attached by menu cog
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

test('setup installs client.menuRegistry (a callable registry object)', async () => {
    const client = makeFakeClient();
    await setup(client);
    assert.ok(client.menuRegistry, 'menuRegistry should be installed');
    assert.equal(typeof client.menuRegistry.register, 'function');
    assert.equal(typeof client.menuRegistry.dispatch, 'function');
});

test('setup registers exactly 2 slash commands: at, tokyo-admin', async () => {
    const client = makeFakeClient();
    await setup(client);
    const names = [...client.slashCommands.keys()].sort();
    assert.deepEqual(names, ['tokyo', 'tokyo-admin']);
});

test('client.menuRegistry.getItems() and getModItems() start empty', async () => {
    const client = makeFakeClient();
    await setup(client);
    assert.deepEqual(client.menuRegistry.getItems(), []);
    assert.deepEqual(client.menuRegistry.getModItems(), []);
});

test('items registered after setup() appear in the correct scope', async () => {
    const client = makeFakeClient();
    await setup(client);

    client.menuRegistry.register({
        scope: 'public', id: 'rank', label: 'بطاقة المستوى', emoji: '⭐',
        usage: '/rank', description: 'XP', section: 'profile',
    });
    client.menuRegistry.register({
        scope: 'mod', id: 'lockdown', label: 'إغلاق', emoji: '🔒',
        usage: '/lockdown', description: 'lock', section: 'protection',
    });

    assert.equal(client.menuRegistry.getItems().length, 1);
    assert.equal(client.menuRegistry.getModItems().length, 1);
});

test('hub button routes an admin action through registry.dispatch', async () => {
    const client = makeFakeClient();
    await setup(client);

    const calls = [];
    client.menuRegistry.register({
        scope : 'mod',
        id    : 'ticket-config',
        label : 'إعدادات التذاكر',
        emoji : '🎟️',
        section: 'systems',
        button: { type: 2, customId: 'ticket:config:open', label: 'تعديل', style: 1 },
        handler: async () => { calls.push('ticket-config'); return { ok: true }; },
    });

    const buttonHandler = client._handlers.get('interactionCreate');
    assert.ok(buttonHandler, 'expected interactionCreate handler to be registered');

    const fakeInteraction = {
        isChatInputCommand: () => false,
        isModalSubmit: () => false,
        isButton: () => true,
        customId: 'at:admin:ticket-config',
        user: { id: 'u1' },
        member: { owner: true, id: 'u1' },
        guild: { id: 'g1' },
        channel: { id: 'c1' },
        deferUpdate: async () => {},
        reply: async () => {},
        followUp: async () => {},
        update: async () => {},
    };
    await buttonHandler(fakeInteraction);
    assert.deepEqual(calls, ['ticket-config']);
});

test('unknown customId is silently ignored (no throw)', async () => {
    const client = makeFakeClient();
    await setup(client);

    const buttonHandler = client._handlers.get('interactionCreate');
    const fakeInteraction = {
        isChatInputCommand: () => false,
        isModalSubmit: () => false,
        isButton: () => true,
        customId: 'not-a-known-id',
        reply: async () => {},
        update: async () => {},
    };
    await buttonHandler(fakeInteraction);
    // Should not throw — that's the test.
    assert.ok(true);
});

test('chatInputCommand /tokyo executes against the dispatcher', async () => {
    const client = makeFakeClient();
    await setup(client);

    const aoCmd = client.slashCommands.get('tokyo');
    assert.ok(aoCmd);
    assert.equal(typeof aoCmd.execute, 'function');

    const replies = [];
    const fakeInteraction = {
        isChatInputCommand: () => false,
        isButton: () => false,
        deferred: false, replied: false,
        deferReply: async () => { fakeInteraction.deferred = true; },
        editReply: async (payload) => { replies.push(payload); },
        reply: async (payload) => { replies.push(payload); },
        guild: { id: 'g1', name: 'Test', memberCount: 42 },
        channel: { send: async () => {} },
        user: { id: 'u1' },
    };
    await aoCmd.execute(fakeInteraction, client);
    assert.ok(replies.length > 0, '/tokyo should reply with the hub embed');
    const embed = replies[0].embeds?.[0];
    assert.ok(embed, '/tokyo embed missing');
    assert.ok(embed.data?.title, '/tokyo embed title missing');
    assert.ok((replies[0].components?.length ?? 0) > 0, '/tokyo should render buttons');
});
