import test from 'node:test';
import assert from 'node:assert/strict';
import {
    xpForMessage,
    xpForVoiceMinute,
    levelFromXp,
    xpForLevel,
    progressInLevel,
    ARABIC_NUMBERS,
    formatOrdinal,
    applyXpGain,
    shouldCountMessage,
} from '../lib/leveling.js';

test('xpForMessage returns 0 for empty/short messages', () => {
    assert.equal(xpForMessage('', false), 0);
    assert.equal(xpForMessage('hi', false), 0);
    assert.equal(xpForMessage('   ', false), 0);
});

test('xpForMessage returns scaled xp for medium messages', () => {
    const text = 'hello world this is a normal message';
    const xp = xpForMessage(text, false);
    assert.ok(xp >= 15 && xp <= 25, `expected 15..25, got ${xp}`);
});

test('xpForMessage gives bonus for long messages (cap)', () => {
    const text = 'a'.repeat(200);
    const xp = xpForMessage(text, false);
    assert.ok(xp <= 35, `xp should be capped, got ${xp}`);
    assert.ok(xp >= 25, `long message should give meaningful xp, got ${xp}`);
});

test('xpForMessage gives attachment bonus', () => {
    const text = 'check this out everyone';
    const baseXp = xpForMessage(text, false);
    const withAttach = xpForMessage(text, true);
    assert.ok(withAttach > baseXp, `attachment should add bonus (${baseXp} → ${withAttach})`);
});

test('xpForVoiceMinute returns fixed voice xp', () => {
    assert.equal(xpForVoiceMinute(), 5);
    assert.equal(xpForVoiceMinute(true), 8); // streaming bonus
});

test('levelFromXp starts at level 0 for zero xp', () => {
    assert.equal(levelFromXp(0), 0);
    assert.equal(levelFromXp(1), 0);
});

test('levelFromXp advances monotonically', () => {
    let prev = -1;
    for (let xp = 0; xp <= 50000; xp += 100) {
        const lvl = levelFromXp(xp);
        assert.ok(lvl >= prev, `xp=${xp} → level ${lvl} < prev ${prev}`);
        prev = lvl;
    }
});

test('levelFromXp reaches level 5 at known threshold', () => {
    // Per spec: 100 xp per level up to level 5, then quadratic
    assert.equal(levelFromXp(0), 0);
    assert.equal(levelFromXp(99), 0);
    assert.equal(levelFromXp(100), 1);
    assert.equal(levelFromXp(500), 5);
    assert.ok(levelFromXp(1000) >= 7, 'level should keep growing');
});

test('xpForLevel is monotonically non-decreasing', () => {
    let prev = -1;
    for (let lvl = 0; lvl <= 50; lvl++) {
        const xp = xpForLevel(lvl);
        assert.ok(xp >= prev, `level ${lvl} xp ${xp} < prev ${prev}`);
        prev = xp;
    }
});

test('xpForLevel(0) returns 0', () => {
    assert.equal(xpForLevel(0), 0);
});

test('progressInLevel returns 0..1 fraction', () => {
    const p = progressInLevel(150);
    assert.ok(p >= 0 && p <= 1, `progress should be in 0..1, got ${p}`);
    const p0 = progressInLevel(xpForLevel(3));
    assert.equal(p0, 0, 'progress at level start should be 0');
});

test('progressInLevel handles negative/zero safely', () => {
    assert.equal(progressInLevel(-5), 0);
    assert.equal(progressInLevel(0), 0);
});

test('ARABIC_NUMBERS converts digits 0..9 to Arabic-Indic', () => {
    for (let i = 0; i <= 9; i++) {
        assert.equal(ARABIC_NUMBERS[i], ['٠','١','٢','٣','٤','٥','٦','٧','٨','٩'][i]);
    }
});

test('formatOrdinal converts digits to Arabic-Indic numerals', () => {
    assert.equal(formatOrdinal(1), '١');
    assert.equal(formatOrdinal(46), '٤٦');
    assert.equal(formatOrdinal(123), '١٢٣');
});

test('formatOrdinal leaves already-formatted Arabic strings intact', () => {
    assert.equal(formatOrdinal('١٢'), '١٢');
    assert.equal(formatOrdinal(''), '');
});

test('applyXpGain adds xp and clamps to non-negative', () => {
    assert.equal(applyXpGain(100, 50), 150);
    assert.equal(applyXpGain(100, 0), 100);
    assert.equal(applyXpGain(100, -500), 0);
});

test('shouldCountMessage filters bots and system messages', () => {
    assert.equal(shouldCountMessage({ author: { bot: true }, guild: {} }), false);
    assert.equal(shouldCountMessage({ author: { bot: false }, system: true, guild: {} }), false);
    // Note: DMs (no guild) are now allowed by shouldCountMessage itself.
    // The messageCreate handler in cogs/leveling.js guards with `message.guild?.id`
    // before granting XP, so DMs are filtered at the handler level.
    assert.equal(shouldCountMessage({ author: { bot: false }, guild: null }), true);
    assert.equal(shouldCountMessage({ author: { bot: false }, guild: { id: 'g1' } }), true);
});

test('shouldCountMessage filters commands (messages starting with /)', () => {
    assert.equal(shouldCountMessage({ author: { bot: false }, content: '/rank', guild: { id: 'g1' } }), false);
    assert.equal(shouldCountMessage({ author: { bot: false }, content: 'hi /everyone', guild: { id: 'g1' } }), true);
});
