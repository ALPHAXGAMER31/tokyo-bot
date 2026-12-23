// ═══════════════════════════════════════════════════════════════
//  RED tests — cogs/security.js publishes through menu registry
// ═══════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';

function makeClient() {
    return {
        guilds: { cache: { size: 1 } },
        user: { id: 'bot-id', setPresence: () => {} },
        menuRegistry: null,
        slashCommands: new Map(),
        on: () => {},
        once: () => {},
        isReady: () => true,
        application: null,
    };
}

test('cogs/security.js exports a setup function', async () => {
    const mod = await import('../cogs/security.js');
    assert.equal(typeof mod.setup, 'function');
});

test('security cog does NOT register any slash commands directly', async () => {
    const { setup } = await import('../cogs/security.js');
    const client = makeClient();
    await setup(client);
    assert.equal(client.slashCommands.size, 0,
        'security cog must never call client.slashCommands.set() directly');
});
