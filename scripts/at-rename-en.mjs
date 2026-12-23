// ═══════════════════════════════════════════════════════════════
//  at-rename-en.mjs — rename channels/categories to English
//  (IDs stay the same). Idempotent.
//  Run:  node scripts/at-rename-en.mjs
// ═══════════════════════════════════════════════════════════════
import dotenv from 'dotenv';
import { Client, GatewayIntentBits, ChannelType } from 'discord.js';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, '..', '.env') });
const GUILD_ID = process.env.GUILD_ID || '1558922310252109856';

// id -> new English name
const MAP = {
    // categories
    '1558924303268053042': '📌│START',
    '1558924351221407936': '💬│COMMUNITY',
    '1558924388844445746': '🎧│VOICE',
    '1558924436927680665': '🛡️│STAFF',
    '1558924466954969098': '🎫│TICKETS',
    // channels
    '1558935574050639872': '✅│verify',
    '1558935653478039592': '👋│welcome',
    '1558935240599277588': '📜│rules',
    '1558935471487328468': '📢│announcements',
    '1558935780557066240': '💬│general',
    '1558936205146587216': '💡│suggestions',
    '1558936271827509350': '📻│quran',
    '1558936456834064484': '🎮│gaming',
    '1559325478970458112': '🎮│choose-game',
    '1559336666907545710': '➕Generator',
    '1558936557417660538': '🔑│staff-chat',
    '1558936639731015763': '📋│logs',
    '1559326162436624444': '🎫│ticket-logs',
    '1559297252634402846': '🎫│open-ticket',
};
// categories matched by (old) name -> new name
const BY_NAME = {
    'شاتات الألعاب 🎮': '🎮│GAME-CHATS',
};

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once('ready', async () => {
    try {
        const guild = await client.guilds.fetch(GUILD_ID);
        await guild.channels.fetch();
        let renamed = 0, same = 0, missing = 0;

        for (const [id, name] of Object.entries(MAP)) {
            const ch = guild.channels.cache.get(id);
            if (!ch) { console.log(`  ⚠️  missing id ${id}`); missing++; continue; }
            if (ch.name === name) { same++; continue; }
            try {
                await ch.setName(name);
                console.log(`  ✏️  ${JSON.stringify(ch.name)}`.padEnd(46) + `-> ${JSON.stringify(name)}`);
                renamed++;
            } catch (e) {
                console.log(`  ❌ ${id} rename failed: ${e.message}`);
            }
        }

        // by-name (categories)
        for (const [old, name] of Object.entries(BY_NAME)) {
            const ch = guild.channels.cache.find((c) => c.name === old);
            if (!ch) { console.log(`  ⚠️  missing name ${JSON.stringify(old)}`); missing++; continue; }
            if (ch.name === name) { same++; continue; }
            try {
                await ch.setName(name);
                console.log(`  ✏️  ${JSON.stringify(old)}`.padEnd(46) + `-> ${JSON.stringify(name)}`);
                renamed++;
            } catch (e) {
                console.log(`  ❌ ${ch.id} rename failed: ${e.message}`);
            }
        }

        console.log(`\n✅ done — renamed=${renamed} same=${same} missing=${missing}`);
    } catch (err) {
        console.error('ERR', err.stack || err.message);
    } finally {
        await client.destroy();
        process.exit(0);
    }
});

await client.login(process.env.DISCORD_TOKEN);
