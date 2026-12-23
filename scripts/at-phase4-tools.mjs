// ═══════════════════════════════════════════════════════════════
//  🛠️  at-phase4-tools.mjs — أدوات المرحلة 4 (تشغيل مرة واحدة)
//
//  أوامر:
//    node scripts/at-phase4-tools.mjs dump              → طباعة كل القنوات والرتب
//    node scripts/at-phase4-tools.mjs delete-channel ID → حذف قناة (مؤكد)
//    node scripts/at-phase4-tools.mjs lockdown [--dry]  → قفل Unverified (يرى البداية فقط)
//    node scripts/at-phase4-tools.mjs game-chats [--dry]→ إنشاء شات نصي لكل لعبة (مرحلة 4)
// ═══════════════════════════════════════════════════════════════

import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { REST } from '@discordjs/rest';
import { Routes } from 'discord.js';

const env = readFileSync(new URL('../.env', import.meta.url), 'utf8');
const token = env.match(/^DISCORD_TOKEN=(.+)$/m)?.[1]?.trim();
const guildId = env.match(/^GUILD_ID=(.+)$/m)?.[1]?.trim();
if (!token || !guildId) {
    console.error('❌ .env ناقص (DISCORD_TOKEN / GUILD_ID)');
    process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(token);

const cmd = process.argv[2];
const DRY = process.argv.includes('--dry');

// ── إعدادات القفل (المرحلة 3/4) ──
const VISIBLE_CATEGORY = '1558924303268053042'; // 📌│البداية
const UNVERIFIED_ROLE = '1558925400384733264';  // Unverified
const VIEW_CHANNEL = 1024n;                     // ViewChannel bit

// ستاف يشوفوا شاتات الألعاب (مودريشن)
const STAFF_ROLE_IDS = [
    '1558925098000449739', '1558925116585549884', '1558925229118456049',
    '1558925206863610068', '1558925243400069190', '1558925258851885067',
    '1558925197795532801',
];

// ── إعدادات شاتات الألعاب (المرحلة 4) ──
const GAME_CHATS_CATEGORY = 'شاتات الألعاب 🎮';
const GAME_CHAT_SLUG = new Map([
    ['valorant', 'valorant'],
    ['minecraft', 'minecraft'],
    ['fortnite', 'fortnite'],
    ['gta v', 'gta-v'],
    ['gta', 'gta-v'],
    ['pubg', 'pubg'],
    ['call of duty', 'cod'],
    ['rocket league', 'rocket-league'],
    ['counter-strike 2', 'cs2'],
    ['counter strike 2', 'cs2'],
    ['rainbow six siege', 'r6'],
]);

function loadGameRooms() {
    const file = new URL('../data/game_rooms.json', import.meta.url);
    if (!existsSync(file)) return { games: [] };
    return JSON.parse(readFileSync(file, 'utf8'));
}

async function dump() {
    const channels = await rest.get(Routes.guildChannels(guildId));
    const roles = await rest.get(Routes.guildRoles(guildId));
    channels.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    roles.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

    console.log('═══ القنوات ═══');
    for (const c of channels) {
        const ov = (c.permission_overwrites || [])
            .map((o) => {
                const r = o.type === 0 ? roles.find((x) => x.id === o.id) : null;
                const tag = o.type === 0 ? (r ? `رتبة:${r.name}` : `رتبة؟`) : o.type === 1 ? 'عضو' : '@everyone';
                return `${tag}(${o.id}) A=${o.allow} D=${o.deny}`;
            })
            .join(' | ');
        console.log(`${c.id} | نوع=${c.type} | أب=${c.parent_id || '-'} | ${c.name}${ov ? ' | ' + ov : ''}`);
    }
    console.log('\n═══ الرتب ═══');
    for (const r of roles) {
        console.log(`${r.id} | pos=${r.position} | ${r.name}`);
    }
}

async function deleteChannel(id) {
    const target = await rest.get(Routes.channel(id)).catch(() => null);
    if (!target) {
        console.error(`❌ القناة ${id} مش موجودة`);
        process.exit(1);
    }
    console.log(`🗑️  الحذف: ${target.name} (${id})`);
    await rest.delete(Routes.channel(id));
    console.log(`✅ اتشالت ${target.name} بنجاح`);
}

// ── قفل الـ Unverified: يشوف فقط 📌│البداية + أبنائها ──
async function lockdown() {
    const channels = await rest.get(Routes.guildChannels(guildId));
    const visible = new Set(channels.filter((c) => c.parent_id === VISIBLE_CATEGORY).map((c) => c.id));
    visible.add(VISIBLE_CATEGORY);

    let changed = 0;
    for (const ch of channels) {
        const isVisible = visible.has(ch.id);
        const existing = (ch.permission_overwrites || []).find((o) => o.id === UNVERIFIED_ROLE);
        const curAllow = existing ? BigInt(existing.allow) : 0n;
        const curDeny = existing ? BigInt(existing.deny) : 0n;
        let allow = curAllow;
        let deny = curDeny;
        if (isVisible) {
            allow |= VIEW_CHANNEL;
            deny &= ~VIEW_CHANNEL;
        } else {
            allow &= ~VIEW_CHANNEL;
            deny |= VIEW_CHANNEL;
        }
        if (allow === curAllow && deny === curDeny) continue;

        if (DRY) {
            console.log(`WOULD ${ch.name} (${isVisible ? 'مرئية' : 'مخفية'}) A ${curAllow}→${allow} D ${curDeny}→${deny}`);
        } else {
            await rest.put(Routes.channelPermission(ch.id, UNVERIFIED_ROLE), {
                body: { type: 0, allow: allow.toString(), deny: deny.toString() },
            });
            console.log(`SET ${ch.name} (${isVisible ? 'مرئية' : 'مخفية'})`);
        }
        changed++;
    }
    console.log(`\nالقنوات المعدلة: ${changed} / ${channels.length}`);
    console.log(`المنطقة المرئية لـ Unverified: 📌│البداية (${VISIBLE_CATEGORY}) + ${channels.filter((c) => c.parent_id === VISIBLE_CATEGORY).length} قناة تابعة`);
}

// ── إنشاء شات نصي لكل لعبة مربوط برتبة اللعبة (المرحلة 4) ──
async function gameChats() {
    const config = loadGameRooms();
    const games = (config.games || []).filter((g) => g.role_id);
    if (games.length === 0) {
        console.error('❌ data/game_rooms.json فاضي أو ناقص');
        process.exit(1);
    }

    const channels = await rest.get(Routes.guildChannels(guildId));
    const roles = await rest.get(Routes.guildRoles(guildId));

    // ── الفئة ──
    let cat = channels.find((c) => c.type === 4 && c.name === GAME_CHATS_CATEGORY);
    if (!cat) {
        if (DRY) {
            console.log(`WOULD create category: ${GAME_CHATS_CATEGORY}`);
        } else {
            cat = await rest.post(Routes.guildChannels(guildId), {
                body: { name: GAME_CHATS_CATEGORY, type: 4 },
            });
            await rest.put(Routes.channelPermission(cat.id, UNVERIFIED_ROLE), {
                body: { type: 0, allow: '0', deny: '1024' },
            });
            console.log(`✅ اتعملت الفئة: ${GAME_CHATS_CATEGORY} (${cat.id})`);
        }
    } else {
        console.log(`ℹ️ الفئة موجودة: ${cat.name} (${cat.id})`);
    }

    for (const g of games) {
        const slug = GAME_CHAT_SLUG.get(g.name.toLowerCase().trim()) || g.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const chName = `🎮│${slug}-chat`;
        let ch = channels.find((c) => c.type === 0 && c.name === chName);
        if (!ch && cat?.id) {
            // بحث في كل القنوات (في حالة الفئة اتعملت جديد)
            const fresh = await rest.get(Routes.guildChannels(guildId));
            ch = fresh.find((c) => c.type === 0 && c.name === chName);
        }
        if (!ch) {
            if (DRY || !cat?.id) {
                console.log(`WOULD create text: ${chName}`);
                continue;
            }
            ch = await rest.post(Routes.guildChannels(guildId), {
                body: { name: chName, type: 0, parent_id: cat.id, topic: `🗨️ شات خاص برتبة ${g.name} — تجمعات وإشعارات اللعب` },
            });
            console.log(`✅ اتعمل الشات: ${chName} (${ch.id})`);
        } else {
            console.log(`ℹ️ الشات موجود: ${chName} (${ch.id})`);
            // لو موجود برا الفئة، نقله جواها
            if (cat?.id && ch.parent_id !== cat.id && !DRY) {
                await rest.patch(Routes.channel(ch.id), { body: { parent_id: cat.id } });
                console.log(`↩️ اتنقل جوا الفئة`);
            }
        }
        if (!ch?.id) continue;

        // ── الصلاحيات: رتبة اللعبة تشوف + تكتب، باقي الناس متخفية ──
        const GAME_CHAT_ALLOW = (1024 + 2048 + 4096 + 64 + 16384 + 32768); // View+Send+ReadHistory+Reactions+Embed+Attach
        const STAFF_CHAT_ALLOW = (1024 + 2048 + 4096);
        const gameRole = roles.find((r) => r.id === g.role_id);
        if (!DRY) {
            await rest.put(Routes.channelPermission(ch.id, guildId), {
                body: { type: 0, allow: '0', deny: '1024' },
            });
            await rest.put(Routes.channelPermission(ch.id, UNVERIFIED_ROLE), {
                body: { type: 0, allow: '0', deny: '1024' },
            });
            if (gameRole) {
                await rest.put(Routes.channelPermission(ch.id, g.role_id), {
                    body: { type: 0, allow: String(GAME_CHAT_ALLOW), deny: '0' },
                });
            }
            for (const staff of STAFF_ROLE_IDS) {
                await rest.put(Routes.channelPermission(ch.id, staff), {
                    body: { type: 0, allow: String(STAFF_CHAT_ALLOW), deny: '0' },
                });
            }
            console.log(`🔒 اتقفل الشات على رتبة ${g.name}${gameRole ? '' : ' (رتبة مش موجودة!)'}`);
        } else {
            console.log(`WOULD lock ${chName} to role ${g.name}`);
        }
    }
    console.log('\n✅ خلص إنشاء/ترتيب شاتات الألعاب');
}

// ── التنفيذ حسب الأمر ──
(async () => {
    switch (cmd) {
        case 'dump':
            await dump();
            break;
        case 'delete-channel':
            if (!process.argv[3]) { console.error('استخدم: node scripts/at-phase4-tools.mjs delete-channel <ID>'); process.exit(1); }
            await deleteChannel(process.argv[3]);
            break;
        case 'lockdown':
            await lockdown();
            break;
        case 'game-chats':
            await gameChats();
            break;
        default:
            console.log('استخدام:\n  dump\n  delete-channel <ID>\n  lockdown [--dry]\n  game-chats [--dry]');
    }
})().catch((e) => {
    console.error('❌ خطأ:', e.message);
    process.exit(1);
});