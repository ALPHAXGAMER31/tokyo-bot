// ═══════════════════════════════════════════════════════════════
//  🗄️  lib/legacy-db.js — دمج النسخ القديمة من جذر المشروع (اختياري)
//
//  يستخدمه scripts/migrate-legacy-db.js — والاختبارات.
//  القواعد:
//   - الدمج داخل transaction واحدة + INSERT OR IGNORE
//     (صفوف مجلد البيانات هي الغالبة — ما بيتكتبش فوقها)
//   - مقارنة schema قبل الدمج (sqlite_master.sql منمّط) — أي اختلاف = رفض
//   - مفيش أي حذف للنسخ القديمة — الباك أب مسؤولية السكربت قبل الدمج
// ═══════════════════════════════════════════════════════════════

import { openDb } from './db-common.js';
import { resolve } from 'node:path';

// ── قائمة الجداول (بدون الجداول الداخلية بتاعة sqlite) ──
export function listTables(db, scope = 'main') {
    return db.prepare(
        `SELECT name FROM ${scope}.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
    ).all().map((r) => r.name);
}

// ── عدد الصفوف لكل جدول ──
export function tableRowCounts(db, scope = 'main') {
    const rows = {};
    for (const name of listTables(db, scope)) {
        const safe = name.replace(/"/g, '""');
        rows[name] = db.prepare(`SELECT COUNT(*) AS c FROM ${scope}."${safe}"`).get().c;
    }
    return rows;
}

// ── وصف ملف DB من غير أي تعديل (readonly) ──
export function describeDatabase(filePath) {
    const db = openDb(filePath, { readonly: true, fileMustExist: true });
    try {
        return { tables: listTables(db), rows: tableRowCounts(db) };
    } finally {
        db.close();
    }
}

// ── منمّط تعريف الجدول عشان المقارنة متتأثرش بمسافات/حروف كبيرة ──
function normalizeSchemaSql(sql) {
    return String(sql ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/;$/, '')
        .toLowerCase();
}

function tablesWithSql(db, scope) {
    const rows = db.prepare(
        `SELECT name, sql FROM ${scope}.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`
    ).all();
    return new Map(rows.map((r) => [r.name, r.sql]));
}

// ── فروقات الـschema بين الهدف (main) والنسخة المرفقة (alias) ──
function schemaIssues(targetDb, legacyAlias) {
    const target = tablesWithSql(targetDb, 'main');
    const legacy = tablesWithSql(targetDb, legacyAlias);
    const issues = [];
    const names = [...new Set([...target.keys(), ...legacy.keys()])].sort();
    for (const name of names) {
        if (!target.has(name)) {
            issues.push(`جدول "${name}" موجود في النسخة القديمة ومش موجود في مجلد البيانات`);
        } else if (!legacy.has(name)) {
            issues.push(`جدول "${name}" موجود في مجلد البيانات ومش موجود في النسخة القديمة`);
        } else if (normalizeSchemaSql(target.get(name)) !== normalizeSchemaSql(legacy.get(name))) {
            issues.push(`جدول "${name}": تعريف الجدول مختلف بين النسختين`);
        }
    }
    return issues;
}

// ── فحص schema بين ملفين (readonly — يُستخدم في الـdry-run) ──
export function schemaIssuesForFiles(targetPath, legacyPath) {
    const legacyAbs = resolve(legacyPath);
    const target = openDb(targetPath, { readonly: true, fileMustExist: true });
    try {
        target.exec(`ATTACH DATABASE '${legacyAbs.replace(/'/g, "''")}' AS legacy_check`);
        try {
            return schemaIssues(target, 'legacy_check');
        } finally {
            target.exec('DETACH DATABASE legacy_check');
        }
    } finally {
        target.close();
    }
}

// ── تفريغ الـWAL للملف (عشان الباك أب يشمل آخر حاجة) ──
export function checkpointWal(filePath) {
    const db = openDb(filePath);
    try {
        db.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
        db.close();
    }
}

// ── الدمج الفعلي: legacy → target داخل transaction ──
//  بيرجع { tables: [{name, legacyRows, inserted}], inserted }
//  بيرفض أي تعارض schema قبل ما يفتح transaction (آمن).
export function mergeDatabases(targetPath, legacyPath) {
    const legacyAbs = resolve(legacyPath);
    const target = openDb(targetPath);
    try {
        target.pragma('foreign_keys = OFF');
        target.exec(`ATTACH DATABASE '${legacyAbs.replace(/'/g, "''")}' AS legacy_merge`);
        try {
            const issues = schemaIssues(target, 'legacy_merge');
            if (issues.length) {
                throw new Error(
                    `تعارض schema بين النسختين — الدمج مرفوض (آمن). التفاصيل: ${issues.join(' | ')}`
                );
            }

            const results = target.transaction(() => {
                const out = [];
                for (const name of listTables(target, 'legacy_merge')) {
                    const safe = name.replace(/"/g, '""');
                    const legacyRows = target
                        .prepare(`SELECT COUNT(*) AS c FROM legacy_merge."${safe}"`).get().c;
                    const info = target
                        .prepare(
                            `INSERT OR IGNORE INTO main."${safe}" SELECT * FROM legacy_merge."${safe}"`
                        )
                        .run();
                    out.push({ name, legacyRows, inserted: info.changes });
                }
                return out;
            })();

            return { tables: results, inserted: results.reduce((a, t) => a + t.inserted, 0) };
        } finally {
            target.exec('DETACH DATABASE legacy_merge');
            target.pragma('foreign_keys = ON');
        }
    } finally {
        target.close();
    }
}
