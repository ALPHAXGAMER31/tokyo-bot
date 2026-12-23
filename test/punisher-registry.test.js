// ═══════════════════════════════════════════════════════════════
//  RED tests — cogs/punisher.js publishes through menu registry
// ═══════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';

function makeClient() {
    return {
        guilds: {
            cache: {
                size: 0,
                forEach: () => {},
                values: () => [],
                get: () => undefined,
                * [Symbol.iterator]() {},
            },
        },
        user: { id: 'bot-id', setPresence: () => {} },
        menuRegistry: null,
        slashCommands: new Map(),
        on: () => {},
        once: () => {},
        isReady: () => false,
    };
}

test('cogs/punisher.js exports an async setup function', async () => {
    const mod = await import('../cogs/punisher.js');
    assert.equal(typeof mod.setup, 'function');
});

test('punisher.setup() does NOT register any slash commands directly', async (t) => {
    // The cog spawns 3 setInterval timers (15s/5min/2min); we disable
    // them via env flag so the runner can exit.
    process.env.DISABLE_PUNISHER_TIMERS = '1';
    try {
        const { setup } = await import('../cogs/punisher.js');
        const client = makeClient();
        await setup(client);
        assert.equal(client.slashCommands.size, 0,
            'punisher cog must never call client.slashCommands.set() directly');
    } finally {
        delete process.env.DISABLE_PUNISHER_TIMERS;
    }
    t.diagnostic('punisher cog loaded without registering slash commands');
});
