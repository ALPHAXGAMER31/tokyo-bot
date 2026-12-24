import { randomBytes } from 'node:crypto';

const SUPABASE_URL = () => (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = () => (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

export const POINTS_COST_1D = Math.max(50, Number(process.env.POINTS_COST_1D || 500));
export const POINTS_COST_30D = Math.max(200, Number(process.env.POINTS_COST_30D || 6000));

export function calcLevelDiscount(level) {
    const lv = Number(level) || 0;
    if (lv >= 30) return 25;
    if (lv >= 20) return 20;
    if (lv >= 11) return 15;
    if (lv >= 6) return 10;
    if (lv >= 3) return 5;
    return 0;
}

function genCode(prefix, segments = 2) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const seg = () => Array.from(randomBytes(4), (b) => chars[b % chars.length]).join('');
    return `${prefix}-${Array.from({ length: segments }, seg).join('-')}`;
}

async function sb(path, opts = {}) {
    const url = SUPABASE_URL();
    const key = SUPABASE_KEY();
    if (!url || !key) throw new Error('SUPABASE_NOT_CONFIGURED');
    const r = await fetch(`${url}/rest/v1/${path}`, {
        ...opts,
        headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
            ...(opts.headers || {}),
        },
    });
    const text = await r.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!r.ok) throw new Error(data?.message || data?.error || `SB_${r.status}`);
    return data;
}

export async function getDiscordMember(discordId) {
    const rows = await sb(`discord_members?discord_id=eq.${encodeURIComponent(String(discordId))}`);
    return rows?.[0] || null;
}

export async function syncMemberToStore({
    discordId,
    username = '',
    avatarUrl = '',
    level = 0,
    totalXp = 0,
    points = 0,
    inServer = true,
    isQuarantined = false,
    allowLowerPoints = false,
}) {
    const id = String(discordId);
    const existing = await getDiscordMember(id);

    if (existing) {
        const safeTotalXp = Math.max(Number(totalXp) || 0, Number(existing.total_xp) || 0);
        const safeLevel = Math.max(Number(level) || 0, Number(existing.level) || 0);
        const safePoints = allowLowerPoints
            ? (Number(points) || 0)
            : Math.max(Number(points) || 0, Number(existing.points) || 0);
        const discountPercent = calcLevelDiscount(safeLevel);

        const updated = await sb(`discord_members?discord_id=eq.${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify({
                username: username || existing.username,
                avatar_url: avatarUrl || existing.avatar_url,
                level: safeLevel,
                total_xp: safeTotalXp,
                points: safePoints,
                discount_percent: discountPercent,
                in_server: Boolean(inServer),
                is_quarantined: Boolean(isQuarantined),
                updated_at: new Date().toISOString(),
            }),
        });
        return updated?.[0] || existing;
    }

    const freeCode = genCode('TKY-FREE', 2);
    const linkCode = genCode('LNK', 2).slice(0, 10);
    const discountPercent = calcLevelDiscount(level);
    const created = await sb('discord_members', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
            discord_id: id,
            username,
            avatar_url: avatarUrl,
            free_code: freeCode,
            link_code: linkCode,
            level: Number(level) || 0,
            total_xp: Number(totalXp) || 0,
            points: Number(points) || 0,
            discount_percent: discountPercent,
            in_server: Boolean(inServer),
            is_quarantined: Boolean(isQuarantined),
        }),
    });
    return created?.[0];
}

// Restore all members' XP, levels & coins from Supabase into local SQLite on boot
// (fixes Render Free Tier ephemeral disk wiping ./data/leveling.db & economy.db!)
export async function restoreMembersFromSupabase({ lvlDb, ecoDb, guildId }) {
    if (!guildId || !lvlDb || !ecoDb) return 0;
    const rows = await sb('discord_members?select=discord_id,level,total_xp,points');
    if (!Array.isArray(rows) || !rows.length) return 0;
    let restored = 0;
    const upLvl = lvlDb.prepare(`
        INSERT INTO leveling_users (guild_id, user_id, xp, total_xp, level)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(guild_id, user_id) DO UPDATE SET
            xp = CASE WHEN excluded.total_xp > leveling_users.total_xp THEN excluded.xp ELSE leveling_users.xp END,
            total_xp = MAX(leveling_users.total_xp, excluded.total_xp),
            level = MAX(leveling_users.level, excluded.level)
    `);
    const upEco = ecoDb.prepare(`
        INSERT INTO eco_users (guild_id, user_id, coins, total_earned)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(guild_id, user_id) DO UPDATE SET
            coins = MAX(eco_users.coins, excluded.coins),
            total_earned = MAX(eco_users.total_earned, excluded.total_earned)
    `);
    const tx = lvlDb.transaction(() => {
        for (const r of rows) {
            if (!r.discord_id) continue;
            if ((r.total_xp || 0) > 0 || (r.level || 0) > 0) {
                upLvl.run(String(guildId), String(r.discord_id), r.total_xp || 0, r.total_xp || 0, r.level || 0);
                restored++;
            }
        }
    });
    tx();
    const tx2 = ecoDb.transaction(() => {
        for (const r of rows) {
            if (!r.discord_id) continue;
            if ((r.points || 0) > 0) {
                upEco.run(String(guildId), String(r.discord_id), r.points || 0, r.points || 0);
            }
        }
    });
    tx2();
    return restored;
}

export async function markMemberLeft(discordId) {
    try {
        await sb(`discord_members?discord_id=eq.${encodeURIComponent(String(discordId))}`, {
            method: 'PATCH',
            body: JSON.stringify({ in_server: false, updated_at: new Date().toISOString() }),
        });
    } catch { /* ignore if not registered */ }
}

export async function listStoreProducts() {
    return await sb('products?is_active=eq.true&order=created_at.asc');
}

export async function issueRedemptionKey({ discordId, productId, durationHours, pointsSpent, email = '' }) {
    const keyCode = genCode('TKY', 3);
    await sb('license_keys', {
        method: 'POST',
        body: JSON.stringify({
            key_code: keyCode,
            product_id: productId,
            duration_hours: durationHours,
            status: 'unused',
            assigned_email: email || `discord:${discordId}`,
        }),
    });
    await sb('discord_point_redemptions', {
        method: 'POST',
        body: JSON.stringify({
            discord_id: String(discordId),
            product_id: productId,
            duration_hours: durationHours,
            points_spent: pointsSpent,
            key_code: keyCode,
        }),
    });
    return keyCode;
}
