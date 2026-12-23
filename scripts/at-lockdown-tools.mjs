// ═══════════════════════════════════════════════════════════════
//  🔒  at-lockdown-tools.mjs — أدوات الحصر التام على ✅│التحقق
//
//  أوامر:
//    node scripts/at-lockdown-tools.mjs inspect  → عرض حالة قناة التحقق + مين شايف إيه
//    node scripts/at-lockdown-tools.mjs apply    → تطبيق الحصر فورًا (REST)
//    node scripts/at-lockdown-tools.mjs restore  → فك الحصر (كل الأعضاء يشوفوا السيرفر)
// ═══════════════════════════════════════════════════════════════

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REST } from '@discordjs/rest';
import { Routes } from 'discord.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const env = readFileSync(join(ROOT, '.env'), 'utf8');
const token = env.match(/^DISCORD_TOKEN=(.+)$/m)?.[1]?.trim();
const guildId = env.match(/^GUILD_ID=(.+)$/m)?.[1]?.trim();
if (!token || !guildId) {
    console.error('❌ .env ناقص (DISCORD_TOKEN / GUILD_ID)');
    process.exit(1);
}

const VERIFY_CHANNEL = env.match(/^VERIFY_CHANNEL_ID=(.+)$/m)?.[1]?.trim() || '1558935574050639872';
const UNVERIFIED_ROLE = env.match(/^UNVERIFIED_ROLE_ID=(.+)$/m)?.[1]?.trim() || '1558925400384733264';

const rest = new REST({ version: '10' }).setToken(token);

const VIEW = 1n << 10n;
const SEND = 1n << 11n;

const BIT_NAMES = {
    0: 'CreateInvite', 1: 'Kick', 2: 'Ban', 3: 'Admin', 4: 'ManageChannels', 5: 'ManageGuild',
    6: 'AddReactions', 7: 'ViewAuditLog', 8: 'PrioritySpeaker', 9: 'Stream', 10: 'ViewChannel',
    11: 'SendMessages', 12: 'SendTTS', 13: 'ManageMessages', 14: 'EmbedLinks', 15: 'AttachFiles',
    16: 'ReadHistory', 17: 'MentionEveryone', 18: 'UseExternalEmojis', 19: 'ViewGuildInsights',
    20: 'Connect', 21: 'Speak', 22: 'MuteMembers', 23: 'DeafenMembers', 24: 'MoveMembers', 25: 'UseVAD',
    28: 'ManageRoles', 29: 'ManageWebhooks', 30: 'ManageEmojis', 31: 'UseApplicationCommands',
};

function bitNames(bits) {
    const out = [];
    for (const [bit, name] of Object.entries(BIT_NAMES)) {
        const f = 1n << BigInt(bit);
        if ((BigInt(bits) & f) === f) out.push(name);
    }
    return out.join(', ') || '—';
}

function allowDeny(ov) {
    return `allow=[${bitNames(ov.allow)}] deny=[${bitNames(ov.deny)}]`;
}

function typeName(t) {
    return t === 0 ? 'role' : t === 1 ? 'member' : String(t);
}

async function nameForOverwrite(id, type) {
    try {
        if (type === 0) {
            const roles = await rest.get(Routes.guildRoles(guildId));
            const r = roles.find((x) => x.id === id);
            return r ? r.name : id;
        }
        const m = await rest.get(Routes.guildMember(guildId, id)).catch(() => null);
        return m ? (m.nick || m.user?.username || id) : id;
    } catch { return id; }
}

async function inspect() {
    const channels = await rest.get(Routes.guildChannels(guildId));
    const verify = channels.find((c) => c.id === VERIFY_CHANNEL);
    if (!verify) { console.error('❌ قناة التحقق مش موجودة:', VERIFY_CHANNEL); return; }

    console.log(`\n═══ قناة التحقق: ${verify.name} (${verify.id}) ═══`);
    console.log(`النوع: ${verify.type} | الكاتيجوري: ${verify.parent_id || '—'}`);
    console.log('الصلاحيات:');
    for (const ov of (verify.permission_overwrites || [])) {
        const nm = await nameForOverwrite(ov.id, ov.type);
        console.log(`  • ${typeName(ov.type)} ${nm} (${ov.id}) → ${allowDeny(ov)}`);
    }

    console.log(`\n═══ القنوات اللي رتبة Unverified (${UNVERIFIED_ROLE}) شايفاها ═══`);
    let visible = 0;
    for (const ch of channels) {
        const ov = (ch.permission_overwrites || []).find((o) => o.id === UNVERIFIED_ROLE);
        const allow = BigInt(ov?.allow ?? 0);
        const deny = BigInt(ov?.deny ?? 0);
        const v = (allow & VIEW) === VIEW && (deny & VIEW) !== VIEW;
        if (v) { visible++; console.log(`  👁️ ${ch.name} (${ch.id})`); }
    }
    console.log(`\nالإجمالي: ${visible} قناة مرئية لغير المتحققين (المطلوب: 1 فقط = قناة التحقق)`);

    // قنوات ممنوعة على @everyone (مخفية عن العضو المتحقق العادي)
    console.log('\n═══ قنوات ممنوعة على @everyone (مخفية عن المتحققين) ═══');
    let hiddenFromEveryone = 0;
    for (const ch of channels) {
        const ov = (ch.permission_overwrites || []).find((o) => o.id === guildId);
        const deny = BigInt(ov?.deny ?? 0);
        if ((deny & VIEW) === VIEW) { hiddenFromEveryone++; console.log(`  🚫 ${ch.name} (${ch.id})`); }
    }
    console.log(`الإجمالي: ${hiddenFromEveryone} قناة مخفية عن @everyone`);

    // فحص دور البوت: لازم يفضل يشوف قناة التحقق بعد رفض @everyone
    try {
        const me = await rest.get(Routes.user('@me'));
        const gm = await rest.get(Routes.guildMember(guildId, me.id));
        const roles = await rest.get(Routes.guildRoles(guildId));
        const myRoles = (gm.roles || [])
            .map((id) => roles.find((r) => r.id === id))
            .filter(Boolean)
            .sort((a, b) => b.position - a.position);
        console.log('\n═══ دور البوت الأعلى ═══');
        const top = myRoles[0];
        if (top) {
            const admin = (BigInt(top.permissions) & 8n) === 8n;
            console.log(`  • ${top.name} (${top.id}) | Administrator=${admin ? 'نعم ✅' : 'لا ⚠️'}`);
        }
        if (myRoles[1]) console.log(`  (التالي: ${myRoles[1].name})`);
    } catch (e) {
        console.log(`  ⚠️ تعذّر فحص البوت: ${e.message}`);
    }

    // الرتب اللي عندها Administrator (بتشوف قناة التحقق حتى لو @everyone ممنوع)
    try {
        const roles = await rest.get(Routes.guildRoles(guildId));
        console.log('\n═══ رتب بصلاحية Administrator (بتشوف قناة التحقق دايماً) ═══');
        for (const r of roles.filter((x) => (BigInt(x.permissions) & 8n) === 8n).sort((a, b) => b.position - a.position)) {
            console.log(`  • ${r.name} (${r.id})`);
        }
    } catch (e) {
        console.log(`  ⚠️ تعذّر فحص الرتب: ${e.message}`);
    }
}

async function apply() {
    const channels = await rest.get(Routes.guildChannels(guildId));
    let hidden = 0, shown = 0;

    // 1) إخفاء كل القنوات ماعدا قناة التحقق + منع الكتابة فيها
    for (const ch of channels) {
        const isVerify = ch.id === VERIFY_CHANNEL;
        // أ) Unverified → رؤية قناة التحقق فقط
        await rest.put(Routes.channelPermission(ch.id, UNVERIFIED_ROLE), {
            body: { allow: isVerify ? VIEW.toString() : '0', deny: isVerify ? SEND.toString() : VIEW.toString(), type: 0 },
        }).catch((e) => console.log(`  ⚠️ ${ch.name}: ${e.message}`));
        if (isVerify) shown++; else hidden++;

        // ب) قناة التحقق: @everyone ممنوع يشوفها أو يكتب فيها
        if (isVerify) {
            await rest.put(Routes.channelPermission(ch.id, guildId), {
                body: { allow: '0', deny: (VIEW | SEND).toString(), type: 0 },
            }).catch((e) => console.log(`  ⚠️ everyone: ${e.message}`));
        }
    }
    console.log(`✅ الحصر اتطبق: ${hidden} قناة مخفية، ${shown} ظاهرة (قناة التحقق)`);
    console.log(`✅ قناة التحقق: @everyone ممنوع رؤية + كتابة، Unverified يشوف ويمنع يكتب`);
}

async function restore() {
    const channels = await rest.get(Routes.guildChannels(guildId));
    for (const ch of channels) {
        await rest.delete(Routes.channelPermission(ch.id, UNVERIFIED_ROLE)).catch(() => {});
    }
    console.log('✅ اتشال قفل Unverified من كل القنوات');
}

async function members() {
    const roles = await rest.get(Routes.guildRoles(guildId));
    const roleMap = new Map(roles.map((r) => [r.id, r.name]));
    const users = await rest.get(Routes.guildMembers(guildId), { query: new URLSearchParams({ limit: '100' }) });
    console.log('\n═══ الأعضاء (بشري/بوت) ═══');
    for (const m of users) {
        const tag = m.user.bot ? '🤖' : '👤';
        const rs = (m.roles || []).map((id) => roleMap.get(id) ?? id).join(', ');
        console.log(`  ${tag} ${m.user.username} (${m.user.id}) → ${rs}`);
    }
}

(async () => {
    switch (process.argv[2]) {
        case 'inspect': await inspect(); break;
        case 'members': await members(); break;
        case 'apply':   await apply(); break;
        case 'restore': await restore(); break;
        default:
            console.log('استخدام:\n  inspect\n  apply\n  restore');
    }
})().catch((e) => { console.error('❌ خطأ:', e.message); process.exit(1); });
