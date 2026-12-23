import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
    initPhase3Schema,
    saveRoleSnapshot,
    getRoleSnapshot,
    deleteRoleSnapshot,
    isBotWhitelisted,
    addBotWhitelist,
    removeBotWhitelist,
    savePanicOverwrite,
    listPanicOverwrites,
    clearPanicOverwrites,
    getRestoredChannel,
    recordRestoredChannel,
    purgeOldSecurityData,
} from '../lib/security-phase3-db.js';
import { initSecuritySchema, recordSecurityEvent } from '../lib/security-db.js';
import { classifyLink, spamHit, hostFromUrl, isTrustedHost, enforceUnverifiedLockdown, enforceVerifyChannelGuard } from '../cogs/security_phase3.js';

function freshDb() {
    const db = new Database(':memory:');
    initSecuritySchema(db);
    initPhase3Schema(db);
    return db;
}

// ── Schema ──

test('initPhase3Schema creates the phase-3 tables', () => {
    const db = freshDb();
    const tables = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'security%' ORDER BY name"
    ).all().map((r) => r.name);
    for (const t of ['security_roles', 'security_channel_snapshots', 'security_bot_whitelist', 'security_panic', 'security_channel_restore']) {
        assert.ok(tables.includes(t), `missing table ${t}`);
    }
    db.close();
});

// ── Role snapshots (بند 37) ──

test('role snapshot roundtrip + delete', () => {
    const db = freshDb();
    const fakeRole = {
        id: '111', name: 'Admin', permissions: { bitfield: 8n },
        color: 0xff0000, hoist: true, mentionable: false, position: 5,
    };
    assert.equal(getRoleSnapshot(db, 'g1', '111'), null);
    saveRoleSnapshot(db, 'g1', fakeRole);
    const snap = getRoleSnapshot(db, 'g1', '111');
    assert.equal(snap.name, 'Admin');
    assert.equal(snap.permissions, '8');
    assert.equal(snap.position, 5);
    deleteRoleSnapshot(db, 'g1', '111');
    assert.equal(getRoleSnapshot(db, 'g1', '111'), null);
    db.close();
});

// ── Bot whitelist (بند 39) ──

test('bot whitelist add/remove', () => {
    const db = freshDb();
    assert.equal(isBotWhitelisted(db, 'g1', 'bot1'), false);
    addBotWhitelist(db, 'g1', 'bot1', 'owner');
    assert.equal(isBotWhitelisted(db, 'g1', 'bot1'), true);
    removeBotWhitelist(db, 'g1', 'bot1');
    assert.equal(isBotWhitelisted(db, 'g1', 'bot1'), false);
    db.close();
});

// ── Panic overwrites (بند 46) ──

test('panic overwrites save/list/clear', () => {
    const db = freshDb();
    savePanicOverwrite(db, 'g1', 'ch1', true, '1024', '0');
    savePanicOverwrite(db, 'g1', 'ch2', false, null, null);
    const rows = listPanicOverwrites(db, 'g1');
    assert.equal(rows.length, 2);
    const ch1 = rows.find((r) => r.channel_id === 'ch1');
    assert.equal(ch1.had_overwrite, 1);
    assert.equal(ch1.prev_allow, '1024');
    clearPanicOverwrites(db, 'g1');
    assert.equal(listPanicOverwrites(db, 'g1').length, 0);
    db.close();
});

// ── Channel restore map (بند 49) ──

test('restored channel map record/get', () => {
    const db = freshDb();
    assert.equal(getRestoredChannel(db, 'g1', 'old1'), null);
    recordRestoredChannel(db, 'g1', 'old1', 'new1', '📋│اللوجات');
    const row = getRestoredChannel(db, 'g1', 'old1');
    assert.equal(row.new_id, 'new1');
    assert.equal(row.name, '📋│اللوجات');
    db.close();
});

// ── Purge (بند 41) ──

test('purge deletes only rows older than 90 days', () => {
    const db = freshDb();
    recordSecurityEvent(db, { guild_id: 'g1', actor_id: 'a', action_type: 'old', triggered: true, details: 'old' });
    // نضبط created_at للصف القديم يدوياً (أقدم من 90 يوم)
    db.prepare(
        "UPDATE security_events SET created_at = '2026-01-01 00:00:00' WHERE details = 'old'"
    ).run();
    recordSecurityEvent(db, { guild_id: 'g1', actor_id: 'a', action_type: 'fresh', triggered: false, details: 'fresh' });

    const results = purgeOldSecurityData(db, 90);
    assert.ok(results.security_events > 0, 'expected ≥1 old row purged');
    const remaining = db.prepare('SELECT details FROM security_events').all().map((r) => r.details);
    assert.ok(!remaining.includes('old'), 'old row should be gone');
    assert.ok(remaining.includes('fresh'), 'fresh row should remain');
    db.close();
});

// ── Anti-Link filter (بند 33) ──

test('classifyLink allows trusted Discord links', () => {
    assert.equal(classifyLink('https://discord.gg/abc'), null);
    assert.equal(classifyLink('https://discord.com/channels/1/2'), null);
    assert.equal(classifyLink('https://media.discordapp.net/x.png'), null);
});

test('classifyLink allows benign foreign links', () => {
    assert.equal(classifyLink('https://example.com/page'), null);
    assert.equal(classifyLink('https://www.youtube.com/watch?v=abc123'), null);
    assert.equal(classifyLink('hello world no links here'), null);
});

test('classifyLink blocks Discord lookalikes', () => {
    const v = classifyLink('free nitro https://discord-nitro.xyz/free');
    assert.ok(v && v.allowed === false, 'lookalike should be blocked');
    assert.match(v.reason, /ديسكورد|discord/i);
    const v2 = classifyLink('https://dlscord.com/gift');
    assert.ok(v2 && v2.allowed === false, 'dlscord lookalike should be blocked');
});

test('classifyLink blocks scam-word links', () => {
    const v = classifyLink('check this gift https://some-site.net/x');
    assert.ok(v && v.allowed === false, 'scam words next to link blocked');
});

test('classifyLink blocks suspicious TLDs', () => {
    assert.ok(classifyLink('https://download-now.zip/x')?.allowed === false, '.zip blocked');
    assert.ok(classifyLink('https://random-stuff.ru/x')?.allowed === false, '.ru blocked');
    assert.ok(classifyLink('https://winner-claim.top/x')?.allowed === false, '.top blocked');
});

// ── hostFromUrl / isTrustedHost ──

test('hostFromUrl strips protocol and www', () => {
    assert.equal(hostFromUrl('https://www.Example.com/path?q=1'), 'example.com');
    assert.equal(hostFromUrl('http://discord.gg/abc'), 'discord.gg');
});

test('isTrustedHost recognizes Discord + known domains', () => {
    assert.equal(isTrustedHost('discord.com'), true);
    assert.equal(isTrustedHost('sub.discord.com'), true);
    assert.equal(isTrustedHost('discord-nitro.xyz'), false);
    assert.equal(isTrustedHost('youtube.com'), true);
});

// ── Anti-Spam threshold (بند 32) ──

test('spamHit trips only at the 5th message in the window', () => {
    const uid = `spamtest-${Date.now()}-${Math.random()}`;
    assert.equal(spamHit(uid), false);
    assert.equal(spamHit(uid), false);
    assert.equal(spamHit(uid), false);
    assert.equal(spamHit(uid), false);
    assert.equal(spamHit(uid), true, '5th message in window should flag');
});

// ── الحصر التام على ✅│التحقق (بند 44) ──

const VIEW = 1n << 10n;
const SEND = 1n << 11n;
const UNVERIFIED = process.env.UNVERIFIED_ROLE_ID || '1558925400384733264';
const VERIFY_CHANNEL = (process.env.VERIFY_CHANNEL_ID || '1560463454039711875').trim();

function makeChannel(id, { allow = 0n, deny = 0n, unverifiedKey = UNVERIFIED } = {}) {
    const edits = [];
    return {
        id,
        _edits: edits,
        permissionOverwrites: {
            cache: new Map([[unverifiedKey, { allow, deny }]]),
            edit: async (rid, perms) => { edits.push({ rid, perms }); },
        },
    };
}

function makeGuild(channels, { everyoneId = 'everyone', botRoleId = 'botrole' } = {}) {
    return {
        id: 'g1',
        roles: { everyone: { id: everyoneId }, cache: new Map([[UNVERIFIED, { id: UNVERIFIED }]]) },
        members: { me: { roles: { highest: { id: botRoleId } } } },
        channels: { fetch: async () => {}, cache: new Map(channels.map((c) => [c.id, c])) },
    };
}

test('enforceUnverifiedLockdown hides everything except the verify channel', async () => {
    const verify = makeChannel(VERIFY_CHANNEL);
    const other = makeChannel('other1', { allow: VIEW, deny: 0n });
    const guild = makeGuild([verify, other]);

    const changed = await enforceUnverifiedLockdown(guild);

    assert.equal(changed, 2);
    assert.equal(verify._edits.length, 1);
    assert.deepEqual(verify._edits[0].perms, { ViewChannel: true, SendMessages: false });
    assert.equal(other._edits.length, 1);
    assert.deepEqual(other._edits[0].perms, { ViewChannel: false });
});

test('enforceUnverifiedLockdown is idempotent when already locked down', async () => {
    const verify = makeChannel(VERIFY_CHANNEL, { allow: VIEW, deny: SEND });
    const other = makeChannel('other1', { allow: 0n, deny: VIEW });
    const guild = makeGuild([verify, other]);

    const changed = await enforceUnverifiedLockdown(guild);

    assert.equal(changed, 0);
    assert.equal(verify._edits.length, 0);
    assert.equal(other._edits.length, 0);
});

test('enforceVerifyChannelGuard denies @everyone view/send and keeps the bot role able to view', async () => {
    const ch = {
        id: VERIFY_CHANNEL,
        _edits: [],
        permissionOverwrites: {
            cache: new Map([
                ['everyone', { allow: 0n, deny: 0n }],
            ]),
            edit: async (role, perms) => { ch._edits.push({ role: role.id, perms }); },
        },
    };
    const guild = makeGuild([ch]);

    const changed = await enforceVerifyChannelGuard(guild);

    assert.equal(changed, 2);
    const eEdit = ch._edits.find((e) => e.role === 'everyone');
    assert.deepEqual(eEdit.perms, { ViewChannel: false, SendMessages: false });
    const bEdit = ch._edits.find((e) => e.role === 'botrole');
    assert.deepEqual(bEdit.perms, { ViewChannel: true });
});

test('enforceVerifyChannelGuard is idempotent when already guarded', async () => {
    const ch = {
        id: VERIFY_CHANNEL,
        _edits: [],
        permissionOverwrites: {
            cache: new Map([
                ['everyone', { allow: 0n, deny: VIEW | SEND }],
                ['botrole', { allow: VIEW, deny: 0n }],
            ]),
            edit: async () => { throw new Error('should not edit'); },
        },
    };
    const guild = makeGuild([ch]);

    const changed = await enforceVerifyChannelGuard(guild);
    assert.equal(changed, 0);
});