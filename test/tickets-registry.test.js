// ═══════════════════════════════════════════════════════════════
//  RED tests — cogs/tickets.js published through menu registry
// ═══════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../cogs/tickets.js';

function makeClient() {
    return {
        guilds: { cache: { size: 1 } },
        user: { id: 'bot-id', setPresence: () => {} },
        menuRegistry: null,
        slashCommands: new Map(),
        on: () => {},
    };
}

test('tickets.setup() registers /ticket-config in mod scope', async () => {
    const client = makeClient();
    await setup(client);
    const items = client.menuRegistry.getModItems();
    const cfgItem = items.find(i => i.id === 'ticket-config');
    assert.ok(cfgItem, 'ticket-config must be registered in /tokyo-admin');
    assert.equal(cfgItem.scope, 'mod');
    assert.equal(typeof cfgItem.handler, 'function');
});

test('tickets.setup() does NOT register any slash commands directly', async () => {
    const client = makeClient();
    await setup(client);
    assert.equal(client.slashCommands.size, 0,
        'tickets cog must never call client.slashCommands.set() directly');
});

test('ticket-config item shows set + view sub-actions via description', async () => {
    const client = makeClient();
    await setup(client);
    const item = client.menuRegistry.getModItems().find(i => i.id === 'ticket-config');
    assert.match(item.description, /بانل|لوحة|إعدادات/);
    assert.match(item.section, /systems/i);
});
