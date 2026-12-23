import test from 'node:test';
import assert from 'node:assert/strict';
import {
    interpolateTemplate,
    arabicOrdinal,
    ARABIC_DIGITS,
    preprocessLegacyTags,
} from '../lib/welcome.js';

// ── ARABIC_DIGITS constant ──

test('ARABIC_DIGITS has 10 elements', () => {
    assert.equal(ARABIC_DIGITS.length, 10);
});

test('ARABIC_DIGITS contains all Arabic-Indic digits', () => {
    assert.equal(ARABIC_DIGITS[0], '٠');
    assert.equal(ARABIC_DIGITS[1], '١');
    assert.equal(ARABIC_DIGITS[9], '٩');
});

// ── arabicOrdinal ──

test('arabicOrdinal converts small integers to Arabic-Indic digits', () => {
    assert.equal(arabicOrdinal(0), '٠');
    assert.equal(arabicOrdinal(1), '١');
    assert.equal(arabicOrdinal(46), '٤٦');
    assert.equal(arabicOrdinal(100), '١٠٠');
    assert.equal(arabicOrdinal(105), '١٠٥');
});

test('arabicOrdinal handles thousand separator', () => {
    assert.equal(arabicOrdinal(1000), '١٠٠٠');
    assert.equal(arabicOrdinal(12345), '١٢٣٤٥');
});

test('arabicOrdinal returns empty string for null/undefined', () => {
    assert.equal(arabicOrdinal(null), '');
    assert.equal(arabicOrdinal(undefined), '');
});

test('arabicOrdinal handles string input of digits', () => {
    assert.equal(arabicOrdinal('42'), '٤٢');
});

test('arabicOrdinal returns empty for non-numeric strings', () => {
    assert.equal(arabicOrdinal('abc'), '');
});

// ── interpolateTemplate ──

test('interpolateTemplate replaces {user} with mention', () => {
    const ctx = { userMention: '<@123>', username: 'foo', server: 'Test', memberCount: 5 };
    assert.equal(interpolateTemplate('Welcome {user}!', ctx), 'Welcome <@123>!');
});

test('interpolateTemplate replaces {username}', () => {
    const ctx = { userMention: '<@123>', username: 'foo', server: 'Test', memberCount: 5 };
    assert.equal(interpolateTemplate('Hi {username}!', ctx), 'Hi foo!');
});

test('interpolateTemplate replaces {server}', () => {
    const ctx = { userMention: '<@123>', username: 'foo', server: 'MyServer', memberCount: 5 };
    assert.equal(interpolateTemplate('Welcome to {server}', ctx), 'Welcome to MyServer');
});

test('interpolateTemplate replaces {memberCount}', () => {
    const ctx = { userMention: '<@123>', username: 'foo', server: 'Test', memberCount: 105 };
    assert.equal(interpolateTemplate('You are member #{memberCount}', ctx), 'You are member #105');
});

test('interpolateTemplate replaces {memberCountOrdinal} with Arabic digits', () => {
    const ctx = { userMention: '<@123>', username: 'foo', server: 'Test', memberCount: 46 };
    assert.equal(interpolateTemplate('العضو رقم {memberCountOrdinal}', ctx), 'العضو رقم ٤٦');
});

test('interpolateTemplate replaces multiple variables in one string', () => {
    const ctx = { userMention: '<@123>', username: 'foo', server: 'Test', memberCount: 5 };
    const tpl = '{user} ({username}) joined {server} — member #{memberCount}';
    const expected = '<@123> (foo) joined Test — member #5';
    assert.equal(interpolateTemplate(tpl, ctx), expected);
});

test('interpolateTemplate leaves unknown variables untouched', () => {
    const ctx = { userMention: '<@123>', username: 'foo', server: 'Test', memberCount: 5 };
    assert.equal(interpolateTemplate('Hello {user}, your {unknown} is here', ctx),
        'Hello <@123>, your {unknown} is here');
});

test('interpolateTemplate handles empty template', () => {
    const ctx = { userMention: '<@123>', username: 'foo', server: 'Test', memberCount: 5 };
    assert.equal(interpolateTemplate('', ctx), '');
});

test('interpolateTemplate handles empty context', () => {
    assert.equal(interpolateTemplate('Hello {user}', {}), 'Hello {user}');
});

test('interpolateTemplate handles null template', () => {
    const ctx = { userMention: '<@123>' };
    assert.equal(interpolateTemplate(null, ctx), '');
});

test('interpolateTemplate supports multiple occurrences of the same variable', () => {
    const ctx = { userMention: '<@123>', username: 'foo', server: 'Test', memberCount: 5 };
    assert.equal(interpolateTemplate('{user} {user} {user}', ctx), '<@123> <@123> <@123>');
});

test('interpolateTemplate escapes regex special chars in variable values', () => {
    const ctx = { userMention: '<@123>', username: 'foo.bar+test', server: 'Test', memberCount: 5 };
    assert.equal(interpolateTemplate('Hi {username}', ctx), 'Hi foo.bar+test');
});

test('interpolateTemplate handles missing memberCount gracefully', () => {
    const ctx = { userMention: '<@123>', username: 'foo', server: 'Test' };
    assert.equal(interpolateTemplate('You are #{memberCount}', ctx), 'You are #{memberCount}');
});

// ── Backward compat with legacy ?tag system ──

test('interpolateTemplate supports {tag} for username#discriminator', () => {
    const ctx = { userMention: '<@123>', username: 'foo', server: 'Test', memberCount: 5, tag: 'foo#1234' };
    assert.equal(interpolateTemplate('User: {tag}', ctx), 'User: foo#1234');
});

test('interpolateTemplate supports {useravatar} and {serveravatar}', () => {
    const ctx = {
        userMention: '<@123>', username: 'foo', server: 'Test', memberCount: 5,
        useravatar: 'https://cdn/avatar.png',
        serveravatar: 'https://cdn/server.png',
    };
    assert.equal(interpolateTemplate('avatar: {useravatar}', ctx),
        'avatar: https://cdn/avatar.png');
    assert.equal(interpolateTemplate('server: {serveravatar}', ctx),
        'server: https://cdn/server.png');
});

test('interpolateTemplate preserves unknown legacy ?tag syntax untouched', () => {
    // Legacy ?tag syntax is handled by preprocessLegacyTags, not the template itself
    const ctx = { userMention: '<@123>', username: 'foo', server: 'Test', memberCount: 5 };
    assert.equal(interpolateTemplate('Hi ?user', ctx), 'Hi ?user');
});

// ── preprocessLegacyTags ──

test('preprocessLegacyTags converts ?user to {user}', () => {
    const out = preprocessLegacyTags('Hello ?user, welcome!');
    assert.equal(out, 'Hello {user}, welcome!');
});

test('preprocessLegacyTags converts ?mention to {user}', () => {
    const out = preprocessLegacyTags('Hi ?mention there');
    assert.equal(out, 'Hi {user} there');
});

test('preprocessLegacyTags converts ?tag, ?server, ?rank', () => {
    assert.equal(preprocessLegacyTags('?tag'), '{tag}');
    assert.equal(preprocessLegacyTags('Welcome to ?server'), 'Welcome to {server}');
    assert.equal(preprocessLegacyTags('Member #?rank'), 'Member #{memberCount}');
});

test('preprocessLegacyTags converts ?useravatar and ?serveravatar', () => {
    assert.equal(preprocessLegacyTags('?useravatar'), '{useravatar}');
    assert.equal(preprocessLegacyTags('?serveravatar'), '{serveravatar}');
});

test('preprocessLegacyTags handles multiple tags in one string', () => {
    const out = preprocessLegacyTags('?user joined ?server — member #?rank');
    assert.equal(out, '{user} joined {server} — member #{memberCount}');
});

test('preprocessLegacyTags preserves {user} syntax', () => {
    assert.equal(preprocessLegacyTags('Hi {user}'), 'Hi {user}');
});

test('preprocessLegacyTags handles null/empty safely', () => {
    assert.equal(preprocessLegacyTags(null), '');
    assert.equal(preprocessLegacyTags(''), '');
});

test('preprocessLegacyTags ignores unknown tags', () => {
    assert.equal(preprocessLegacyTags('Hello ?unknown'), 'Hello ?unknown');
});

test('preprocessLegacyTags is order-independent for multiple tags', () => {
    const out = preprocessLegacyTags('?useravatar ?useravatar');
    assert.equal(out, '{useravatar} {useravatar}');
});

// ── Welcome validation helpers (if any) ──

test('interpolateTemplate does not treat { } without a name as a variable', () => {
    const ctx = { userMention: '<@123>', username: 'foo', server: 'Test', memberCount: 5 };
    assert.equal(interpolateTemplate('Empty {} braces', ctx), 'Empty {} braces');
});
