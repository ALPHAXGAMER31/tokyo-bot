// ⚙️ إنشاء قناة "انشئ رومك" للرومات الخاصة — script لمرة واحدة
import 'dotenv/config';
import { Client, GatewayIntentBits } from 'discord.js';

const GUILD_ID = process.env.GUILD_ID;
const CATEGORY_ID = '1558924388844445746'; // 🎧│الصوتيات

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once('ready', async () => {
    try {
        const guild = client.guilds.cache.get(GUILD_ID);
        if (!guild) throw new Error('guild not found');
        const existing = guild.channels.cache.find(c => c.isVoiceBased?.() && (c.name.includes('انشئ') || c.name.toLowerCase().includes('create') || c.name.toLowerCase().includes('generator')));
        if (existing) {
            console.log(`EXISTS ${existing.id}`);
        } else {
            const ch = await guild.channels.create({
                name: '🎙️│انشئ-رومك',
                type: 2,
                parent: CATEGORY_ID,
                position: 99,
                reason: 'Private voice trigger channel',
            });
            console.log(`CREATED ${ch.id}`);
        }
    } catch (err) {
        console.error('SETUP ERROR:', err.message);
    } finally {
        client.destroy();
    }
});

client.login(process.env.DISCORD_TOKEN);