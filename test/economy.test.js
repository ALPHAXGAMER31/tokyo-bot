// ═══════════════════════════════════════════════════════════════
//  💰 Economy tests — pure logic (lib/economy.js) + DB (lib/economy-db.js)
//                      + hub wiring (lib/hub.js)
// ═══════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
    coinGainForMessage,
    dailyStatus,
    validateBet,
    validateTransfer,
    normalizeCoinSide,
    resolveCoinflip,
    formatCoins,
    DAILY_BASE,
    DAILY_COOLDOWN_MS,
    MESSAGE_COIN_COOLDOWN_MS,
    BET_MIN,
    BET_MAX,
} from '../lib/economy.js';
import {
    initEconomySchema,
    getAccount,
    addCoins,
    awardMessageCoins,
    dailyPreview,
    claimDaily,
    transferCoins,
    listShop,
    getShopItem,
    addShopItem,
    removeShopItem,
    buyShopItem,
    gambleCoinflip,
    getTopBalances,
    getCoinRank,
    listTransactions,
} from '../lib/economy-db.js';
import {
    HUB_ACTIONS,
    PANELS,
    MODALS,
    buildPanelMessage,
    readModal,
} from '../lib/hub.js';

function freshDb() {
    const db = new Database(':memory:');
    initEconomySchema(db);
    return db;
}

const idsOf = (payload) => payload.components
    .flatMap(row => row.toJSON().components.map(b => b.custom_id));

// ── 1) pure logic ──

test('coinGainForMessage: short=0, then 1..3 by length', () => {
    assert.equal(coinGainForMessage('hi'), 0);
    assert.equal(coinGainForMessage('    '), 0);
    assert.equal(coinGainForMessage('hello'), 1);
    assert.equal(coinGainForMessage('a'.repeat(19)), 1);
    assert.equal(coinGainForMessage('a'.repeat(20)), 2);
    assert.equal(coinGainForMessage('a'.repeat(60)), 3);
    assert.equal(coinGainForMessage(undefined), 0);
});

test('formatCoins adds thousands separators and currency', () => {
    assert.equal(formatCoins(0), '0 🪙');
    assert.equal(formatCoins(1234567), '1,234,567 🪙');
    assert.equal(formatCoins('bad'), '0 🪙');
});

test('dailyStatus: first claim, cooldown block, streak up, streak reset after 48h', () => {
    const now = 1_000_000_000_000;
    const first = dailyStatus({ nowMs: now, lastDailyMs: null, streak: 0 });
    assert.equal(first.canClaim, true);
    assert.equal(first.streak, 1);
    assert.equal(first.amount, DAILY_BASE);

    // بعد 12 ساعة → لسه في المهلة
    const blocked = dailyStatus({ nowMs: now + DAILY_COOLDOWN_MS / 2, lastDailyMs: now, streak: 1 });
    assert.equal(blocked.canClaim, false);
    assert.equal(blocked.nextAt, now + DAILY_COOLDOWN_MS);

    // بعد 25 ساعة → يستلم والسلسلة 2 (بونص 25)
    const second = dailyStatus({ nowMs: now + DAILY_COOLDOWN_MS + 3_600_000, lastDailyMs: now, streak: 1 });
    assert.equal(second.canClaim, true);
    assert.equal(second.streak, 2);
    assert.equal(second.amount, DAILY_BASE + 25);

    // بعد 72 ساعة → السلسلة تنقطع وتبدأ من 1
    const reset = dailyStatus({ nowMs: now + 3 * DAILY_COOLDOWN_MS, lastDailyMs: now, streak: 5 });
    assert.equal(reset.canClaim, true);
    assert.equal(reset.streak, 1);
    assert.equal(reset.amount, DAILY_BASE);
});

test('dailyStatus: streak bonus is capped', () => {
    const now = 2_000_000_000_000;
    const r = dailyStatus({ nowMs: now, lastDailyMs: now - DAILY_COOLDOWN_MS - 1000, streak: 50 });
    assert.equal(r.canClaim, true);
    assert.equal(r.streak, 51);
    assert.equal(r.amount, DAILY_BASE + 150);
});

test('validateBet: rejects bad numbers, below min, above max, and over balance', () => {
    assert.equal(validateBet(500, 100).ok, true);
    assert.equal(validateBet(500, 5).ok, false);
    assert.equal(validateBet(500, 999999).ok, false);
    assert.equal(validateBet(50, 100).ok, false);
    assert.equal(validateBet(500, 10.5).ok, false);
    assert.equal(validateBet(500, -10).ok, false);
    assert.equal(validateBet(0, BET_MIN).ok, false);
    assert.equal(validateBet(BET_MAX, BET_MAX).ok, true);
});

test('validateTransfer: rejects self-amount rules handled in db, bad amounts and insufficient balance', () => {
    assert.equal(validateTransfer(100, 50).ok, true);
    assert.equal(validateTransfer(100, 5).ok, false);
    assert.equal(validateTransfer(40, 50).ok, false);
    assert.equal(validateTransfer(100, 0).ok, false);
});

test('normalizeCoinSide + resolveCoinflip (English + Arabic aliases)', () => {
    assert.equal(normalizeCoinSide('Heads'), 'heads');
    assert.equal(normalizeCoinSide('شعار'), 'heads');
    assert.equal(normalizeCoinSide('tails'), 'tails');
    assert.equal(normalizeCoinSide('كتابة'), 'tails');
    assert.equal(normalizeCoinSide('nope'), null);
    assert.deepEqual(resolveCoinflip('heads', 'heads'), { ok: true, won: true, choice: 'heads', flip: 'heads' });
    assert.equal(resolveCoinflip('heads', 'tails').won, false);
    assert.equal(resolveCoinflip('???', 'heads').ok, false);
});

// ── 2) DB ──

test('initEconomySchema creates the expected tables', () => {
    const db = freshDb();
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(t => t.name);
    for (const t of ['eco_users', 'eco_shop', 'eco_tx']) assert.ok(tables.includes(t), t);
    db.close();
});

test('addCoins: credits, debits, never goes negative, logs transactions', () => {
    const db = freshDb();
    let acc = addCoins(db, 'g1', 'u1', 100, { type: 'grant' });
    assert.equal(acc.coins, 100);
    assert.equal(acc.total_earned, 100);

    acc = addCoins(db, 'g1', 'u1', -40, { type: 'spend' });
    assert.equal(acc.coins, 60);

    // خصم أكبر من الرصيد → مرفوض والرصيد زي ما هو
    acc = addCoins(db, 'g1', 'u1', -500, { type: 'spend' });
    assert.equal(acc.coins, 60);

    const tx = listTransactions(db, 'g1', 'u1');
    assert.ok(tx.length >= 2);
    assert.equal(tx[0].amount, -40);
    db.close();
});

test('awardMessageCoins: grants once then respects the cooldown', () => {
    const db = freshDb();
    const t0 = 1_700_000_000_000;
    const first = awardMessageCoins(db, 'g1', 'u1', 2, t0);
    assert.equal(first.gained, 2);
    assert.equal(first.balance, 2);

    const tooSoon = awardMessageCoins(db, 'g1', 'u1', 3, t0 + MESSAGE_COIN_COOLDOWN_MS - 1);
    assert.equal(tooSoon.gained, 0);
    assert.equal(tooSoon.balance, 2);

    const later = awardMessageCoins(db, 'g1', 'u1', 3, t0 + MESSAGE_COIN_COOLDOWN_MS);
    assert.equal(later.gained, 3);
    assert.equal(later.balance, 5);
    db.close();
});

test('claimDaily: once per 24h, streak increments, balance grows', () => {
    const db = freshDb();
    const t0 = 1_700_000_000_000;
    const d1 = claimDaily(db, 'g1', 'u1', t0);
    assert.equal(d1.claimed, true);
    assert.equal(d1.amount, DAILY_BASE);
    assert.equal(d1.streak, 1);
    assert.equal(d1.balance, DAILY_BASE);

    const again = claimDaily(db, 'g1', 'u1', t0 + 1000);
    assert.equal(again.claimed, false);
    assert.equal(again.nextAt, t0 + DAILY_COOLDOWN_MS);

    const t1 = t0 + DAILY_COOLDOWN_MS + 60_000;
    const d2 = claimDaily(db, 'g1', 'u1', t1);
    assert.equal(d2.claimed, true);
    assert.equal(d2.streak, 2);
    assert.equal(d2.amount, DAILY_BASE + 25);
    assert.equal(d2.balance, DAILY_BASE * 2 + 25);

    const preview = dailyPreview(db, 'g1', 'u1', t1 + 1000);
    assert.equal(preview.canClaim, false);
    db.close();
});

test('transferCoins: moves coins, blocks self/insufficient, keeps total', () => {
    const db = freshDb();
    addCoins(db, 'g1', 'a', 200, { type: 'grant' });

    const bad = transferCoins(db, 'g1', 'a', 'a', 50);
    assert.equal(bad.ok, false);

    const broke = transferCoins(db, 'g1', 'a', 'b', 500);
    assert.equal(broke.ok, false);
    assert.equal(getAccount(db, 'g1', 'a').coins, 200);

    const ok = transferCoins(db, 'g1', 'a', 'b', 75);
    assert.equal(ok.ok, true);
    assert.equal(ok.balance, 125);
    assert.equal(getAccount(db, 'g1', 'b').coins, 75);
    assert.equal(getAccount(db, 'g1', 'a').coins + getAccount(db, 'g1', 'b').coins, 200);
    db.close();
});

test('shop: add / list / remove / buy with balance check', () => {
    const db = freshDb();
    const added = addShopItem(db, 'g1', { name: 'VIP', price: 300, roleId: 'r1', description: 'رتبة VIP' });
    assert.equal(added.ok, true);
    const added2 = addShopItem(db, 'g1', { name: 'Bad', price: 0 });
    assert.equal(added2.ok, false);

    const items = listShop(db, 'g1');
    assert.equal(items.length, 1);
    assert.equal(items[0].name, 'VIP');

    // رصيد مش كفاية
    addCoins(db, 'g1', 'u1', 100, { type: 'grant' });
    const poor = buyShopItem(db, 'g1', 'u1', added.id);
    assert.equal(poor.ok, false);
    assert.equal(getAccount(db, 'g1', 'u1').coins, 100);

    // بعد ما الرصيد يكفي
    addCoins(db, 'g1', 'u1', 250, { type: 'grant' });
    const bought = buyShopItem(db, 'g1', 'u1', added.id);
    assert.equal(bought.ok, true);
    assert.equal(bought.balance, 50);
    assert.equal(getAccount(db, 'g1', 'u1').coins, 50);

    const removed = removeShopItem(db, 'g1', added.id);
    assert.equal(removed.ok, true);
    assert.equal(getShopItem(db, 'g1', added.id), null);
    db.close();
});

test('gambleCoinflip: win pays 2x, loss keeps stake, stats recorded', () => {
    const db = freshDb();
    addCoins(db, 'g1', 'u1', 1000, { type: 'grant' });

    const win = gambleCoinflip(db, 'g1', 'u1', 100, 'heads', 'heads');
    assert.equal(win.ok, true);
    assert.equal(win.won, true);
    assert.equal(win.payout, 200);
    assert.equal(win.balance, 1100); // -100 +200

    const lose = gambleCoinflip(db, 'g1', 'u1', 100, 'tails', 'heads');
    assert.equal(lose.ok, true);
    assert.equal(lose.won, false);
    assert.equal(lose.payout, 0);
    assert.equal(lose.balance, 1000);

    const acc = getAccount(db, 'g1', 'u1');
    assert.equal(acc.games_played, 2);
    assert.equal(acc.games_won, 1);

    const tooMuch = gambleCoinflip(db, 'g1', 'u1', 999999, 'heads', 'heads');
    assert.equal(tooMuch.ok, false);
    const badChoice = gambleCoinflip(db, 'g1', 'u1', 50, 'banana', 'heads');
    assert.equal(badChoice.ok, false);
    assert.equal(getAccount(db, 'g1', 'u1').coins, 1000);
    db.close();
});

test('getTopBalances + getCoinRank order by coins desc', () => {
    const db = freshDb();
    addCoins(db, 'g1', 'a', 50, { type: 'grant' });
    addCoins(db, 'g1', 'b', 300, { type: 'grant' });
    addCoins(db, 'g1', 'c', 150, { type: 'grant' });
    addCoins(db, 'g2', 'z', 9999, { type: 'grant' }); // سيرفر تاني — مستبعد

    const top = getTopBalances(db, 'g1', 10);
    assert.deepEqual(top.map(r => r.user_id), ['b', 'c', 'a']);
    assert.equal(getCoinRank(db, 'g1', 'b'), 1);
    assert.equal(getCoinRank(db, 'g1', 'c'), 2);
    assert.equal(getCoinRank(db, 'g1', 'a'), 3);
    assert.equal(getCoinRank(db, 'g1', 'nobody'), null);
    db.close();
});

// ── 3) hub wiring ──

test('economy hub actions, panels and modals are wired', () => {
    for (const key of ['eco', 'eco-balance', 'eco-daily', 'eco-pay', 'eco-shop', 'eco-buy', 'eco-flip', 'eco-top']) {
        assert.ok(HUB_ACTIONS[key], key);
        assert.equal(HUB_ACTIONS[key].scope, 'public', key);
    }
    for (const key of ['admin-economy', 'eco-shop-add', 'eco-shop-remove', 'eco-give']) {
        assert.ok(HUB_ACTIONS[key], key);
        assert.equal(HUB_ACTIONS[key].scope, 'admin', key);
    }
    assert.equal(HUB_ACTIONS.eco.kind, 'nav');
    assert.equal(HUB_ACTIONS.eco.target, 'public_economy');
    assert.equal(HUB_ACTIONS['eco-flip'].target, 'eco-coinflip');

    const pub = buildPanelMessage('public_economy', { mediaEnabled: false });
    assert.deepEqual(idsOf(pub), [
        'at:public:back',
        'at:public:eco-balance',
        'at:public:eco-daily',
        'at:public:eco-pay',
        'at:public:eco-shop',
        'at:public:eco-buy',
        'at:public:eco-flip',
        'at:public:eco-top',
    ]);

    const adm = buildPanelMessage('admin_economy', { ownerIs: true });
    assert.deepEqual(idsOf(adm), [
        'at:admin:back',
        'at:admin:eco-shop-add',
        'at:admin:eco-shop-remove',
        'at:admin:eco-give',
    ]);

    for (const [name, cmd] of [
        ['eco-pay', 'eco-pay'],
        ['eco-buy', 'eco-buy'],
        ['eco-coinflip', 'eco-coinflip'],
        ['eco-shop-add', 'eco-shop-add'],
        ['eco-shop-remove', 'eco-shop-remove'],
        ['eco-give', 'eco-give'],
    ]) {
        assert.ok(MODALS[name], name);
        assert.equal(MODALS[name].command, cmd);
    }
    assert.ok(PANELS.public_economy);
    assert.ok(PANELS.admin_economy);
});

test('readModal validates economy modal numbers (int rules)', () => {
    const fieldsOf = (values) => ({ getTextInputValue: (k) => values[k] ?? '' });

    const ok = readModal('eco-coinflip', fieldsOf({ amount: '100', choice: 'heads' }));
    assert.equal(ok.name, 'eco-coinflip');
    assert.deepEqual(ok.options, { amount: 100, choice: 'heads' });

    assert.throws(() => readModal('eco-coinflip', fieldsOf({ amount: '5', choice: 'heads' })), /بين/);
    assert.throws(() => readModal('eco-coinflip', fieldsOf({ amount: 'abc', choice: 'heads' })), /رقم صحيح/);

    const pay = readModal('eco-pay', fieldsOf({ user: '<@123456789012345678>', amount: '25' }));
    assert.deepEqual(pay.resolveUser, ['user']);
    assert.equal(pay.options.amount, 25);

    const give = readModal('eco-give', fieldsOf({ user: '123456789012345678', amount: '-50' }));
    assert.equal(give.options.amount, -50);
});
