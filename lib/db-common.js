// ═══════════════════════════════════════════════════════════════
//  🗄️  lib/db-common.js — وحدة فتح/فحص قواعد البيانات الموحدة
//
//  - openDb: يفتح أي SQLite بإعدادات أداء (WAL + mmap + temp_store=MEMORY)
//  - dbIntegrityCheck: فحص سلامة سريع (readonly)
//  - projectDataDir/listDbFiles/dbFileCount: أدوات مسار البيانات
// ═══════════════════════════════════════════════════════════════

import Database from 'better-sqlite3';
import { readdirSync, statSync } from 'node:fs';
import { resolveDataDir } from './data-dir.js';

export const liveHandles = new Set();

export function openDb(filePath, options = {}) {
    const { readonly = false, fileMustExist = false } = options;
    const dbArgs = readonly || fileMustExist ? { readonly, fileMustExist } : undefined;
    const db = new Database(filePath, dbArgs);
    if (!readonly) {
        liveHandles.add(db);
        try { db.pragma('journal_mode = WAL'); } catch { /* ignore */ }
        try { db.pragma('busy_timeout = 5000'); } catch { /* ignore */ }
        try { db.pragma('synchronous = NORMAL'); } catch { /* ignore */ }
        try { db.pragma('cache_size = 10000'); } catch { /* ignore */ }
        try { db.pragma('temp_store = MEMORY'); } catch { /* ignore */ }
        try { db.pragma('mmap_size = 67108864'); } catch { /* ignore */ }
    }
    return db;
}

export function projectDataDir(projectRoot) {
    return resolveDataDir(projectRoot);
}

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

export function dbIntegrityCheck(filePath) {
    let db;
    try {
        db = new Database(filePath, { readonly: true });
        const result = db.pragma('integrity_check', { simple: true });
        return { ok: result === 'ok', result };
    } catch (err) {
        return { ok: false, result: err.message };
    } finally {
        try { db?.close(); } catch { /* ignore */ }
    }
}
