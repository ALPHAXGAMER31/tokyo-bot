// ═══════════════════════════════════════════════════════════════
//  🧹 at-security-purge.mjs — أداه يدوية لتنقية قواعد البيانات
//
//  بند 41: حذف السجلات الأقدم من 90 يوم من كل ملفات .db في data/
//
//  الاستخدام:
//    node scripts/at-security-purge.mjs          → وضع فحص (report فقط)
//    node scripts/at-security-purge.mjs --purge  → حذف فعلي
// ═══════════════════════════════════════════════════════════════

import Database from 'better-sqlite3';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ensureDataDir } from '../lib/data-dir.js';

const dataDir = ensureDataDir();
const DAYS = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 90);
const DO_PURGE = process.argv.includes('--purge');

console.log(`🗂️  فحص ${dataDir} — السجلات الأقدم من ${DAYS} يوم${DO_PURGE ? ' (حذف فعلي)' : ' (فحص فقط)'}`);

let grandTotal = 0;
for (const file of readdirSync(dataDir)) {
    if (!file.endsWith('.db') || file.endsWith('-wal') || file.endsWith('-shm')) continue;
    const full = join(dataDir, file);
    try {
        const db = new Database(full);
        db.pragma('journal_mode = WAL');
        const tables = db.prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        ).all().map((r) => r.name);
        let fileTotal = 0;
        for (const table of tables) {
            try {
                const cols = db.prepare(`PRAGMA table_info("${table}")`).all().map((c) => c.name);
                if (!cols.includes('created_at')) continue;
                const total = db.prepare(`SELECT COUNT(*) c FROM "${table}"`).get().c;
                if (!total) continue;
                const cutoff = `datetime('now', '-${DAYS} days')`;
                if (DO_PURGE) {
                    const { changes } = db.prepare(
                        `DELETE FROM "${table}" WHERE datetime(created_at) < ${cutoff}`
                    ).run();
                    fileTotal += changes;
                } else {
                    const old = db.prepare(
                        `SELECT COUNT(*) c FROM "${table}" WHERE datetime(created_at) < ${cutoff}`
                    ).get().c;
                    fileTotal += old;
                }
            } catch { /* نتجاوز الجداول اللي عمرها ما يتصلحش */ }
        }
        db.close();
        if (fileTotal > 0 || !DO_PURGE) {
            console.log(`  • ${file.padEnd(24)} ${DO_PURGE ? 'حذف' : 'قديم'}: ${fileTotal} صف`);
        }
        grandTotal += fileTotal;
    } catch (err) {
        console.log(`  • ${file}: SKIP (${err.message})`);
    }
}

console.log(DO_PURGE
    ? `✅ اتحذف ${grandTotal} صف إجمالاً.`
    : `🔎 ${grandTotal} صف هيتحذفوا. شغّل بـ --purge عشان التنظيف الفعلي.`);