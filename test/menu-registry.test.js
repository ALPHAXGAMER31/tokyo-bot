// ═══════════════════════════════════════════════════════════════
//  📡 RED Tests — Dynamic Menu Registry
//
//   These tests pin down the public API every cog will use to
//   register itself with the bot's dynamic /menu and /mod-menu
//   commands. No cog should ever call client.slashCommands.set()
//   directly anymore — the registry is the only path to surface
//   in the Discord sidebar.
// ═══════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createMenuRegistry,
    // Builder helpers (re-exported for cogs' convenience)
    row,
    menuButton,
    selectOption,
    buttonToBuilder,
    buildSelectMenu,
} from '../lib/menu-registry.js';

// ─── 1. Registry lifecycle ─────────────────────────────────────

test('createMenuRegistry returns an object with register, get, dispatch', () => {
    const reg = createMenuRegistry();
    assert.equal(typeof reg.register,       'function');
    assert.equal(typeof reg.getItems,       'function');
    assert.equal(typeof reg.getModItems,    'function');
    assert.equal(typeof reg.dispatch,       'function');
    assert.equal(typeof reg.findByCustomId, 'function');
});

test('registry starts empty', () => {
    const reg = createMenuRegistry();
    assert.deepEqual(reg.getItems(),    []);
    assert.deepEqual(reg.getModItems(), []);
});

// ─── 2. Public-side registration (for /menu) ──────────────────

test('register({ scope: "public", id, label, description, button }) adds to /menu', () => {
    const reg = createMenuRegistry();
    reg.register({
        scope      : 'public',
        id         : 'rank',
        label      : 'بطاقة المستوى',
        emoji      : '⭐',
        description: 'عرض XP والمستوى للعضو.',
        button     : menuButton('menu:public:btn:rank', 'بطاقتي', '🪪', 'primary'),
    });
    const items = reg.getItems();
    assert.equal(items.length, 1);
    assert.equal(items[0].id, 'rank');
    assert.equal(items[0].scope, 'public');
    assert.ok(items[0].button);
});

test('multiple public registrations stay unique by id', () => {
    const reg = createMenuRegistry();
    reg.register({ scope: 'public', id: 'rank',    label: 'A', emoji: '⭐' });
    reg.register({ scope: 'public', id: 'rank',    label: 'A2', emoji: '⭐' });  // dup
    reg.register({ scope: 'public', id: 'suggest', label: 'B', emoji: '💡' });
    const items = reg.getItems();
    assert.equal(items.length, 2, 'duplicate id should be ignored');
    assert.equal(items[0].id, 'rank');
});

// ─── 3. Mod-side registration (for /mod-menu) ──────────────────

test('register({ scope: "mod", ... }) lands only in getModItems()', () => {
    const reg = createMenuRegistry();
    reg.register({ scope: 'mod', id: 'welcome-config', label: 'الترحيب', emoji: '👋' });
    assert.deepEqual(reg.getItems(),    []);
    assert.equal(reg.getModItems().length, 1);
    assert.equal(reg.getModItems()[0].id, 'welcome-config');
});

test('register accepts a render() function for dynamic pages', () => {
    const reg = createMenuRegistry();
    reg.register({
        scope   : 'mod',
        id      : 'welcome-config',
        label   : 'الترحيب',
        emoji   : '👋',
        render  : (ctx) => ({ embed: { data: { title: 'preview for ' + ctx.guildId } } }),
    });
    const item = reg.getModItems()[0];
    assert.equal(typeof item.render, 'function');
    const out = item.render({ guildId: '1234' });
    assert.equal(out.embed.data.title, 'preview for 1234');
});

// ─── 4. onClick customId → item ───────────────────────────────

test('findByCustomId returns the registered item by button customId', () => {
    const reg = createMenuRegistry();
    reg.register({
        scope    : 'mod',
        id       : 'welcome-config',
        label    : 'الترحيب',
        emoji    : '👋',
        button   : menuButton('mod:welcome-config:open', 'فتح', '⚙️', 'primary'),
    });
    const item = reg.findByCustomId('mod:welcome-config:open');
    assert.ok(item, 'item must be found by customId');
    assert.equal(item.id, 'welcome-config');
});

test('findByCustomId returns null for unknown customId', () => {
    const reg = createMenuRegistry();
    assert.equal(reg.findByCustomId('not:registered'), null);
});

// ─── 5. dispatch wires customId → handler() ───────────────────

test('dispatch routes a button click to the registered handler', async () => {
    const reg = createMenuRegistry();
    const calls = [];
    reg.register({
        scope    : 'mod',
        id       : 'welcome-config',
        label    : 'الترحيب',
        emoji    : '👋',
        button   : menuButton('mod:welcome-config:set', 'ضبط', '⚙️'),
        handler  : async (ctx) => { calls.push(['called', ctx]); return { ok: true }; },
    });
    const result = await reg.dispatch('mod:welcome-config:set', { guildId: 'g1', userId: 'u1' });
    assert.deepEqual(result, { ok: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0][1].guildId, 'g1');
});

test('dispatch returns null for unknown customId (no throw)', async () => {
    const reg = createMenuRegistry();
    const result = await reg.dispatch('nope:nope:nope', {});
    assert.equal(result, null);
});

// ─── 6. Builder helpers ────────────────────────────────────────

test('row() produces an action row with customId-marked buttons', () => {
    const r = row(
        menuButton('a', 'A', '⭐'),
        menuButton('b', 'B', '💡'),
    );
    assert.equal(r.type, 1, 'ACTION_ROWS = 1');
    assert.equal(r.components.length, 2);
});

test('selectOption produces an option-shaped object', () => {
    const opt = selectOption('🏠 الرئيسية', 'menu:public:section:home', 'نظرة عامة على البوت', '🏠');
    assert.equal(opt.label, '🏠 الرئيسية');
    assert.equal(opt.value, 'menu:public:section:home');
    assert.equal(opt.description, 'نظرة عامة على البوت');
    assert.equal(opt.emoji.name, '🏠');
});

test('menuButton rejects unknown style and falls back to primary', () => {
    const b = menuButton('id', 'Label', '⭐', 'nonsense-style');
    assert.equal(b.style, 1, 'primary button style = 1');
});
