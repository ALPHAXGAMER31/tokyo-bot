// ═══════════════════════════════════════════════════════════════
//  📖 Tests — lib/menu.js text-only help embeds (ux/hub-redesign)
//
//   buildHelpEmbed / buildStaffHelpEmbed are the only renderers
//   left after Task E removed the old menu/mod-menu embed layer;
//   the hub "دليل" buttons use them against the live registry.
// ═══════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildHelpEmbed,
    buildStaffHelpEmbed,
} from '../lib/menu.js';
import { createMenuRegistry } from '../lib/menu-registry.js';

// ─── Description-page embed builders ──────────────────────────

test('buildHelpEmbed renders the public catalog as a description list', () => {
    const reg = createMenuRegistry();
    reg.register({ scope: 'public', id: 'rank', label: 'بطاقة المستوى', emoji: '⭐', usage: '/rank', section: 'profile', description: 'عرض XP' });
    reg.register({ scope: 'public', id: 'leaderboard', label: 'المتصدرين', emoji: '🏆', usage: '/leaderboard', section: 'profile', description: 'لوحة المتصدرين' });

    const embed = buildHelpEmbed({ guildName: 'Test' }, reg);
    const text = embed.data.description + ' ' + embed.data.fields?.map(f => f.value).join(' ');
    assert.ok(text.includes('بطاقة المستوى'));
    assert.ok(text.includes('المتصدرين'));
    assert.ok(text.includes('/rank'));
    assert.ok(text.includes('/leaderboard'));
});

test('buildStaffHelpEmbed renders the mod catalog as a description list', () => {
    const reg = createMenuRegistry();
    reg.register({ scope: 'mod', id: 'welcome-config', label: 'إعدادات الترحيب', emoji: '👋', usage: '/welcome-config', section: 'systems', description: 'ضبط الترحيب' });
    reg.register({ scope: 'mod', id: 'lockdown',       label: 'إغلاق السيرفر',   emoji: '🔒', usage: '/lockdown',       section: 'protection', description: 'منع الكتابة' });

    const embed = buildStaffHelpEmbed({ guildName: 'Test', memberCount: 42 }, reg);
    const text = embed.data.description + ' ' + embed.data.fields?.map(f => f.value).join(' ');
    assert.ok(text.includes('إعدادات الترحيب'));
    assert.ok(text.includes('إغلاق السيرفر'));
});

// ─── Field size limit guard ───────────────────────────────────

test('every embed field stays under Discord\'s 1024-char value limit', () => {
    const reg = createMenuRegistry();
    for (let i = 0; i < 30; i++) {
        reg.register({ scope: 'mod', id: `cmd-${i}`, label: `Label ${i}`, emoji: '⚙️', description: 'a'.repeat(80) });
    }
    const embed = buildStaffHelpEmbed({ guildName: 'Test', memberCount: 1 }, reg);
    for (const f of embed.data.fields ?? []) {
        assert.ok(f.value.length <= 1024, `field "${f.name}" has ${f.value.length}-char value`);
    }
});
