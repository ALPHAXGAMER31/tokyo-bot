// Verification role lifecycle for the configured guild.
// New members receive the canonical Unverified role. The verification
// button removes it and grants the canonical Verified role.
import { Events } from 'discord.js';

import { GUILD_ID } from '../config.js';
const UNVERIFIED_ROLE_ID = process.env.UNVERIFIED_ROLE_ID || '1558925400384733264';
const VERIFIED_ROLE_ID = process.env.VERIFIED_ROLE_ID || '1558925386786799687';
const LEGACY_UNVERIFIED_ROLE_ID = process.env.LEGACY_UNVERIFIED_ROLE_ID || '1539284350053654558';
const LEGACY_VERIFIED_ROLE_ID = process.env.LEGACY_VERIFIED_ROLE_ID || '1539284354801471598';
const VERIFY_BUTTON_IDS = new Set([
    'at_security_verify_btn',
    // legacy id from before the AT rebrand — old verify-message buttons in
    // Discord still carry it; re-run scripts/at-verify-setup.mjs to refresh.
    'ao_security_verify_btn',
    'verify',
    'verification',
    'verify_member',
]);

function isTargetGuild(guild) {
    return !GUILD_ID || guild?.id === GUILD_ID;
}

function getRole(guild, id) {
    return guild.roles.cache.get(id) || null;
}

async function giveUnverified(member) {
    const unverified = getRole(member.guild, UNVERIFIED_ROLE_ID);
    if (!unverified || !member.manageable) return false;

    // Do not allow the old verification roles to survive a new join.
    for (const roleId of [LEGACY_VERIFIED_ROLE_ID, LEGACY_UNVERIFIED_ROLE_ID, VERIFIED_ROLE_ID]) {
        if (roleId !== UNVERIFIED_ROLE_ID && member.roles.cache.has(roleId)) {
            await member.roles.remove(roleId, 'Verification: reset new member to unverified');
        }
    }
    if (!member.roles.cache.has(UNVERIFIED_ROLE_ID)) {
        await member.roles.add(unverified, 'Verification: new member onboarding');
    }
    return true;
}

async function verifyMember(member) {
    const verified = getRole(member.guild, VERIFIED_ROLE_ID);
    if (!verified || !member.manageable) return false;

    for (const roleId of [UNVERIFIED_ROLE_ID, LEGACY_UNVERIFIED_ROLE_ID, LEGACY_VERIFIED_ROLE_ID]) {
        if (roleId !== VERIFIED_ROLE_ID && member.roles.cache.has(roleId)) {
            await member.roles.remove(roleId, 'Verification: remove legacy/unverified role');
        }
    }
    if (!member.roles.cache.has(VERIFIED_ROLE_ID)) {
        await member.roles.add(verified, 'Verification: button completed');
    }
    return true;
}

export async function setup(client) {
    if (process.env.VERIFICATION_ENABLED === 'false') {
        console.log('  ⏭️  [verification_sync] disabled via VERIFICATION_ENABLED=false');
        return;
    }
    if (!GUILD_ID) {
        console.log('  ⏭️  [verification_sync] skipped (GUILD_ID غير معرّف في .env — الوحده دي خاصة بسيرفر محدد)');
        return;
    }
    client.on(Events.GuildMemberAdd, async (member) => {
        if (!isTargetGuild(member.guild) || member.user.bot) return;
        try {
            await giveUnverified(member);
            console.log(`✅ [Verification] ${member.user.tag} -> canonical Unverified`);
        } catch (err) {
            console.error(`❌ [Verification] join setup failed for ${member.user.tag}:`, err.message);
        }
    });

    // The security cog emits componentInteraction from index.js. Handle the
    // real verification custom id here so the role transition is centralized.
    client.on('componentInteraction', async (interaction) => {
        if (!interaction.isButton?.() || !isTargetGuild(interaction.guild)) return;
        if (!VERIFY_BUTTON_IDS.has(interaction.customId)) return;

        try {
            await verifyMember(interaction.member);
            if (!interaction.replied && !interaction.deferred) {
                await interaction.reply({ content: '✅ تم التحقق بنجاح!', ephemeral: true });
            }
        } catch (err) {
            console.error(`❌ [Verification] button failed for ${interaction.user.tag}:`, err.message);
            if (!interaction.replied && !interaction.deferred) {
                await interaction.reply({ content: '❌ حصل خطأ أثناء التحقق، حاول مرة أخرى.', ephemeral: true }).catch(() => {});
            }
        }
    });

    console.log(`✅ [Verification] join + button flow active for guild ${GUILD_ID}`);
}