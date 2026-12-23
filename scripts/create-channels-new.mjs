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
  if (!TOKEN) {
    console.error('❌ No token');
    process.exit(1);
  }
  await client.login(TOKEN);
  const guild = client.guilds.cache.get(GUILD_ID) || await client.guilds.fetch(GUILD_ID);
  console.log(`Connected to ${guild.name} (${guild.id})`);

  const created = {};

  // إنشاء الكاتيجوريات الأساسية
  let infoCat = guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name.includes('معلومات'));
  if (!infoCat) {
    infoCat = await guild.channels.create({
      name: '📌│معلومات السيرفر',
      type: ChannelType.GuildCategory,
    });
  }
  created.infoCat = infoCat.id;

  let systemCat = guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name.includes('نظام'));
  if (!systemCat) {
    systemCat = await guild.channels.create({
      name: '🤖│نظام البوت',
      type: ChannelType.GuildCategory,
    });
  }
  created.systemCat = systemCat.id;

  let generalCat = guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && (c.name.includes('عام') || c.name.includes('GENERAL')));
  if (!generalCat) {
    generalCat = await guild.channels.create({
      name: '💬│عام',
      type: ChannelType.GuildCategory,
    });
  }
  created.generalCat = generalCat.id;

  // القوانين
  let rules = guild.channels.cache.find(c => c.name === '📜│القوانين' || c.name === 'القوانين');
  if (!rules) {
    rules = await guild.channels.create({
      name: '📜│القوانين',
      type: ChannelType.GuildText,
      parent: infoCat.id,
      topic: 'قوانين السيرفر',
    });
  }
  created.rules = rules.id;

  // التحقق
  let verify = guild.channels.cache.find(c => c.name === '✅│التحقق' || c.name.includes('تحقق'));
  if (!verify) {
    verify = await guild.channels.create({
      name: '✅│التحقق',
      type: ChannelType.GuildText,
      parent: systemCat.id,
      topic: 'روم التحقق',
    });
  }
  created.verify = verify.id;

  // الاقتراحات
  let suggestions = guild.channels.cache.find(c => c.name === '💡│الاقتراحات' || c.name.includes('اقتراح'));
  if (!suggestions) {
    suggestions = await guild.channels.create({
      name: '💡│الاقتراحات',
      type: ChannelType.GuildText,
      parent: systemCat.id,
      topic: 'اقتراحات الأعضاء',
    });
  }
  created.suggestions = suggestions.id;

  // الترحيب
  let welcome = guild.channels.cache.find(c => c.name === '👋│الترحيب' || c.name.includes('ترحيب'));
  if (!welcome) {
    welcome = await guild.channels.create({
      name: '👋│الترحيب',
      type: ChannelType.GuildText,
      parent: infoCat.id,
      topic: 'ترحيب الأعضاء الجدد',
    });
  }
  created.welcome = welcome.id;

  // اللوجات
  let logs = guild.channels.cache.find(c => c.name === '📋│اللوجات' || c.name.includes('لوج'));
  if (!logs) {
    logs = await guild.channels.create({
      name: '📋│اللوجات',
      type: ChannelType.GuildText,
      parent: systemCat.id,
      topic: 'سجلات البوت',
    });
  }
  created.logs = logs.id;

  // أوامر البوت
  let commands = guild.channels.cache.find(c => c.name === '🤖│أوامر-البوت' || c.name.includes('أوامر'));
  if (!commands) {
    commands = await guild.channels.create({
      name: '🤖│أوامر-البوت',
      type: ChannelType.GuildText,
      parent: systemCat.id,
      topic: 'أوامر البوت /tokyo و /tokyo-admin',
    });
  }
  created.commands = commands.id;

  // كاتيجوري التذاكر
  let ticketsCat = guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name.includes('التذاكر'));
  if (!ticketsCat) {
    ticketsCat = await guild.channels.create({
      name: '🎫│التذاكر',
      type: ChannelType.GuildCategory,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels] },
      ],
    });
  }
  created.ticketsCat = ticketsCat.id;

  console.log('\n=== CREATED CHANNELS ===');
  console.log(JSON.stringify(created, null, 2));
  
  await client.destroy();
  process.exit(0);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
