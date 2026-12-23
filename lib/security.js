// ════════════════════════════════════════════════
//  🛡️  Security System — منطق نقي للحماية
//     - ActionType: enum للعمليات الحساسة
//     - DEFAULT_LIMITS: حدود افتراضية لكل عملية
//     - createRateLimiter: sliding-window rate limiter
//     - stripDangerousPermissions: قائمة الصلاحيات الخطيرة
//     بدون أي اعتماد على discord.js
// ════════════════════════════════════════════════

import { toBits, bitsToString } from './perm-utils.js';

export const ActionType = Object.freeze({
    CHANNEL_DELETE:  'channel_delete',
    CHANNEL_CREATE:  'channel_create',
    ROLE_DELETE:     'role_delete',
    ROLE_CREATE:     'role_create',
    ROLE_UPDATE:     'role_update',
    MEMBER_BAN:      'member_ban',
    MEMBER_KICK:     'member_kick',
    WEBHOOK_CREATE:  'webhook_create',
});

// ── الحدود الافتراضية (لكل عملية) ──
// max: عدد العمليات المسموح بها
// windowMs: النافذة الزمنية بالـms
export const DEFAULT_LIMITS = Object.freeze({
    [ActionType.CHANNEL_DELETE]:  { max: 3, windowMs: 10_000 },
    [ActionType.CHANNEL_CREATE]:  { max: 5, windowMs: 10_000 },
    [ActionType.ROLE_DELETE]:     { max: 3, windowMs: 10_000 },
    [ActionType.ROLE_CREATE]:     { max: 5, windowMs: 10_000 },
    [ActionType.ROLE_UPDATE]:     { max: 5, windowMs: 10_000 },
    [ActionType.MEMBER_BAN]:      { max: 5, windowMs: 60_000 },
    [ActionType.MEMBER_KICK]:     { max: 5, windowMs: 60_000 },
    [ActionType.WEBHOOK_CREATE]:  { max: 3, windowMs: 10_000 },
});

// ── Privileges to strip when an admin goes rogue ──
const DANGEROUS_PERMS = [
    'Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels',
    'BanMembers', 'KickMembers', 'ManageWebhooks', 'ManageThreads',
    'MentionEveryone', 'ViewAuditLog',
];

// ── Sliding-window rate limiter (in-memory) ──
//
// state shape:
//   Map<actorId, Map<action, number[]>>  where number[] = sorted timestamps
export function createRateLimiter(limits = {}) {
    const merged = { ...DEFAULT_LIMITS, ...limits };
    // state: actorId → action → [timestamps]
    const state = new Map();

    function prune(timestamps, windowMs, now) {
        const cutoff = now - windowMs;
        // timestamps are sorted; find first index >= cutoff
        let i = 0;
        while (i < timestamps.length && timestamps[i] < cutoff) i++;
        if (i > 0) timestamps.splice(0, i);
        return timestamps;
    }

    function getLimit(action) {
        return merged[action] ?? { max: 5, windowMs: 10_000 };
    }

    function record(actorId, action, now) {
        if (!state.has(actorId)) state.set(actorId, new Map());
        const perActor = state.get(actorId);
        if (!perActor.has(action)) perActor.set(action, []);
        const timestamps = perActor.get(action);
        const { windowMs } = getLimit(action);
        prune(timestamps, windowMs, now);
        timestamps.push(now);
        return timestamps.length;
    }

    function check(actorId, action, now) {
        const { max, windowMs } = getLimit(action);
        const perActor = state.get(actorId);
        const timestamps = perActor?.get(action) ?? [];
        const active = prune([...timestamps], windowMs, now);
        return {
            count: active.length,
            over: active.length >= max,
            limit: { max, windowMs },
        };
    }

    function recordAndCheck(actorId, action, now) {
        const count = record(actorId, action, now);
        const limit = getLimit(action);
        return {
            count,
            over: count >= limit.max,
            limit,
        };
    }

    function getActorActions(actorId, now) {
        const result = {};
        const perActor = state.get(actorId);
        if (!perActor) return result;
        for (const [action, timestamps] of perActor.entries()) {
            const { windowMs } = getLimit(action);
            const active = prune([...timestamps], windowMs, now);
            if (active.length > 0) result[action] = active.length;
        }
        return result;
    }

    function reset(actorId) {
        state.delete(actorId);
    }

    return { record, check, recordAndCheck, getActorActions, reset };
}

// ── Convenience: check using an existing limiter ──
export function isOverThreshold(limiter, actorId, action, now) {
    return limiter.check(actorId, action, now).over === true;
}

// ── Which permissions to strip from a rogue admin ──
export function stripDangerousPermissions(currentPerms) {
    const result = new Set();
    if (!currentPerms) return result;
    const set = currentPerms instanceof Set
        ? currentPerms
        : new Set(Array.isArray(currentPerms) ? currentPerms : []);
    for (const p of DANGEROUS_PERMS) {
        if (set.has(p)) result.add(p);
    }
    return result;
}

// ── Build a summary of an actor's recent suspicious activity ──
export function summarizeSuspiciousActivity(limiter, actorId, now) {
    return limiter.getActorActions(actorId, now);
}

// ════════════════════════════════════════════════
//  🔒  Lockdown helpers
//     - snapshotChannelPermissions: احفظ overwrites الحالية
//     - buildLockdownPatch: أنشئ deny patch لـSendMessages
//     - computeRestorePlan: خطة استعادة من snapshot
//     - applyLockdownRoles: قائمة إجراءات للـcaller
// ════════════════════════════════════════════════

// Discord permission flag for SendMessages (0x800)
export const SEND_MESSAGES = 0x800n;

// Discord permission flag for Connect (0x100000)
export const CONNECT = 0x100000n;

// Channel type constants (discord.js v14)
const TEXT_CHANNEL_TYPE   = 0;
const VOICE_CHANNEL_TYPE  = 2;
const STAGE_CHANNEL_TYPE  = 13;

function bigintToString(v) {
    // discord.js v14: v يتيمه يكون PermissionsBitField (فيه .bitfield)
    return bitsToString(v);
}

function getOverwriteList(channel) {
    const overwrites = channel.permissionOverwrites;
    if (!overwrites) return [];
    if (typeof overwrites.values === 'function') {
        return [...overwrites.values()];
    }
    if (overwrites.cache?.values) {
        return [...overwrites.cache.values()];
    }
    return [];
}

// ── Snapshot current permission overwrites for a channel ──
export function snapshotChannelPermissions(channel) {
    return {
        channelId: channel.id,
        overwrites: getOverwriteList(channel).map(o => ({
            id:   o.id,
            type: o.type ?? 0,
            allow: bigintToString(o.allow),
            deny:  bigintToString(o.deny),
        })),
    };
}

// ── Build a patch that denies SendMessages (text) or Connect (voice) ──
//
// roleIds:  array of role IDs (or @everyone id) to deny for
// channelType: 0 = text, 2 = voice, 13 = stage
// denyBitfield: optional override; defaults are derived from channelType
export function buildLockdownPatch(roleIds, channelType = TEXT_CHANNEL_TYPE, denyBitfield) {
    let deny;
    if (denyBitfield !== undefined) {
        deny = bigintToString(denyBitfield);
    } else if (channelType === VOICE_CHANNEL_TYPE || channelType === STAGE_CHANNEL_TYPE) {
        deny = bigintToString(CONNECT);
    } else {
        deny = bigintToString(SEND_MESSAGES);
    }
    return {
        roleIds: [...roleIds],
        channelType,
        deny,
    };
}

// ── Decide the channel-type category for a lockdown plan ──
export function isVoiceLikeChannelType(channelType) {
    return channelType === VOICE_CHANNEL_TYPE || channelType === STAGE_CHANNEL_TYPE;
}

// ── Is this channel privately locked at @everyone? ──
//
// A channel is private if @everyone has an overwrite that denies
// ViewChannel. Lockdown should never touch such channels — they're
// designed to be hidden from regular members, and forcing SendMessages
// on a hidden channel serves no purpose and risks leaking visibility
// if disable later strips the overwrite.
//
// Returns:
//   - 'private'  → @everyone explicitly denies ViewChannel
//   - 'public'   → no @everyone overwrite, or it explicitly allows
//   - 'unknown'  → can't tell from the data we got
export function classifyEveryoneVisibility(overwrites, everyoneRoleId) {
    if (!Array.isArray(overwrites)) return 'unknown';
    const everyone = overwrites.find(o => o.id === everyoneRoleId);
    if (!everyone) return 'public';
    // v14: ممكن يكون PermissionsBitField (كائن) أو bigint/number لو بيانات mock.
    const deny = toBits(everyone.deny);
    if (deny & VIEW_CHANNEL) return 'private';
    return 'public';
}

// Discord permission flag for ViewChannel (0x400)
export const VIEW_CHANNEL = 0x400n;

// ── Compute the deny bitfield that should remain after a force-disable ──
//
// Strips lockdown bits (SEND_MESSAGES | CONNECT) from an existing deny
// bitfield. ViewChannel deny and any other unrelated deny bits are
// preserved — this is what keeps a private channel private after
// disable.
//
// Returns the new BigInt deny value. If you only want to know whether
// the overwrite is now empty (so you can delete it), check `isEmpty`.
export function stripLockdownBits(deny) {
    const LOCKDOWN_BITS = SEND_MESSAGES | CONNECT; // 0x100800
    const denyBig = toBits(deny); // accepts bigint/number/string/PermissionsBitField
    return {
        newDeny: denyBig & ~LOCKDOWN_BITS,
        isEmpty: (denyBig & ~LOCKDOWN_BITS) === 0n,
    };
}

// ── Compute the deny bitfield after ENABLING lockdown on a channel
//    that already has an @everyone overwrite. The result is the new
//    deny field that should be set in-place.
//
//    Adding lockdown bits to an existing deny preserves ViewChannel
//    (and any other bits) untouched, while extending the deny with
//    SEND_MESSAGES and/or CONNECT.
//
//    Returns:
//      newDeny: BigInt — the merged deny value
//      added:   Boolean — whether any lockdown bits were newly added
export function applyLockdownBits(deny, channelType) {
    const LOCKDOWN_BITS = SEND_MESSAGES | CONNECT;
    const denyBig = toBits(deny); // accepts bigint/number/string/PermissionsBitField
    const newDeny = denyBig | LOCKDOWN_BITS;
    return {
        newDeny,
        added: newDeny !== denyBig,
    };
}

// ── Compute a restore plan from a saved snapshot ──
export function computeRestorePlan(snapshot) {
    return {
        channelId: snapshot.channelId,
        toRestore: snapshot.overwrites.map(o => ({
            id:    o.id,
            type:  o.type ?? 0,
            allow: toBits(o.allow),
            deny:  toBits(o.deny),
        })),
    };
}

// ── Build the list of (channelId, roleId, deny) actions ──
//
// options.textOnly: skip non-text channels (voice/category/etc.)
// options.skipEveryoneRole: skip a role whose id matches the "everyone" id
export function applyLockdownRoles(channels, roleIds, options = {}) {
    const actions = [];
    for (const ch of channels) {
        if (options.textOnly && ch.type !== TEXT_CHANNEL_TYPE) continue;
        for (const roleId of roleIds) {
            if (options.skipEveryoneRole && ch.guildId && roleId === ch.guildId) continue;
            actions.push({
                channelId: ch.id,
                roleId,
                deny: SEND_MESSAGES,
            });
        }
    }
    return actions;
}
