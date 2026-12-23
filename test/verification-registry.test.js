// ═══════════════════════════════════════════════════════════════
//  RED tests — cogs/verification.js publishes through registry
// ═══════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';

function makeClient() {
    return {
        guilds: { cache: { size: 0 } },
        user: { id: 'bot-id', setPresence: () => {} },
        menuRegistry: null,
        slashCommands: new Map(),
        on: () => {},
        once: () => {},
        isReady: () => false,
    };
}

test('cogs/verification.js exports a setup function', async () => {
    const mod = await import('../cogs/verification.js');
    assert.equal(typeof mod.setup, 'function');
});

test('verification cog does NOT register any slash commands directly', async () => {
    const { setup } = await import('../cogs/verification.js');
    const client = makeClient();
    await setup(client);
    assert.equal(client.slashCommands.size, 0,
        'verification cog must never call client.slashCommands.set() directly');
});
