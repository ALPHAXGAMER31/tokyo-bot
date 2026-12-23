import test from 'node:test';
import assert from 'node:assert/strict';
import {
    formatBytes,
    formatDuration,
    formatPercent,
    cpuUsageSummary,
    memorySummary,
    summarizeBot,
    summarizeGuild,
    buildBotStatsEmbed,
    buildGuildStatsEmbed,
    buildPingStatsEmbed,
    buildHubStatsEmbed,
    pingQuality,
} from '../lib/stats.js';

// ── formatBytes ──

test('formatBytes formats MB and GB with one decimal', () => {
    assert.equal(formatBytes(0), '0.0 B');
    assert.equal(formatBytes(1024), '1.0 KB');
    assert.equal(formatBytes(1024 * 1024), '1.0 MB');
    assert.equal(formatBytes(1024 * 1024 * 1024), '1.0 GB');
});

test('formatBytes rounds to 1 decimal', () => {
    // 1.5 MB exactly
    assert.equal(formatBytes(1.5 * 1024 * 1024), '1.5 MB');
});

// ── formatDuration ──

test('formatDuration handles seconds', () => {
    assert.equal(formatDuration(0), '0 ثانية');
    assert.equal(formatDuration(45), '45 ثانية');
});

test('formatDuration handles minutes', () => {
    assert.match(formatDuration(60), /1/);
    assert.match(formatDuration(120), /2/);
});

test('formatDuration handles hours', () => {
    const s = formatDuration(3600);
    assert.match(s, /1/);
    assert.match(s, /ساعة/);
});

test('formatDuration handles days', () => {
    const s = formatDuration(86400);
    assert.match(s, /1/);
    assert.match(s, /يوم/);
});

// ── formatPercent ──

test('formatPercent clamps 0..100 and rounds', () => {
    assert.equal(formatPercent(0), '0.0%');
    assert.equal(formatPercent(50), '50.0%');
    assert.equal(formatPercent(100), '100.0%');
});

test('formatPercent clamps out-of-range', () => {
    assert.equal(formatPercent(-10), '0.0%');
    assert.equal(formatPercent(150), '100.0%');
});

// ── cpuUsageSummary ──
//
// CPU summary computes the diff between two snapshots. First call
// always returns zeros because there's no previous reading yet.

test('cpuUsageSummary on first call returns zero percent', () => {
    const s = cpuUsageSummary();
    assert.equal(s.percent, 0);
});

test('cpuUsageSummary on second call returns 0..100 number', () => {
    cpuUsageSummary(); // first call primes
    const s = cpuUsageSummary();
    assert.equal(typeof s.percent, 'number');
    assert.ok(s.percent >= 0 && s.percent <= 100);
});

// ── memorySummary ──

test('memorySummary returns heap/rss in MB', () => {
    const fakeProc = {
        memoryUsage: () => ({
            heapUsed: 50 * 1024 * 1024,
            heapTotal: 80 * 1024 * 1024,
            rss: 120 * 1024 * 1024,
            external: 5 * 1024 * 1024,
        }),
        uptime: () => 3600,
    };
    const s = memorySummary(fakeProc);
    assert.equal(s.heapUsedMb, 50);
    assert.equal(s.heapTotalMb, 80);
    assert.equal(s.rssMb, 120);
    assert.ok(s.percentOfTotal > 0 && s.percentOfTotal <= 100);
});

// ── summarizeBot ──

test('summarizeBot builds full bot snapshot', () => {
    const fakeClient = {
        guilds: { cache: { size: 7 } },
        users:  { cache: { size: 12345 } },
        ws:    { ping: 42 },
        commands: { size: 10 },
        slashCommands: { size: 8 },
    };
    const fakeProc = {
        memoryUsage: () => ({
            heapUsed: 50 * 1024 * 1024,
            heapTotal: 80 * 1024 * 1024,
            rss: 120 * 1024 * 1024,
        }),
        uptime: () => 7200,
    };
    const fakePackage = { version: '14.27.0' };
    const s = summarizeBot({
        client: fakeClient,
        process: fakeProc,
        nodeVersion: process.version,
        discordVersion: fakePackage.version,
    });
    assert.equal(s.guilds, 7);
    assert.equal(s.users, 12345);
    assert.equal(s.ping, 42);
    assert.equal(s.uptimeSec, 7200);
    assert.equal(s.heapUsedMb, 50);
    assert.equal(s.rssMb, 120);
    assert.match(s.nodeVersion, /^v/);
    assert.equal(s.discordVersion, '14.27.0');
});

// ── summarizeGuild ──

test('summarizeGuild counts channels by type', () => {
    const channels = {
        cache: new Map([
            ['c1', { type: 0 }],   // text
            ['c2', { type: 0 }],
            ['c3', { type: 2 }],   // voice
            ['c4', { type: 4 }],   // category
            ['c5', { type: 13 }],  // stage
            ['c6', { type: 15 }],  // forum
        ]),
    };
    const roles = { cache: { size: 12 } };
    const emojis = { cache: { size: 30 } };
    const summary = summarizeGuild({
        channels, roles, emojis,
        memberCount: 100,
        humanCount: 95,
        botCount: 5,
        boostLevel: 2,
        boostCount: 7,
        createdAt: new Date('2024-01-01'),
        ownerId: 'owner1',
    });
    assert.equal(summary.textChannels, 2);
    assert.equal(summary.voiceChannels, 1);
    assert.equal(summary.categories, 1);
    assert.equal(summary.stageChannels, 1);
    assert.equal(summary.forumChannels, 1);
    assert.equal(summary.roles, 12);
    assert.equal(summary.emojis, 30);
    assert.equal(summary.members, 100);
    assert.equal(summary.humans, 95);
    assert.equal(summary.bots, 5);
    assert.equal(summary.boostLevel, 2);
    assert.equal(summary.boostCount, 7);
    assert.equal(summary.ownerId, 'owner1');
});

// ── buildBotStatsEmbed ──

test('buildBotStatsEmbed includes title, fields, color', () => {
    const embed = buildBotStatsEmbed({
        guilds: 5, users: 1234, ping: 50,
        uptimeSec: 3600,
        heapUsedMb: 60, rssMb: 130,
        nodeVersion: 'v20.0.0',
        discordVersion: '14.0.0',
        commandCount: 20,
        slashCommandCount: 15,
    });
    assert.match(embed.data.title, /إحصائيات البوت|Stats/);
    assert.ok(embed.data.fields.length >= 5);
    assert.ok(embed.data.color);
});

test('buildBotStatsEmbed includes uptime field', () => {
    const embed = buildBotStatsEmbed({
        guilds: 1, users: 1, ping: 1, uptimeSec: 7200,
        heapUsedMb: 1, rssMb: 1, nodeVersion: 'v',
        discordVersion: '14', commandCount: 1, slashCommandCount: 1,
    });
    const uptime = embed.data.fields.find(f => /زمن|Uptime/i.test(f.name));
    assert.ok(uptime);
});

// ── buildGuildStatsEmbed ──

test('buildGuildStatsEmbed shows guild summary', () => {
    const embed = buildGuildStatsEmbed({
        guildName: '𝐓𝐨𝐤𝐲𝐨', guildId: 'g1',
        members: 100, humans: 95, bots: 5,
        textChannels: 20, voiceChannels: 13, categories: 5,
        stageChannels: 1, forumChannels: 1,
        roles: 12, emojis: 30,
        boostLevel: 2, boostCount: 7,
        createdAt: new Date('2024-01-01'),
        ownerId: 'owner1',
    });
    assert.match(embed.data.title, /𝐓𝐨𝐤𝐲𝐨/);
    assert.ok(embed.data.fields.length >= 5);
});

test('buildGuildStatsEmbed formats boost info', () => {
    const embed = buildGuildStatsEmbed({
        guildName: 'X', guildId: 'g1',
        members: 1, humans: 1, bots: 0,
        textChannels: 0, voiceChannels: 0, categories: 0,
        stageChannels: 0, forumChannels: 0,
        roles: 0, emojis: 0,
        boostLevel: 3, boostCount: 14,
        createdAt: new Date('2024-01-01'),
        ownerId: 'o1',
    });
    const boost = embed.data.fields.find(f => /boost/i.test(f.name));
    assert.match(boost.value, /3/);
    assert.match(boost.value, /14/);
});

// ── buildPingStatsEmbed ──

test('buildPingStatsEmbed shows latency in ms', () => {
    const embed = buildPingStatsEmbed({ ping: 42 });
    assert.match(embed.data.title, /Ping|ping/i);
    assert.ok(embed.data.fields.length >= 1);
    assert.match(embed.data.description ?? '', /42/);
});

test('buildPingStatsEmbed colors based on latency', () => {
    const good = buildPingStatsEmbed({ ping: 50 });
    const ok = buildPingStatsEmbed({ ping: 150 });
    const bad = buildPingStatsEmbed({ ping: 400 });
    assert.notEqual(good.data.color, ok.data.color);
    assert.notEqual(ok.data.color, bad.data.color);
});

// ── pingQuality ──

test('pingQuality thresholds: ممتاز/مقبول/بطيء/بطيء جداً', () => {
    assert.equal(pingQuality(50).label, 'ممتاز');
    assert.equal(pingQuality(150).label, 'مقبول');
    assert.equal(pingQuality(250).label, 'بطيء');
    assert.equal(pingQuality(500).label, 'بطيء جداً');
    assert.equal(pingQuality(undefined).label, 'ممتاز'); // NaN → 0
});

// ── buildHubStatsEmbed (زر الإحصائيات في /tokyo — رد واحد) ──

const HUB_BOT_SUMMARYFIXTURE = {
    guilds: 7, users: 1234, ping: 42,
    uptimeSec: 7200,
    heapUsedMb: 50, heapTotalMb: 80, rssMb: 120, externalMb: 5,
    heapPercent: 62.5, cpuPercent: 10, cpuCores: 8,
    commandCount: 0, slashCommandCount: 2,
    nodeVersion: 'v20.0.0', discordVersion: '14.0.0',
};

const HUB_GUILD_FIXTURE = {
    guildName: '𝐓𝐨𝐤𝐲𝐨', guildId: 'g1',
    members: 100, humans: 95, bots: 5,
    textChannels: 20, voiceChannels: 13, categories: 5,
    stageChannels: 1, forumChannels: 1,
    roles: 12, emojis: 30,
    boostLevel: 2, boostCount: 7,
    createdAt: new Date('2024-01-01'),
    ownerId: 'o1',
};

test('buildHubStatsEmbed merges server + bot + ping into ONE embed', () => {
    const embed = buildHubStatsEmbed({
        guild: HUB_GUILD_FIXTURE,
        bot: HUB_BOT_SUMMARYFIXTURE,
        ping: 42,
    });

    // إمبد واحد بكل البيانات — مش 3 إمبدات
    assert.match(embed.data.title, /إحصائيات/);
    assert.match(embed.data.title, /𝐓𝐨𝐤𝐲𝐨/);
    const values = embed.data.fields.map(f => f.value).join(' · ');
    const names  = embed.data.fields.map(f => f.name).join(' · ');

    // server fields
    assert.ok(names.includes('الأعضاء'));
    assert.match(values, /100 \(95 بشري · 5 بوت\)/);
    assert.match(values, /Level 2 \(7 boosts\)/);
    // bot fields
    assert.match(values, /50 \/ 80 MB/);
    assert.match(values, /2 ساعة/);            // uptime 7200
    // ping
    assert.match(values, /42 ms/);
    // brand
    assert.equal(embed.data.color, 0x8b5cf6);
    assert.match(embed.data.footer?.text ?? '', /𝐓𝐨𝐤𝐲𝐨|𝐓𝐨𝐤𝐲𝐨|AT/i);
});

test('buildHubStatsEmbed handles empty/missing data gracefully', () => {
    const embed = buildHubStatsEmbed({});
    const values = embed.data.fields.map(f => f.value).join(' · ');
    assert.match(values, /0/);            // كل القيم تتفاضل إلى 0/—
    assert.match(values, /—/);            // المالك/التاريخ غير موجودين
    assert.ok(embed.data.fields.length >= 10);
});
