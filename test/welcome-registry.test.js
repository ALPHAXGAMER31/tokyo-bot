// ═══════════════════════════════════════════════════════════════
//  📡 RED Tests — cogs/welcome.js publishes through registry
// ═══════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, isVerificationGated } from '../cogs/welcome.js';

function makeClient() {
    return {
        guilds: { cache: { size: 1 } },
        user: { id: 'bot-id', setPresence: () => {} },
        menuRegistry: null,
        slashCommands: new Map(),
        on: () => {},
        once: () => {},
    };
}

test('welcome.setup() registers /welcome-config in mod scope', async () => {
    const client = makeClient();
    await setup(client);
    const items = client.menuRegistry.getModItems();
    const welcomeItem = items.find(i => i.id === 'welcome-config');
    assert.ok(welcomeItem, 'welcome-config must be registered in /tokyo-admin');
    assert.equal(welcomeItem.scope, 'mod');
    assert.equal(welcomeItem.emoji, '👋');
    assert.match(welcomeItem.label, /ترحيب|الترحيب|إعدادات/);
    assert.equal(typeof welcomeItem.handler, 'function', 'handler must be wired');
});

test('welcome.setup() does NOT register any slash commands directly', async () => {
    const client = makeClient();
    await setup(client);
    assert.equal(client.slashCommands.size, 0,
        'welcome cog must never call client.slashCommands.set() directly');
});

test('welcome-config item carries admin section + usage', async () => {
    const client = makeClient();
    await setup(client);
    const item = client.menuRegistry.getModItems().find(i => i.id === 'welcome-config');
    assert.match(item.usage, /\//);
    assert.equal(item.section, 'systems');
});

// ── تأجيل الترحيب لِلحظة التحقق (isVerificationGated) ──

test('isVerificationGated is false without a verification config', () => {
    assert.equal(isVerificationGated(null), false);
    assert.equal(isVerificationGated(undefined), false);
    assert.equal(isVerificationGated({}), false);
});

test('isVerificationGated requires both enabled and role_id', () => {
    assert.equal(isVerificationGated({ enabled: 0, role_id: 'r1' }), false);
    assert.equal(isVerificationGated({ enabled: 1, role_id: null }), false);
    assert.equal(isVerificationGated({ enabled: 1, role_id: '' }), false);
});

test('isVerificationGated is true when verification is enabled with a role', () => {
    assert.equal(isVerificationGated({ enabled: 1, role_id: 'r1' }), true);
    assert.equal(isVerificationGated({ enabled: true, role_id: 'r1' }), true);
});
