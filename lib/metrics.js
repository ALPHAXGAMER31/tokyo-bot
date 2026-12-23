// ═══════════════════════════════════════════════════════════════
//  📊 lib/metrics.js — عدادات خفيفة للاستخدام في التقارير اليومية
// ═══════════════════════════════════════════════════════════════

const _counters = new Map(); // guildId -> { name: number }

function bucket(guildId) {
    const key = String(guildId ?? 'global');
    if (!_counters.has(key)) _counters.set(key, {});
    return _counters.get(key);
}

export function incrementMetric(name, guildId = 'global', amount = 1) {
    const n = Number(amount);
    if (!Number.isFinite(n)) return;
    const b = bucket(guildId);
    b[name] = (b[name] ?? 0) + n;
    if (guildId !== 'global') {
        const g = bucket('global');
        g[name] = (g[name] ?? 0) + n;
    }
}

export function getMetric(name, guildId = 'global') {
    return bucket(guildId)[name] ?? 0;
}

export function getMetrics(guildId = 'global') {
    return { ...bucket(guildId) };
}

export function resetMetrics(guildId = null) {
    if (guildId == null) _counters.clear();
    else _counters.delete(String(guildId));
}

export function getAllGuildMetrics() {
    const out = {};
    for (const [k, v] of _counters) out[k] = { ...v };
    return out;
}
