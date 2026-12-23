import test from 'node:test';
import assert from 'node:assert/strict';
import { PermissionFlagsBits } from 'discord.js';
import {
    gameSlug,
    gameChatName,
    gameEmoji,
    roomOverwrite,
    buildGatherEmbed,
    buildGatherRow,
    buildOpenBanner,
    chatOverwrites,
    GATHER_PREFIX,
    JOIN_PREFIX,
    OPEN_BANNER_TITLE,
} from '../cogs/game_community.js';

// ── gameSlug (بنود 51–70: توحيد أسماء الألعاب) ──

test('gameSlug يوحّد أسماء الألعاب التسعة', () => {
    assert.equal(gameSlug('Valorant'), 'valorant');
    assert.equal(gameSlug('Minecraft'), 'minecraft');
    assert.equal(gameSlug('Fortnite'), 'fortnite');
    assert.equal(gameSlug('GTA V'), 'gta-v');
    assert.equal(gameSlug('PUBG'), 'pubg');
    assert.equal(gameSlug('Call of Duty'), 'cod');
    assert.equal(gameSlug('Rocket League'), 'rocket-league');
    assert.equal(gameSlug('Counter-Strike 2'), 'cs2');
    assert.equal(gameSlug('Rainbow Six Siege'), 'r6');
});

test('gameSlug معالجة حالة الأحرف والأسماء غير المعروفة', () => {
    assert.equal(gameSlug('  gta  v '), 'gta-v');
    assert.equal(gameSlug('RED DEAD'), 'red-dead'); // غير معروفة → slug عام
    assert.equal(gameSlug(''), '');
});

// ── gameChatName (تنظيم الشاتات المرتبطة برتب الألعاب) ──

test('gameChatName يبني اسم شات اللعبة', () => {
    assert.equal(gameChatName({ name: 'Valorant' }), '🎮│valorant-chat');
    assert.equal(gameChatName({ name: 'Counter-Strike 2' }), '🎮│cs2-chat');
    assert.equal(gameChatName({ name: 'GTA V' }), '🎮│gta-v-chat');
});

// ── roomOverwrite (إخفاء الرومات الفاضية — الوصول لرتبة اللعبة بس) ──

test('roomOverwrite: مرئي = View+Connect، مخفي = Connect بس مع deny للرؤية', () => {
    assert.deepEqual(roomOverwrite(true), { allow: 1049600, deny: 0 });
    assert.deepEqual(roomOverwrite(false), { allow: 1048576, deny: 1024 });
});

// ── buildGatherEmbed (إشعارات تجمع اللاعبين) ──

test('buildGatherEmbed يعرض اسم اللعبة والعدد والوضع النشط', () => {
    const e = buildGatherEmbed({ name: 'Valorant' }, '𝐓𝐨𝐤𝐲𝐨 Player', 3);
    assert.ok(e.data.title.includes('Valorant'));
    assert.ok(e.data.title.includes('تجمع'));
    assert.ok(e.data.description.includes('𝐓𝐨𝐤𝐲𝐨 Player'));
    assert.ok(e.data.description.includes('3'));
});

test('buildGatherEmbed وضع الانتهاء يغيّر العنوان واللون', () => {
    const ended = buildGatherEmbed({ name: 'Valorant' }, '', 0, true);
    assert.ok(ended.data.title.includes('انتهى'));
    assert.ok(ended.data.description.includes('فاضي'));
    assert.equal(ended.data.color, 0xed4245);
});

// ── أزرار التجمع ──

test('buildGatherRow يضيف زر انضمام بالـ custom id الصحيح', () => {
    const row = buildGatherRow({ name: 'GTA V' });
    const btn = row.components[0];
    assert.equal(btn.data.custom_id, `${JOIN_PREFIX}gta-v`);
    assert.equal(btn.data.style, 3); // ButtonStyle.Success
});

test('buildOpenBanner يضيف زر افتح تجمع ويوضح إخفاء الرومات الفاضية', () => {
    const { embeds, components } = buildOpenBanner({ name: 'Minecraft' });
    assert.ok(embeds[0].data.title.includes(OPEN_BANNER_TITLE));
    assert.ok(embeds[0].data.title.includes('Minecraft'));
    assert.ok(embeds[0].data.description.includes('فاضي 5 دقايق'));
    const btn = components[0].components[0];
    assert.equal(btn.data.custom_id, `${GATHER_PREFIX}minecraft`);
    assert.equal(btn.data.style, 1); // ButtonStyle.Primary
});

// ── chatOverwrites (شاتات مقفولة على رتب اللعبة) ──

test('chatOverwrites: @everyone مخفي + الرتبة تشوف وتكتب + Unverified مخفي + ستاف', () => {
    const ov = chatOverwrites('guild1', 'role1');
    const everyone = ov.find((o) => o.id === 'guild1');
    assert.ok(everyone.deny.includes(PermissionFlagsBits.ViewChannel));

    const role = ov.find((o) => o.id === 'role1');
    for (const p of [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles]) {
        assert.ok(role.allow.includes(p), `role allow missing perm ${p}`);
    }

    const staff = ov.filter((o) => !['guild1', 'role1'].includes(o.id) && o.allow);
    assert.ok(staff.length >= 2, 'يجب وجود ستاف مودريشن');
    for (const s of staff) {
        assert.ok(s.allow.includes(PermissionFlagsBits.ViewChannel), 'الستاف لازم يشوف الشات');
    }
});

// ── الإيموجي ──

test('gameEmoji يعطي إيموجي لكل لعبة', () => {
    assert.equal(gameEmoji({ name: 'Valorant' }), '🎯');
    assert.equal(gameEmoji({ name: 'Rainbow Six Siege' }), '🎭');
    assert.equal(gameEmoji({ name: 'Xyz' }), '🎮'); // default
});