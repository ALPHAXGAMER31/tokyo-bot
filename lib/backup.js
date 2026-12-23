// ═══════════════════════════════════════════════════════════════
//  📦  Backup Manager — DB snapshots, rotation, scheduling
//
//   - ensureBackupDir        create a backup dir if missing
//   - buildBackupFilename    {dbName}-{UTC ISO timestamp}.bak
//   - sanitizeArchiveName    strip path separators
//   - captureSqliteSnapshot  safe hot snapshot via VACUUM INTO
//   - packBackupBundle       write the .bak + a .sha256 sidecar
//                            sidecar JSON holds the manifest
//                            (dbName, originalBytes, sha256, files)
//   - verifyBundle           re-read .bak + sidecar, confirm sha
//   - sha256File             hash a file
//   - isLikelyCorruptBackup  magic-byte sniff
//   - listBackups            sorted newest-first
//   - pruneOldBackups        keep only the newest N
//
//   The cog handles Discord delivery (sending the file to a
//   hidden admin channel) and wiring the schedule; this module
//   is pure filesystem + SQLite and is unit-tested without
//   Discord.
// ═══════════════════════════════════════════════════════════════

import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { stat as fstat, readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb } from './db-common.js';

const SQLITE_MAGIC = Buffer.from('SQLite format 3\0');
const MIN_VALID_BYTES = 32; // smaller than this is almost certainly truncated

// ── ensureBackupDir ──

export async function ensureBackupDir(dir) {
    if (!dir) throw new Error('ensureBackupDir: dir is required');
    if (!existsSync(dir)) {
        await mkdir(dir, { recursive: true });
    }
    return dir;
}

// ── buildBackupFilename ──

export function buildBackupFilename({ dbName, date = new Date() } = {}) {
    if (!dbName) throw new Error('buildBackupFilename: dbName is required');
    const iso = date.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/:/g, '-');
    return `${sanitizeArchiveName(dbName)}-${iso}.bak`;
}

// ── sanitizeArchiveName ──

export function sanitizeArchiveName(name) {
    return String(name ?? '').replace(/[\\/]/g, '_').replace(/^\.+/, '_');
}

// ── sha256File ──

export async function sha256File(filePath) {
    return new Promise((resolve, reject) => {
        const hash = createHash('sha256');
        const stream = createReadStream(filePath);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('end', () => resolve(hash.digest('hex')));
        stream.on('error', reject);
    });
}

// ── captureSqliteSnapshot ──
//
// Use SQLite's own `.backup` API for a consistent hot snapshot.
// better-sqlite3 v12 exposes it as an async method.

export async function captureSqliteSnapshot(sourcePath, { reason = 'manual' } = {}) {
    if (!sourcePath) throw new Error('captureSqliteSnapshot: sourcePath is required');
    if (!existsSync(sourcePath)) {
        const e = new Error(`captureSqliteSnapshot: source not found: ${sourcePath}`);
        e.code = 'ENOENT';
        throw e;
    }

    const tmpPath = join(
        tmpdir(),
        `at-bak-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.bak`,
    );

    const src = openDb(sourcePath, { readonly: true });
    try {
        await src.backup(tmpPath);
    } finally {
        src.close();
    }

    return {
        filePath: tmpPath,
        reason,
        createdAt: new Date(),
    };
}

// ── packBackupBundle ──
//
// Writes the snapshot to `archivePath` and emits a sidecar
// `<archivePath>.sha256` (JSON) with the manifest:
//   { dbName, originalBytes, sha256, files, reason, createdAt }
//
// Verification: re-hash the .bak and compare against the sidecar.

export async function packBackupBundle({
    snapshotPath,
    archivePath,
    dbName,
    reason = 'manual',
    extraFiles = [],
}) {
    if (!snapshotPath) throw new Error('packBackupBundle: snapshotPath is required');
    if (!archivePath) throw new Error('packBackupBundle: archivePath is required');
    if (!dbName)      throw new Error('packBackupBundle: dbName is required');

    const stat = await fstat(snapshotPath);
    const buf  = await readFile(snapshotPath);
    await writeFile(archivePath, buf);

    const sha256 = createHash('sha256').update(buf).digest('hex');
    const manifest = {
        dbName,
        originalBytes: stat.size,
        sha256,
        files: [
            { name: basename(archivePath), bytes: stat.size, sha256 },
            ...extraFiles,
        ],
        reason,
        createdAt: new Date().toISOString(),
    };

    const sidecarPath = `${archivePath}.sha256`;
    await writeFile(sidecarPath, JSON.stringify(manifest, null, 2), 'utf8');

    return {
        archivePath,
        sidecarPath,
        manifest,
        bytes: stat.size,
    };
}

// ── verifyBundle ──
//
// Reads the .bak + sidecar and confirms the bytes match. Returns
// `{ ok, manifest, archiveBytes, error? }`.

export async function verifyBundle(archivePath) {
    try {
        const stat = await fstat(archivePath);
        if (stat.size < MIN_VALID_BYTES) {
            return { ok: false, manifest: null, archiveBytes: stat.size, error: 'too_small' };
        }
        const sidecarPath = `${archivePath}.sha256`;
        const manifest = JSON.parse(await readFile(sidecarPath, 'utf8'));
        const actual = createHash('sha256')
            .update(await readFile(archivePath))
            .digest('hex');
        if (actual !== manifest.sha256) {
            return {
                ok: false,
                manifest,
                archiveBytes: stat.size,
                error: 'sha_mismatch',
                actualSha256: actual,
            };
        }
        return { ok: true, manifest, archiveBytes: stat.size };
    } catch (err) {
        return { ok: false, manifest: null, archiveBytes: 0, error: err.message };
    }
}

// ── isLikelyCorruptBackup ──
//
// Cheap header sniff so a truncated upload doesn't go unnoticed.

export function isLikelyCorruptBackup(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < MIN_VALID_BYTES) return true;
    // Either a sqlite header or the start of a gzip/zip header.
    const looksLikeSqlite = buf.subarray(0, SQLITE_MAGIC.length).equals(SQLITE_MAGIC);
    const looksLikeGzip   = buf[0] === 0x1f && buf[1] === 0x8b;
    const looksLikeZip    = buf[0] === 0x50 && buf[1] === 0x4b;
    return !(looksLikeSqlite || looksLikeGzip || looksLikeZip);
}

// ── listBackups ──

export async function listBackups(dir) {
    if (!dir) throw new Error('listBackups: dir is required');
    if (!existsSync(dir)) return [];
    const files = await readdir(dir);
    const items = [];
    for (const f of files) {
        if (!f.endsWith('.bak')) continue;
        const full = join(dir, f);
        const st = await fstat(full);
        items.push({
            name: f,
            path: full,
            size: st.size,
            createdAt: st.mtime,
        });
    }
    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return items;
}

// ── pruneOldBackups ──

export async function pruneOldBackups(dir, { keep = 7 } = {}) {
    if (!dir) throw new Error('pruneOldBackups: dir is required');
    const list = await listBackups(dir);
    if (list.length <= keep) return [];
    const toRemove = list.slice(keep);
    for (const item of toRemove) {
        try {
            await unlink(item.path);
            await unlink(`${item.path}.sha256`).catch(() => {});
        } catch {
            // best effort
        }
    }
    return toRemove.map(i => i.name);
}
