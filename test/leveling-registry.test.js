// ═══════════════════════════════════════════════════════════════
//  RED tests — cogs/leveling.js publishes through menu registry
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

test('cogs/leveling.js exports a setup function', async () => {
    const mod = await import('../cogs/leveling.js');
    assert.equal(typeof mod.setup, 'function');
});

test('leveling cog exposes its commands to the /𝐓𝐨𝐤𝐲𝐨 Hub dispatcher', async () => {
    const { setup } = await import('../cogs/leveling.js');
    const client = makeClient();
    await setup(client);
    // The hub runs these internally; index.js filters what reaches Discord
    // down to /tokyo + /tokyo-admin, so they never show up as standalone commands.
    assert.ok(client.slashCommands.has('rank'), 'rank should be available to the hub');
    assert.ok(client.slashCommands.has('leaderboard'), 'leaderboard should be available to the hub');
});