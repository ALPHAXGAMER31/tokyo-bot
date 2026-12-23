// ═══════════════════════════════════════════════════════════════
//  🗄️  lib/db-common.js — وحدة فتح/فحص قواعد البيانات الموحدة
//
//  - openDb: يفتح أي SQLite بإعدادات أداء (WAL + busy_timeout + NORMAL)
//  - dbIntegrityCheck: فحص سلامة سريع (readonly)
//  - projectDataDir/listDbFiles/dbFileCount: أدوات مسار البيانات
// ═══════════════════════════════════════════════════════════════

import Database from 'better-sqlite3';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { resolveDataDir } from './data-dir.js';

// ── سجل المقابض المفتوحة (يُستخدم للإغلاق النظيف عند الإطفاء) ──
//  closeAll() في lib/db.js بيقفلهم كلهم — بس المقابض غير الـreadonly
//  هي نفسها اللي بتضلل الـWAL مفتوح لو ماقفلتش صراحةً
export const liveHandles = new Set();

// ── فتح قاعدة بيانات بإعدادات أداء موحّدة ──
export function openDb(filePath, options = {}) {
    const { readonly = false, fileMustExist = false } = options;
    const dbArgs = readonly || fileMustExist ? { readonly, fileMustExist } : undefined;
    const db = new Database(filePath, dbArgs);
    if (!readonly) {
        liveHandles.add(db);
        // WAL = كتابة أسرع وقراءة متوازية؛ busy_timeout = انتظار بدل فشل SQLITE_BUSY
        try { db.pragma('journal_mode = WAL'); } catch { /* غير مدعوم — نتجاوز */ }
        try { db.pragma('busy_timeout = 5000'); } catch { /* نتجاوز */ }
        try { db.pragma('synchronous = NORMAL'); } catch { /* نتجاوز */ }
        try { db.pragma('cache_size = 10000'); } catch { /* نتجاوز */ }
    }
    return db;
}

// ── مسار مجلد البيانات — المنطق الرسمي في lib/data-dir.js ──
export function projectDataDir(projectRoot) {
    return resolveDataDir(projectRoot);
}

// ── قائمة ملفات .db (من غير الوالشات) ──
export function listDbFiles(dataDirPath) {
    try {
        return readdirSync(dataDirPath)
            .filter((f) => f.endsWith('.db') && !f.endsWith('-wal') && !f.endsWith('-shm'))
            .sort();
    } catch {
        return [];
    }
}

export function dbFileCount(dataDirPath) {
    return listDbFiles(dataDirPath).length;
}

export function dbFileSizeKB(filePath) {
    try {
        return Math.round(statSync(filePath).size / 1024);
    } catch {
        return 0;
    }
}

// ── فحص سلامة سريع (readonly) ──
export function dbIntegrityCheck(filePath) {
    let db;
    try {
        db = new Database(filePath, { readonly: true });
        const result = db.pragma('integrity_check', { simple: true });
        return { ok: result === 'ok', result };
    } catch (err) {
        return { ok: false, result: err.message };
    } finally {
        try { db?.close(); } catch { /* نتجاوز */ }
    }
}