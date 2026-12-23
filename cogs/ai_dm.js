// AI DM handler (owner-only)
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { askAI } from '../lib/ai.js';
import { resolveOwnerIds } from '../lib/owners.js';
import { getAiMemoryDb, converseWithMemory } from '../lib/ai-memory.js';
import { incrementMetric } from '../lib/metrics.js';
import { openDb } from '../lib/db-common.js';
import { DATA_DIR } from '../config.js';

function punisherOwners() {
    const ids = new Set();
    try {
        const p = join(DATA_DIR, 'punisher.db');
        if (existsSync(p)) {
            const db = openDb(p);
            const rows = db.prepare('SELECT user_id FROM bot_owners').all();
            for (const r of rows) ids.add(String(r.user_id));
            db.close();
        }
    } catch { /* ignore */ }
    return ids;
}

function isOwnerUser(userId) {
    const id = String(userId ?? '').trim();
    if (!id) return false;
    if ((process.env.OWNER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean).includes(id)) return true;
    if (punisherOwners().has(id)) return true;
    return false;
}

const AI_LOG_CHANNEL_ID = String(process.env.AI_LOG_CHANNEL_ID || process.env.SECURITY_LOG_CHANNEL_ID || '').trim();

async function logAi(client, text) {
    if (!AI_LOG_CHANNEL_ID) return;
    try {
        const ch = await client.channels.fetch(AI_LOG_CHANNEL_ID).catch(() => null);
        if (ch?.isTextBased?.()) await ch.send(text).catch(() => {});
    } catch { /* ignore */ }
}

function getGuild(client) {
    if (process.env.GUILD_ID) {
        const g = client.guilds.cache.get(String(process.env.GUILD_ID).trim());
        if (g) return g;
    }
    return client.guilds.cache.first() ?? null;
}

async function runCommand(client, message, runText) {
    const tokens = runText.trim().split(/\s+/);
    const cmdName = tokens[0];
    const cmd = client.slashCommands.get(cmdName);
    if (!cmd) {
        await message.reply(`Unknown command: ${cmdName}`).catch(() => {});
        return;
    }
    const opts = {};
    for (const t of tokens.slice(1)) {
        const idx = t.indexOf('=');
        if (idx > 0) opts[t.slice(0, idx)] = t.slice(idx + 1);
    }
    const guild = getGuild(client);
    let member = null;
    if (guild) {
        try { member = await guild.members.fetch(message.author.id); } catch { member = null; }
    }
    const fakeInteraction = {
        user: message.author,
        member,
        guild,
        guildId: guild?.id ?? null,
        channel: message.channel,
        channelId: message.channel.id,
        options: {
            getString: (name) => (opts[name] != null ? String(opts[name]) : null),
            getInteger: (name) => (opts[name] != null ? Number(opts[name]) : null),
            getBoolean: (name) => opts[name] === 'true',
            getMember: () => member,
            getUser: () => message.author,
            getChannel: () => null,
            getRole: () => null,
            getSubcommand: () => null,
        },
        reply: async (payload) => { await message.reply(payload); },
        deferReply: async () => {},
        editReply: async (payload) => { await message.reply(payload); },
        followUp: async (payload) => { await message.reply(payload); },
        replied: false,
        deferred: false,
    };
    try {
        if (typeof cmd.execute === 'function') {
            if (cmd.execute.length >= 2) await cmd.execute(fakeInteraction, client);
            else await cmd.execute(fakeInteraction);
        }
    } catch (err) {
        await message.reply(`Failed: ${err?.message ?? err}`).catch(() => {});
    }
}

export function setup(client) {
    const OWNER_SYSTEM_PROMPT = 'You are TOKYO BOT, servant to the owner. If the owner asks to execute an action, reply with one line: RUN: <command_name> [key=value ...]. Otherwise reply normally and briefly.';

    client.on('messageCreate', async (message) => {
        if (message.author.bot) return;
        if (message.guild) return;

        const userId = message.author.id;
        const guild = getGuild(client);
        const owners = resolveOwnerIds(client, guild);
        if (!isOwnerUser(userId) && !owners.includes(userId)) {
            return;
        }

        const content = (message.content || '').trim();
        if (!content) return;

        await logAi(client, `🤖 AI DM from ${message.author.tag} (${message.author.id}): ${content.slice(0, 500)}`);
        incrementMetric('ai_calls', 'global');
        incrementMetric('ai_calls', message.author.id);

        const guildId = guild?.id ?? 'dm';
        try {
            const answer = await converseWithMemory(getAiMemoryDb(), {
                guildId,
                userId: message.author.id,
                question: content,
                username: message.author.username,
                ask: async (q, u, opts) => askAI(q, u, {
                    systemPrompt: OWNER_SYSTEM_PROMPT,
                    max_tokens: 300,
                    history: opts?.history,
                }),
            });
            const text = (answer || '').trim();
            const runMatch = text.match(/RUN:\s*(.+)/i);
            if (runMatch) {
                await logAi(client, `⚙️ AI RUN by ${message.author.id}: ${runMatch[1]}`);
                await runCommand(client, message, runMatch[1]);
                return;
            }
            await message.reply(text || 'OK').catch(() => {});
        } catch (err) {
            await message.reply(`Error: ${err?.message ?? err}`).catch(() => {});
        }
    });

    console.log('  AI DM handler loaded (owner-only)');
}

export { getAiMemoryDb } from '../lib/ai-memory.js';
export { incrementMetric as trackAiCall } from '../lib/metrics.js';
