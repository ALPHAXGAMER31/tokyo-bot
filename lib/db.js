// ═══════════════════════════════════════════════════════════════
//  🗄️  lib/db.js — إغلاق نظيف لكل قواعد البيانات المفتوحة عبر openDb
//
//  openDb (lib/db-common.js) بيسجّل كل مقبض غير readonly في
//  liveHandles — هنا بنقضم الـWAL في قاعدة البيانات الرئيسية
//  قبل الإغلاق (يمنع تضخم ملفات -wal) وبعدين نقفل كل مقبض.
// ═══════════════════════════════════════════════════════════════
import { liveHandles } from './db-common.js';

export function closeAll() {
    for (const db of [...liveHandles]) {
        try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* مقفولة/مغلقة بالفعل — نتجاوز */ }
        try { db.close(); } catch { /* مقفولة بالفعل — نتجاوز */ }
        liveHandles.delete(db);
    }
}
