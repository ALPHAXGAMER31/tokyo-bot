// ═══════════════════════════════════════════════════════════════
//  💰  lib/economy-db.js — تخزين نظام نقاط 𝐓𝐨𝐤𝐲𝐨 (better-sqlite3)
//
//   حسابات الأعضاء، سجل العمليات، ومتجر المنتجات لكل سيرفر.
//   منطق الأرقام في lib/economy.js — هنا SQL فقط.
// ═══════════════════════════════════════════════════════════════

import {
    MESSAGE_COIN_COOLDOWN_MS,
    dailyStatus,
    validateBet,
    validateTransfer,
} from './economy.js';

// ── Schema ──
export function initEconomySchema(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS eco_users (
            guild_id      TEXT NOT NULL,
            user_id       TEXT NOT NULL,
            coins         INTEGER NOT NULL DEFAULT 0,
            total_earned  INTEGER NOT NULL DEFAULT 0,
            daily_streak  INTEGER NOT NULL DEFAULT 0,
            last_daily    INTEGER,
            last_msg_coin INTEGER,
            games_played  INTEGER NOT NULL DEFAULT 0,
            games_won     INTEGER NOT NULL DEFAULT 0,
            updated_at    INTEGER,
            PRIMARY KEY (guild_id, user_id)
        );

        CREATE TABLE IF NOT EXISTS eco_shop (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            guild_id    TEXT NOT NULL,
            name        TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            role_id     TEXT,
            price       INTEGER NOT NULL,
            created_at  INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS eco_tx (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            guild_id   TEXT NOT NULL,
            user_id    TEXT NOT NULL,
            amount     INTEGER NOT NULL,
            type       TEXT NOT NULL,
            note       TEXT NOT NULL DEFAULT '',
            created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_eco_top ON eco_users (guild_id, coins DESC);
        CREATE INDEX IF NOT EXISTS idx_eco_shop ON eco_shop (guild_id);
        CREATE INDEX IF NOT EXISTS idx_eco_tx_user ON eco_tx (guild_id, user_id, created_at DESC);
    `);
}

function emptyAccount(guildId, userId) {
    return {
        guild_id: guildId,
        user_id: userId,
        coins: 0,
        total_earned: 0,
        daily_streak: 0,
        last_daily: null,
        last_msg_coin: null,
        games_played: 0,
        games_won: 0,
        updated_at: null,
    };
}

// ── الحسابات ──
export function getAccount(db, guildId, userId) {
    const row = db.prepare(`
        SELECT guild_id, user_id, coins, total_earned, daily_streak, last_daily,
               last_msg_coin, games_played, games_won, updated_at
        FROM eco_users WHERE guild_id = ? AND user_id = ?
    `).get(guildId, userId);
    return row ?? emptyAccount(guildId, userId);
}

function ensureAccount(db, guildId, userId) {
    db.prepare(`
        INSERT INTO eco_users (guild_id, user_id) VALUES (?, ?)
        ON CONFLICT(guild_id, user_id) DO NOTHING
    `).run(guildId, userId);
}

function recordTx(db, guildId, userId, amount, type, note, nowMs) {
    db.prepare(`
        INSERT INTO eco_tx (guild_id, user_id, amount, type, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
    `).run(guildId, userId, amount, type, String(note ?? '').slice(0, 200), nowMs);
}

// إضافة/خصم نقاط (delta ممكن يكون سالب) — بترجع الحساب بعد التحديث
export function addCoins(db, guildId, userId, delta, { type = 'adjust', note = '', nowMs = Date.now() } = {}) {
    const d = Math.trunc(Number(delta) || 0);
    if (!guildId || !userId || d === 0) return getAccount(db, guildId, userId);
    ensureAccount(db, guildId, userId);
    const tx = db.transaction(() => {
        const before = getAccount(db, guildId, userId);
        if (d < 0 && before.coins + d < 0) return before; // ممنوع الرصيد بالسالب
        const earned = d > 0 ? d : 0;
        db.prepare(`
            UPDATE eco_users
            SET coins = coins + ?, total_earned = total_earned + ?, updated_at = ?
            WHERE guild_id = ? AND user_id = ?
        `).run(d, earned, nowMs, guildId, userId);
        recordTx(db, guildId, userId, d, type, note, nowMs);
        return getAccount(db, guildId, userId);
    });
    return tx();
}

// ── نقاط الرسائل (بمهلة 30 ثانية) ──
export function awardMessageCoins(db, guildId, userId, gain, nowMs = Date.now()) {
    const g = Math.trunc(Number(gain) || 0);
    if (!guildId || !userId || g <= 0) return { gained: 0, balance: getAccount(db, guildId, userId).coins };

    ensureAccount(db, guildId, userId);
    const acc = getAccount(db, guildId, userId);
    if (acc.last_msg_coin && nowMs - acc.last_msg_coin < MESSAGE_COIN_COOLDOWN_MS) {
        return { gained: 0, balance: acc.coins };
    }

    const tx = db.transaction(() => {
        const before = getAccount(db, guildId, userId);
        db.prepare(`
            UPDATE eco_users
            SET coins = coins + ?, total_earned = total_earned + ?, last_msg_coin = ?, updated_at = ?
            WHERE guild_id = ? AND user_id = ?
        `).run(g, g, nowMs, nowMs, guildId, userId);
        recordTx(db, guildId, userId, g, 'message', '', nowMs);
        return getAccount(db, guildId, userId);
    });
    const after = tx();
    return { gained: g, balance: after.coins };
}

// ── اليومية ──
export function dailyPreview(db, guildId, userId, nowMs = Date.now()) {
    const acc = getAccount(db, guildId, userId);
    return dailyStatus({ nowMs, lastDailyMs: acc.last_daily, streak: acc.daily_streak });
}

export function claimDaily(db, guildId, userId, nowMs = Date.now()) {
    if (!guildId || !userId) return { claimed: false, amount: 0, streak: 0, nextAt: 0 };
    ensureAccount(db, guildId, userId);
    const acc = getAccount(db, guildId, userId);
    const status = dailyStatus({ nowMs, lastDailyMs: acc.last_daily, streak: acc.daily_streak });
    if (!status.canClaim) {
        return { claimed: false, amount: 0, streak: status.streak, nextAt: status.nextAt };
    }

    const tx = db.transaction(() => {
        db.prepare(`
            UPDATE eco_users
            SET coins = coins + ?, total_earned = total_earned + ?,
                daily_streak = ?, last_daily = ?, updated_at = ?
            WHERE guild_id = ? AND user_id = ?
        `).run(status.amount, status.amount, status.streak, nowMs, nowMs, guildId, userId);
        recordTx(db, guildId, userId, status.amount, 'daily', `streak ${status.streak}`, nowMs);
        return getAccount(db, guildId, userId);
    });
    const after = tx();
    return { claimed: true, amount: status.amount, streak: status.streak, nextAt: status.nextAt, balance: after.coins };
}

// ── التحويل بين عضوين ──
export function transferCoins(db, guildId, fromId, toId, amount, nowMs = Date.now()) {
    if (!guildId || !fromId || !toId) return { ok: false, error: 'بيانات ناقصة.' };
    if (fromId === toId) return { ok: false, error: 'مش هتقدر تحوّل لنفسك.' };
    const a = Math.trunc(Number(amount) || 0);
    const from = getAccount(db, guildId, fromId);
    const check = validateTransfer(from.coins, a);
    if (!check.ok) return check;

    ensureAccount(db, guildId, toId);
    const tx = db.transaction(() => {
        db.prepare(`
            UPDATE eco_users SET coins = coins - ?, updated_at = ?
            WHERE guild_id = ? AND user_id = ? AND coins >= ?
        `).run(a, nowMs, guildId, fromId, a);
        db.prepare(`
            UPDATE eco_users SET coins = coins + ?, total_earned = total_earned + ?, updated_at = ?
            WHERE guild_id = ? AND user_id = ?
        `).run(a, a, nowMs, guildId, toId);
        recordTx(db, guildId, fromId, -a, 'transfer-out', toId, nowMs);
        recordTx(db, guildId, toId, a, 'transfer-in', fromId, nowMs);
    });
    tx();
    return { ok: true, amount: a, balance: getAccount(db, guildId, fromId).coins };
}

// ── المتجر ──
export function listShop(db, guildId) {
    return db.prepare(`
        SELECT id, guild_id, name, description, role_id, price, created_at
        FROM eco_shop WHERE guild_id = ? ORDER BY price ASC, id ASC
    `).all(guildId);
}

export function getShopItem(db, guildId, id) {
    return db.prepare(`
        SELECT id, guild_id, name, description, role_id, price, created_at
        FROM eco_shop WHERE guild_id = ? AND id = ?
    `).get(guildId, Number(id)) ?? null;
}

export function addShopItem(db, guildId, { name, price, roleId = null, description = '', nowMs = Date.now() } = {}) {
    const cleanName = String(name ?? '').trim().slice(0, 60);
    const cleanPrice = Math.trunc(Number(price) || 0);
    if (!guildId) return { ok: false, error: 'السيرفر غير معروف.' };
    if (!cleanName) return { ok: false, error: 'اسم المنتج مطلوب.' };
    if (!Number.isInteger(cleanPrice) || cleanPrice <= 0) return { ok: false, error: 'السعر لازم يكون رقم صحيح أكبر من صفر.' };

    const info = db.prepare(`
        INSERT INTO eco_shop (guild_id, name, description, role_id, price, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
    `).run(guildId, cleanName, String(description ?? '').trim().slice(0, 120), roleId ? String(roleId) : null, cleanPrice, nowMs);
    return { ok: true, id: Number(info.lastInsertRowid) };
}

export function removeShopItem(db, guildId, id) {
    const info = db.prepare('DELETE FROM eco_shop WHERE guild_id = ? AND id = ?').run(guildId, Number(id));
    return { ok: info.changes > 0 };
}

// شراء منتج: خصم النقاط فقط (إسناد الرتبة مسؤولية الـcog — لو فشل بيعمل استرجاع)
export function buyShopItem(db, guildId, userId, itemId, nowMs = Date.now()) {
    const item = getShopItem(db, guildId, itemId);
    if (!item) return { ok: false, error: 'المنتج مش موجود — اتأكد من رقمه من المتجر.' };

    const acc = getAccount(db, guildId, userId);
    if (acc.coins < item.price) {
        return { ok: false, error: `رصيدك مش كفاية — المنتج بـ ${item.price} ${'🪙'} ومعاك ${acc.coins} 🪙.` };
    }

    ensureAccount(db, guildId, userId);
    const tx = db.transaction(() => {
        db.prepare(`
            UPDATE eco_users SET coins = coins - ?, updated_at = ?
            WHERE guild_id = ? AND user_id = ? AND coins >= ?
        `).run(item.price, nowMs, guildId, userId, item.price);
        recordTx(db, guildId, userId, -item.price, 'purchase', `item ${item.id}`, nowMs);
        return getAccount(db, guildId, userId);
    });
    const after = tx();
    return { ok: true, item, balance: after.coins };
}

// ── الألعاب ──
export function gambleCoinflip(db, guildId, userId, bet, choice, flipResult, nowMs = Date.now()) {
    const acc = getAccount(db, guildId, userId);
    const check = validateBet(acc.coins, bet);
    if (!check.ok) return check;
    const b = Math.trunc(Number(bet));

    const result = resolveCoinflipSafe(choice, flipResult);
    if (!result.ok) return result;

    ensureAccount(db, guildId, userId);
    const payout = result.won ? b * 2 : 0;
    const tx = db.transaction(() => {
        db.prepare(`
            UPDATE eco_users
            SET coins = coins - ?, games_played = games_played + ?, games_won = games_won + ?, updated_at = ?
            WHERE guild_id = ? AND user_id = ? AND coins >= ?
        `).run(b, 1, result.won ? 1 : 0, nowMs, guildId, userId, b);
        recordTx(db, guildId, userId, -b, 'bet', result.choice, nowMs);
        if (payout > 0) {
            db.prepare(`
                UPDATE eco_users SET coins = coins + ?, total_earned = total_earned + ?, updated_at = ?
                WHERE guild_id = ? AND user_id = ?
            `).run(payout, payout, nowMs, guildId, userId);
            recordTx(db, guildId, userId, payout, 'bet-win', result.flip, nowMs);
        }
        return getAccount(db, guildId, userId);
    });
    const after = tx();
    return { ok: true, won: result.won, flip: result.flip, bet: b, payout, balance: after.coins };
}

// ── المتصدرين والرتبة ──
export function getTopBalances(db, guildId, limit = 10) {
    return db.prepare(`
        SELECT user_id, coins, total_earned, games_won
        FROM eco_users WHERE guild_id = ? AND coins > 0
        ORDER BY coins DESC, user_id ASC LIMIT ?
    `).all(guildId, Math.max(1, Math.trunc(limit)));
}

export function getCoinRank(db, guildId, userId) {
    const row = getAccount(db, guildId, userId);
    if (row.coins <= 0) return null;
    const ahead = db.prepare(`
        SELECT COUNT(*) AS c FROM eco_users
        WHERE guild_id = ? AND coins > ?
    `).get(guildId, row.coins).c;
    return ahead + 1;
}

// ── سجل العمليات (للاختبارات والتشخيص) ──
export function listTransactions(db, guildId, userId, limit = 20) {
    return db.prepare(`
        SELECT id, guild_id, user_id, amount, type, note, created_at
        FROM eco_tx WHERE guild_id = ? AND user_id = ?
        ORDER BY id DESC LIMIT ?
    `).all(guildId, userId, Math.max(1, Math.trunc(limit)));
}

function resolveCoinflipSafe(choice, flipResult) {
    const s = String(choice ?? '').trim().toLowerCase();
    const f = String(flipResult ?? '').trim().toLowerCase();
    const map = (v) => {
        if (['heads', 'head', 'h', 'شعار', 'صورة', 'وجه'].includes(v)) return 'heads';
        if (['tails', 'tail', 't', 'كتابة', 'رقم', 'ظهر'].includes(v)) return 'tails';
        return null;
    };
    const mine = map(s);
    const flip = map(f);
    if (!mine) return { ok: false, error: 'الاختيار لازم يكون heads أو tails.' };
    if (!flip) return { ok: false, error: 'نتيجة العملة غير معروفة.' };
    return { ok: true, won: mine === flip, choice: mine, flip };
}
