// ═══════════════════════════════════════════════════════════════
//  🎮  at-games-setup.mjs — 𝓐𝓣 𝓒𝓞𝓜𝓜𝓤𝓝𝓘𝓣𝓨 game rooms + roles setup
//  1) يعمل رتبة لكل لعبة: 🎮 | <Game>
//  2) يعمل روم صوتي لكل لعبة: 🎮│<Game> داخل 🎧│الصوتيات
//     - @everyone ممنوع يشوف/يدخل — الوصول لرتبة اللعبة بس
//  3) يعمل روم 🎮│اختر-لعبتك وفيه قائمة اختيار (multi-select)
//  4) يكتب data/game_rooms.json عشان الكوج يشتغل بيه
//  Idempotent: آمن للتشغيل أكثر من مرة.
// ═══════════════════════════════════════════════════════════════

import dotenv from 'dotenv';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDataDir } from '../lib/data-dir.js';
import {
    Client,
    GatewayIntentBits,
    ChannelType,
    PermissionFlagsBits,
    EmbedBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder,
} from 'discord.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
dotenv.config({ path: join(ROOT, '.env') });
try { process.chdir(ROOT); } catch {}

const TOKEN = process.env.DISCORD_TOKEN || '';
const GUILD_ID = process.env.GUILD_ID || '1558922310252109856';
const VOICE_CATEGORY_ID = '1558924388844445746';   // 🎧│الصوتيات

const GAMES = [
    'Valorant',
    'Minecraft',
    'Fortnite',
    'GTA V',
    'PUBG',
    'Call of Duty',
    'Rocket League',
    'Counter-Strike 2',
    'Rainbow Six Siege',
];

const ROLE_PREFIX = '🎮 | ';
const CHANNEL_PREFIX = '🎮│';
const PICKER_NAME = '🎮│اختر-لعبتك';
const GAME_SELECT_ID = 'game_role_select';

function dataDir() {
    return resolveDataDir();
}

async function ensureRole(guild, name) {
    const full = `${ROLE_PREFIX}${name}`;
    let role = guild.roles.cache.find(r => r.name === full);
    if (!role) {
        role = await guild.roles.create({
            name: full,
            colors: [0x5865f2],
            reason: 'Game rooms setup',
        });
        console.log(`  ✅ رول: ${full} (${role.id})`);
    } else {
        console.log(`  ⏭️  رول موجود: ${full} (${role.id})`);
    }
    return role;
}

async function ensureVoiceChannel(guild, name, role) {
    const full = `${CHANNEL_PREFIX}${name}`;
    let ch = guild.channels.cache.find(
        (c) => c.type === ChannelType.GuildVoice && c.name === full && c.parentId === VOICE_CATEGORY_ID
    );
    if (!ch) {
        ch = await guild.channels.create({
            name: full,
            type: ChannelType.GuildVoice,
            parent: VOICE_CATEGORY_ID,
            permissionOverwrites: [
                {
                    id: guild.roles.everyone.id,
                    deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect],
                },
                {
                    id: role.id,
                    allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect],
                },
            ],
            reason: 'Game rooms setup — gated by game role',
        });
        console.log(`  ✅ روم: ${full} (${ch.id})`);
    } else {
        // تأكد أن الأوفررايتس الصحيحة موجودة (لو الروم اتعمل قبل كده)
        const everyoneDenied = ch.permissionOverwrites.cache.get(guild.roles.everyone.id);
        const roleAllowed = ch.permissionOverwrites.cache.get(role.id);
        if (!everyoneDenied || !roleAllowed) {
            await ch.permissionOverwrites.set([
                {
                    id: guild.roles.everyone.id,
                    deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect],
                },
                {
                    id: role.id,
                    allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect],
                },
            ]);
            console.log(`  🔧 روم موجود واتظبطت صلاحياته: ${full} (${ch.id})`);
        } else {
            console.log(`  ⏭️  روم موجود: ${full} (${ch.id})`);
        }
    }
    return ch;
}

async function ensurePickerChannel(guild) {
    let ch = guild.channels.cache.find(
        (c) => c.type === ChannelType.GuildText && c.name === PICKER_NAME
    );
    if (!ch) {
        ch = await guild.channels.create({
            name: PICKER_NAME,
            type: ChannelType.GuildText,
            parent: VOICE_CATEGORY_ID,
            topic: 'اختار ألعابك من القائمة بالأسفل — رومات صوتية خاصة بكل لعبة هتتفتحلك.',
            reason: 'Game rooms setup — picker channel',
        });
        console.log(`  ✅ روم الاختيار: ${PICKER_NAME} (${ch.id})`);
    } else {
        console.log(`  ⏭️  روم الاختيار موجود: ${ch.name} (${ch.id})`);
    }
    return ch;
}

async function postPickerPanel(channel, games) {
    const msgs = await channel.messages.fetch({ limit: 10 }).catch(() => []);
    const exists = msgs.some((m) =>
        m.embeds?.some((e) => (e.title || '').includes('اختر ألعابك'))
    );
    if (exists) {
        console.log(`  ⏭️  بانل اختيار الألعاب موجود بالفعل في <#${channel.id}>`);
        return;
    }

    const embed = new EmbedBuilder()
        .setTitle('🎮 اختر ألعابك')
        .setColor(0x5865f2)
        .setDescription(
            'اختار الألعاب اللي بتلعبها من القائمة بالأسفل 🎮\n\n' +
            '**هيحصلك إيه؟**\n' +
            '• هتاخد رتبة اللعبة ويفتحلك رومها الصوتي 🎧\n' +
            '• مش هيبقى في غيرك قادر يشوف أو يدخل روم اللعبة غير اللي ليه نفس الرتبة\n' +
            '• لو شيلت لعبة من اختيارك، الروم بتاعها هيقفل عليك تلقائيًا\n\n' +
            '> تقدر تغير اختيارك في أي وقت 💡'
        )
        .setFooter({ text: '𝓐𝓣 𝓒𝓞𝓜𝓜𝓤𝓝𝓘𝓣𝓨 • iam.alpha' })
        .setTimestamp();

    const menu = new StringSelectMenuBuilder()
        .setCustomId(GAME_SELECT_ID)
        .setPlaceholder('🎮 اختار ألعابك…')
        .setMinValues(1)
        .setMaxValues(games.length)
        .addOptions(
            games.map((g) => ({
                label: g,
                value: g,
                description: 'روم صوتي خاص باللعبة — يفتحلك بس أنت',
            }))
        );

    await channel.send({ embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] });
    console.log(`  ✅ تم نشر بانل اختيار الألعاب في <#${channel.id}>`);
}

async function main() {
    if (!TOKEN) { console.error('❌ DISCORD_TOKEN غير موجود'); process.exit(1); }

    const client = new Client({ intents: [GatewayIntentBits.Guilds] });
    client.once('clientReady', async () => {
        try {
            const guild = await client.guilds.fetch(GUILD_ID);
            await guild.roles.fetch();
            await guild.channels.fetch();

            console.log(`\n🎮 تجهيز رومات ورتب الألعاب (${GAMES.length} لعبة) ...\n`);

            const rows = [];
            for (const game of GAMES) {
                const role = await ensureRole(guild, game);
                const ch   = await ensureVoiceChannel(guild, game, role);
                rows.push({ name: game, role_id: role.id, channel_id: ch.id });
            }

            console.log('\n📝 كتابة game_rooms.json ...');
            const dir = dataDir();
            if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
            writeFileSync(
                join(dir, 'game_rooms.json'),
                JSON.stringify({ games: rows }, null, 2),
                'utf8'
            );
            console.log(`  ✅ data/game_rooms.json (${rows.length} ألعاب)`);

            console.log('\n📋 تجهيز روم اختيار الألعاب ...');
            const picker = await ensurePickerChannel(guild);
            await postPickerPanel(picker, rows.map(r => r.name));

            console.log('\n✅ تم الانتهاء — رومات الألعاب جاهزة ومقفولة على رتبها.');
        } finally {
            await client.destroy();
            process.exit(0);
        }
    });
    await client.login(TOKEN);
}

main().catch((e) => { console.error(e); process.exit(1); });