import dotenv from 'dotenv';
import { Client, GatewayIntentBits, ChannelType, PermissionFlagsBits } from 'discord.js';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
dotenv.config({ path: join(ROOT, '.env') });

const TOKEN = process.env.DISCORD_TOKEN || '';
const GUILD_ID = process.env.GUILD_ID || '1558922310252109856';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

async function main() {
  if (!TOKEN) process.exit(1);
  await client.login(TOKEN);
  const guild = client.guilds.cache.get(GUILD_ID) || await client.guilds.fetch(GUILD_ID);
  
  const cats = {};
  // Create categories
  const names = [
    '📌 📌 | البداية',
    '💬 💬 | المجتمع',
    '🎧 🎧 | الصوتيات',
    '🎮 | الألعاب',
    '🛡️ 🛡️ | الإدارة',
    '🎫 🎫 | التذاكر',
  ];
  for (const n of names) {
    let c = guild.channels.cache.find(x => x.type === ChannelType.GuildCategory && x.name === n);
    if (!c) c = await guild.channels.create({ name: n, type: ChannelType.GuildCategory });
    cats[n] = c.id;
  }
  
  // Start
  const start = [
    ['📜 | القوانين', 'text'],
    ['📢 | الإعلانات', 'text'],
    ['✅ | التحقق', 'text'],
    ['👏 | الترحيب', 'text'],
  ];
  for (const [n,t] of start) {
    let c = guild.channels.cache.find(x => x.name === n);
    if (!c) c = await guild.channels.create({ name: n, type: t === 'text' ? ChannelType.GuildText : ChannelType.GuildVoice, parent: cats['📌 📌 | البداية'] });
    console.log(n, c.id);
  }
  
  // Community
  const comm = [
    ['💬 | الدردشة', 'text'],
    ['🖼️ | الميديا', 'text'],
    ['🤖 | أوامر-البوت', 'text'],
    ['🆙 | المستويات', 'text'],
    ['💡 | الاقتراحات', 'text'],
  ];
  for (const [n,t] of comm) {
    let c = guild.channels.cache.find(x => x.name === n);
    if (!c) c = await guild.channels.create({ name: n, type: t === 'text' ? ChannelType.GuildText : ChannelType.GuildVoice, parent: cats['💬 💬 | المجتمع'] });
    console.log(n, c.id);
  }
  
  // Voice
  const voice = [
    ['📻 | قرآن-كريم', 'voice'],
    ['🔊 | لاونج', 'voice'],
    ['🎮 | الألعاب', 'voice'],
    ['💤 | AFK', 'voice'],
  ];
  for (const [n,t] of voice) {
    let c = guild.channels.cache.find(x => x.name === n);
    if (!c) c = await guild.channels.create({ name: n, type: t === 'text' ? ChannelType.GuildText : ChannelType.GuildVoice, parent: cats['🎧 🎧 | الصوتيات'] });
    console.log(n, c.id);
  }
  
  // Admin
  const admin = [
    ['🔑 | دردشة-الإدارة', 'text'],
    ['📋 | اللوجات', 'text'],
  ];
  for (const [n,t] of admin) {
    let c = guild.channels.cache.find(x => x.name === n);
    if (!c) c = await guild.channels.create({ name: n, type: t === 'text' ? ChannelType.GuildText : ChannelType.GuildVoice, parent: cats['🛡️ 🛡️ | الإدارة'] });
    console.log(n, c.id);
  }
  
  await client.destroy();
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
