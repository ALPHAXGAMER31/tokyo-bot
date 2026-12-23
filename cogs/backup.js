// ══════════════════════════════════════════
//  cogs/backup.js
//  باك أب يومي على الخاص + /export + /import + /restore_last + /restart
//  Developed by iam.alpha, Founder of UltraCodeSpace Group
// ══════════════════════════════════════════

import {
    SlashCommandBuilder,
    PermissionFlagsBits,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
} from 'discord.js';
import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'fs';
import { join, dirname, relative } from 'path';
import { gzipSync, gunzipSync, brotliDecompressSync, brotliCompressSync, constants as zlibConstants } from 'zlib';
import { DATA_DIR, WELCOME_SETTINGS_NAME } from '../lib/data-dir.js';
import { createHash } from 'crypto';
import {
    ensureBackupDir,
    listBackups,
    pruneOldBackups,
    buildBackupFilename,
    captureSqliteSnapshot,
    packBackupBundle,
} from '../lib/backup.js';

// ── BASE = مجلد البيانات الموحّد (lib/data-dir.js) — نفس الدلالات في كل الأنحاء ──
const BASE = DATA_DIR;
const BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const FIRST_BACKUP_MS    = 2  * 60 * 1000;
const FRESH_STATE_SIZE_THRESHOLD = 100 * 1024; // 100KB — أقل من كده = "فاضي"

const MAGIC   = 'ARBS';           // AT-Bot Snapshot
const VERSION = 1;

// ── جمع ملفات الإعدادات (الداتابيز + welcome_settings.json) ──
function collectStateFiles() {
    const files = new Set();
    const scan = (dir) => {
        if (!existsSync(dir)) return;
        for (const f of readdirSync(dir)) {
            const p = join(dir, f);
            if (
                f.endsWith('.db')         ||
                f.endsWith('.sqlite')     ||
                f.endsWith('.db-wal')     ||
                f.endsWith('.db-shm')     ||
                f.endsWith('.sqlite-wal') ||
                f.endsWith('.sqlite-shm') ||
                f === WELCOME_SETTINGS_NAME
            ) {
                files.add(p);
            }
        }
    };
    scan(BASE);
    scan(join(BASE, 'data'));
    return [...files];
}

function exportNameFor(p) {
    return relative(BASE, p).split(/[\\/]/).join('__') + '.gz';
}

function isOwner(interaction) {
    return interaction.client.ownerIds?.has(interaction.user.id) ?? false;
}

// ── قياس حجم الـstate كاملاً (بايتات) ──
function totalStateBytes() {
    try {
        const files = collectStateFiles();
        return files.reduce((sum, p) => sum + (statSync(p).size ?? 0), 0);
    } catch { return 0; }
}

// ── هل البوت لسة عامل fresh start (ephemeral FS على Render)؟ ──
function isFreshStart() {
    return totalStateBytes() < FRESH_STATE_SIZE_THRESHOLD;
}

// ── إنشاء snapshot موحّد (single archive) ──
//
// binary format (little-endian):
//   header:  "ARBS" + uint8 version + uint8 reserved + uint16 reserved (4+1+1+2 = 8 bytes)
//   for each file:
//     uint16 path_len  + UTF-8 path bytes  + uint32 raw_len  + raw bytes
//   trailer: uint32 entry_count + uint32 sha256[:8] (as hex)
//
// كله مضغوط بـbrotli. الـoutput Buffer صغير وخفيف، يتبيعت كـattachment
// واحد (تحت 25MB بسهولة، والـdefault Discord attachment limit).

function buildSnapshot() {
    const files = collectStateFiles();
    if (!files.length) return null;

    const entries = [];
    for (const p of files) {
        const data = readFileSync(p);
        const rel  = relative(BASE, p).split(/[\\/]/).join('/');
        entries.push({ path: rel, data });
    }
    const sha = createHash('sha256').update(
        Buffer.concat(entries.flatMap(e => [
            Buffer.from(e.path, 'utf8'),
            e.data,
        ]))
    ).digest('hex');

    const chunks = [];
    // header
    chunks.push(Buffer.from(MAGIC, 'ascii'));
    chunks.push(Buffer.from([VERSION, 0, 0, 0]));

    // entries
    for (const e of entries) {
        const pathBuf = Buffer.from(e.path, 'utf8');
        const pathLen = Buffer.alloc(2);
        pathLen.writeUInt16LE(pathBuf.length, 0);
        const dataLen = Buffer.alloc(4);
        dataLen.writeUInt32LE(e.data.length, 0);
        chunks.push(pathLen, pathBuf, dataLen, e.data);
    }

    // trailer
    const count = Buffer.alloc(4);
    count.writeUInt32LE(entries.length, 0);
    const trailer = Buffer.from(sha.slice(0, 8), 'ascii'); // 8 chars hex
    chunks.push(count, trailer);

    const raw = Buffer.concat(chunks);
        return brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } });
    }

export function parseSnapshot(buf) {
    const raw = brotliDecompressSync(buf);
    const magic = raw.subarray(0, 4).toString('ascii');
    if (magic !== MAGIC) throw new Error('Snapshot magic mismatch');
    const version = raw[4];
    if (version !== VERSION) throw new Error(`Snapshot version ${version} not supported (we are ${VERSION})`);

    // اقرأ الـcount من الـtrailer أولاً عشان نعرف عدد entries
    const declaredCount = raw.readUInt32LE(raw.length - 12);

    let off = 8;
    const files = [];
    for (let i = 0; i < declaredCount; i++) {
        if (off + 2 + 4 > raw.length) throw new Error('Snapshot truncated');
        const pathLen = raw.readUInt16LE(off); off += 2;
        if (pathLen === 0 || off + pathLen > raw.length) throw new Error('Snapshot path block invalid');
        const path = raw.subarray(off, off + pathLen).toString('utf8'); off += pathLen;
        const dataLen = raw.readUInt32LE(off); off += 4;
        if (off + dataLen > raw.length) throw new Error('Snapshot data block truncated');
        const data = Buffer.from(raw.subarray(off, off + dataLen)); off += dataLen;
        files.push({ path, data });
    }

    return {
        files,
        sha8:     raw.subarray(raw.length - 8, raw.length).toString('ascii'),
        entryCount: declaredCount,
    };
}

function snapshotFilename() {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    return `at-snapshot-${d.getUTCFullYear()}${pad(d.getUTCMonth()+1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}.abs`;
}

// ── إرسال النسخة على الخاص (10 ملفات لكل رسالة) ──
async function sendBackup(user, files, title) {
    const chunks = [];
    for (let i = 0; i < files.length; i += 10) chunks.push(files.slice(i, i + 10));

    let sent = 0;
    const dm = await user.createDM();
    for (let idx = 0; idx < chunks.length; idx++) {
        await dm.send({
            content: `${title} — جزء ${idx + 1}/${chunks.length}`,
            files: chunks[idx].map(p => ({
                attachment: gzipSync(readFileSync(p)),
                name: exportNameFor(p),
            })),
        });
        sent += chunks[idx].length;
    }
    return sent;
}

// ══════════════════════════════════════════
//  /export — تصدير snapshot موحّد (bot state كامل)
// ══════════════════════════════════════════
const exportCmd = {
    data: new SlashCommandBuilder()
        .setName('export')
        .setDescription('📦 تصدير snapshot موحّد لكل إعدادات البوت على الخاص')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction, client) {
        if (!isOwner(interaction)) {
            return interaction.reply({ content: '❌ الأمر ده للأونرز فقط', ephemeral: true });
        }

        await interaction.deferReply({ ephemeral: true });

        try {
            const snap = buildSnapshot();
            if (!snap) {
                return interaction.editReply('⚠️ مفيش ملفات إعدادات للتصدير');
            }
            const fileName = snapshotFilename();
            const dm = await interaction.user.createDM();
            await dm.send({
                content: `📦 **Snapshot موحّد** — فيه كل قاعدة البيانات و welcome_settings.\nاستخدم \`/restore_last\` بـ\`/import\` لاسترجاعها.`,
                files: [{ attachment: snap, name: fileName }],
            });
            const kb = (snap.length / 1024).toFixed(1);
            await interaction.editReply(`✅ تم إرسال Snapshot (${kb} KB) على الخاص.\nالاسم: \`${fileName}\``);
        } catch (err) {
            await interaction.editReply(`❌ فشل الإرسال على الخاص: ${err.message}\nتأكد إن خاصك مفتوح للبوت`);
        }
    },
};

// ══════════════════════════════════════════
//  /import — استيراد snapshot موحّد (.abs) أو ملف قديم (.gz)
// ══════════════════════════════════════════
const importCmd = {
    data: new SlashCommandBuilder()
        .setName('import')
        .setDescription('📥 استيراد snapshot (.abs) أو ملف منفصل (.gz)')
        .addAttachmentOption(o => o
            .setName('file')
            .setDescription('ملف النسخة الاحتياطية')
            .setRequired(true))
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction, client) {
        if (!isOwner(interaction)) {
            return interaction.reply({ content: '❌ الأمر ده للأونرز فقط', ephemeral: true });
        }

        await interaction.deferReply({ ephemeral: true });
        const file = interaction.options.getAttachment('file');

        try {
            const res  = await fetch(file.url);
            const raw  = Buffer.from(await res.arrayBuffer());

            // ── Snapshot موحّد (ARBS) ──
            if (file.name.endsWith('.abs')) {
                let parsed;
                try { parsed = parseSnapshot(raw); }
                catch (err) {
                    return interaction.editReply(`❌ Snapshot غير صالح: ${err.message}`);
                }

                for (const { path, data } of parsed.files) {
                    const segs = path.split('/');
                    if (segs.some(s => !s || s === '..')) {
                        return interaction.editReply(`❌ اسم مسار غير صالح في الـsnapshot: ${path}`);
                    }
                    const target = join(BASE, ...segs);
                    mkdirSync(dirname(target), { recursive: true });
                    writeFileSync(target, data);
                }
                await interaction.editReply(
                    `✅ تم استيراد Snapshot (${parsed.files.length} ملف، SHA[:8]=${parsed.sha8}).\n` +
                    `استخدم \`/restart\` لتطبيق البيانات وتشغيل البوت بالنسخة المسترجعة.`,
                );
                return;
            }

            // ── Legacy: ملف منفصل (.gz أو raw) ──
            let name = file.name;
            let data = raw;
            if (name.endsWith('.gz')) {
                data = gunzipSync(raw);
                name = name.slice(0, -3);
            }

            // `__` is the legacy path separator, but the attachment name is
            // attacker-controlled and may also carry `/` or `\`. Splitting on
            // `__` alone let a name like `../../../x.db` through as ONE segment,
            // and join(BASE, ...) then escaped the state directory.
            const segs = name.split(/__|[\\/]/);
            if (segs.some(s => !s || s === '..')) {
                return interaction.editReply('❌ اسم ملف غير صالح');
            }

            const isStateJson = name === WELCOME_SETTINGS_NAME;
            if (!isStateJson && !/\.db(\.sqlite)?(-wal|-shm)?$|\.sqlite(-wal|-shm)?$/.test(name)) {
                return interaction.editReply('❌ ملف غير معروف (مسموح: .db / .sqlite / welcome_settings.json)');
            }

            const target = join(BASE, ...segs);
            mkdirSync(dirname(target), { recursive: true });
            writeFileSync(target, data);

            await interaction.editReply(`✅ تم استيراد \`${name}\` — استخدم /restart عشان يشتغل`);
        } catch (err) {
            await interaction.editReply(`❌ فشل الاستيراد: ${err.message}`);
        }
    },
};

// ══════════════════════════════════════════
//  /restart — إعادة تشغيل البوت
// ══════════════════════════════════════════
// ══════════════════════════════════════════
//  /backup-db — per-db snapshots with verification
//
//   .create  → snapshot every known DB right now, post the files
//              to the owner + the configured log channel
//   .list    → list the most recent .bak files
// ══════════════════════════════════════════

const PER_DB_NAMES = ['punisher', 'logger', 'welcome', 'roles'];
const BACKUP_KEEP = 7;
const BACKUP_DIR_NAME = 'backups';

function getBackupDir() {
    return join(BASE, BACKUP_DIR_NAME);
}

async function performPerDbBackups() {
    await ensureBackupDir(getBackupDir());
    const runs = [];
    for (const name of PER_DB_NAMES) {
        const sourcePath = join(BASE, `${name}.db`);
        if (!existsSync(sourcePath)) continue;
        try {
            const snap = await captureSqliteSnapshot(sourcePath, { reason: 'manual' });
            const fileName = buildBackupFilename({ dbName: name });
            const archivePath = join(getBackupDir(), fileName);
            const bundle = await packBackupBundle({
                snapshotPath: snap.filePath,
                archivePath,
                dbName: name,
                reason: 'manual',
            });
            runs.push(bundle);
        } catch (err) {
            console.error(`[backup-db] ${name} failed:`, err.message);
        }
    }
    await pruneOldBackups(getBackupDir(), { keep: BACKUP_KEEP });
    return runs;
}

const backupDbCmd = {
    data: new SlashCommandBuilder()
        .setName('backup-db')
        .setDescription('📦 النسخ الاحتياطي لكل قاعدة بيانات (للمالك فقط)')
        .addSubcommand((s) => s
            .setName('create')
            .setDescription('إنشاء نسخة احتياطية فورية الآن'))
        .addSubcommand((s) => s
            .setName('list')
            .setDescription('عرض النسخ الاحتياطية المتاحة')),

    async execute(interaction, client) {
        if (!isOwner(interaction)) {
            return interaction.reply({ content: '❌ الأمر ده للأونرز فقط', ephemeral: true });
        }
        const sub = interaction.options.getSubcommand();
        await interaction.deferReply({ ephemeral: true });

        if (sub === 'create') {
            const runs = await performPerDbBackups();
            const lines = runs.length > 0
                ? runs.map((r) => `• **${r.manifest.dbName}** — ${(r.bytes / 1024).toFixed(1)} KB · sha256 \`${r.manifest.sha256.slice(0, 12)}…\``).join('\n')
                : '_لا توجد قواعد بيانات للأرشفة بعد._';

            const embed = new EmbedBuilder()
                .setTitle('📦 نسخة احتياطية')
                .setColor(0x22c55e)
                .setDescription(lines)
                .setTimestamp();

            const files = runs.map((r) => ({ attachment: r.archivePath, name: r.manifest.dbName + '.bak' }));
            await interaction.editReply({
                embeds: [embed],
                files: files.length > 0 ? files : undefined,
            });

            // Mirror to the configured backup log channel.
            const logChannelId = process.env.BACKUP_LOG_CHANNEL_ID;
            if (logChannelId) {
                const channel = await client.channels.fetch(logChannelId).catch(() => null);
                if (channel) {
                    await channel.send({
                        content: `📦 <@${interaction.user.id}> طلب نسخة احتياطية فورية.`,
                        embeds: [embed],
                        files: files.length > 0 ? files : undefined,
                    });
                }
            }
            return;
        }

        if (sub === 'list') {
            const list = await listBackups(getBackupDir());
            const embed = new EmbedBuilder()
                .setTitle('📋 النسخ الاحتياطية المتاحة')
                .setColor(0x3b82f6)
                .setDescription(
                    list.length === 0
                        ? '_لا توجد نسخ احتياطية بعد._'
                        : list.slice(0, 15).map((b) =>
                            `• \`${b.name}\` — ${(b.size / 1024).toFixed(1)} KB · <t:${Math.floor(b.createdAt.getTime() / 1000)}:R>`,
                        ).join('\n'),
                )
                .setTimestamp();
            return interaction.editReply({ embeds: [embed] });
        }
    },
};

const restartCmd = {
    data: new SlashCommandBuilder()
        .setName('restart')
        .setDescription('🔄 إعادة تشغيل البوت (على Render هيتشغل تلقائياً)')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction, client) {
        if (!isOwner(interaction)) {
            return interaction.reply({ content: '❌ الأمر ده للأونرز فقط', ephemeral: true });
        }

        await interaction.reply({ content: '🔄 جاري إعادة التشغيل...', ephemeral: true });
        setTimeout(() => process.exit(0), 1500);
    },
};

// ══════════════════════════════════════════
//  Setup — تسجيل الأوامر + الباك أب اليومي + Fresh-Start Detection
// ══════════════════════════════════════════
const _restoreLast = new Map();
const restoreServerCmd = {
    data: new SlashCommandBuilder()
        .setName('restore-server')
        .setDescription('♻️ استعادة كاملة للسيرفر من snapshot (.abs) + إعادة تشغيل')
        .addAttachmentOption(o => o
            .setName('file')
            .setDescription('ملف الـsnapshot (.abs)')
            .setRequired(true))
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction, client) {
        if (!isOwner(interaction)) {
            return interaction.reply({ content: '❌ للأونرز فقط', ephemeral: true });
        }
        const now = Date.now();
        const last = _restoreLast.get(interaction.user.id) || 0;
        if (now - last < 10 * 60 * 1000) {
            const wait = Math.ceil((10 * 60 * 1000 - (now - last)) / 1000);
            return interaction.reply({ content: `⏳ انتظر ${wait} ثانية قبل إعادة استعادة`, ephemeral: true });
        }
        _restoreLast.set(interaction.user.id, now);
        await interaction.deferReply({ ephemeral: true });
        const file = interaction.options.getAttachment('file');
        try {
            const res = await fetch(file.url);
            const raw = Buffer.from(await res.arrayBuffer());
            const parsed = parseSnapshot(raw);
            for (const { path, data } of parsed.files) {
                const segs = path.split('/');
                if (segs.some(s => !s || s === '..')) {
                    return interaction.editReply('❌ اسم مسار غير صالح');
                }
                const target = join(BASE, ...segs);
                mkdirSync(dirname(target), { recursive: true });
                writeFileSync(target, data);
            }
            await interaction.editReply(`✅ تم استعادة ${parsed.files.length} ملف. إعادة تشغيل بعد 3 ثوانٍ...`);
            setTimeout(() => process.exit(0), 3000);
        } catch (err) {
            await interaction.editReply(`❌ فشل الاستعادة: ${err.message}`);
        }
    },
};

export function restoreSnapshotBuffer(buf) {
    const parsed = parseSnapshot(buf);
    // تحقق من المسارات قبل الكتابة
    const targets = parsed.files.map(({ path, data }) => {
        const segs = path.split('/');
        if (segs.some(s => !s || s === '..')) throw new Error('bad path');
        return { target: join(BASE, ...segs), data, existed: existsSync(join(BASE, ...segs)) };
    });
    // حفظ نسخة احتياطية في الذاكرة للرجوع عند الفشل
    const backups = targets.map(({ target }) =>
        existsSync(target) ? readFileSync(target) : null);
    try {
        for (const { target, data } of targets) {
            mkdirSync(dirname(target), { recursive: true });
            writeFileSync(target, data);
        }
        return parsed.files.length;
    } catch (err) {
        // rollback
        for (let i = 0; i < targets.length; i++) {
            const { target } = targets[i];
            const prev = backups[i];
            try {
                if (prev === null) {
                    // remove newly created file best-effort
                } else {
                    writeFileSync(target, prev);
                }
            } catch { /* تجاهل */ }
        }
        throw err;
    }
}

export async function setup(client) {
    if (!client.slashCommands) client.slashCommands = new Map();
    for (const cmd of [exportCmd, importCmd, restartCmd, backupDbCmd, restoreServerCmd]) {
        client.slashCommands.set(cmd.data.name, cmd);
    }

    // ── تنبيه fresh-start (DM للأونرز) ──
    async function sendDailyBackup(trigger = 'daily') {
        try {
            const files = collectStateFiles();
            const hasState = files.length > 0;

            // ── Welcome state (JSON sidecar) — دائماً إذا الـwelcome cog كتب state ──
            const welcomeStatePath = join(BASE, 'welcome_state.json');
            let welcomeStateBuf = null;
            if (existsSync(welcomeStatePath)) {
                try {
                    welcomeStateBuf = readFileSync(welcomeStatePath);
                } catch {}
            }

            if (!hasState && !welcomeStateBuf) {
                console.log(`📦 [backup] لا state للباك أب (${trigger})`);
                return;
            }

            let snap = null, fileName = null;
            if (hasState) {
                snap = buildSnapshot();
                if (snap) fileName = snapshotFilename();
            }
            const kb = snap ? (snap.length / 1024).toFixed(1) : '0';

            for (const ownerId of client.ownerIds ?? []) {
                try {
                    const user = await client.users.fetch(ownerId);
                    const dm = await user.createDM();

                    const files = [];
                    if (snap) files.push({ attachment: snap, name: fileName });
                    if (welcomeStateBuf) files.push({ attachment: welcomeStateBuf, name: 'welcome_state.json' });

                    await dm.send({
                        content:
                            `📦 **Snapshot يومي** (${trigger}) — ${kb} KB\n` +
                            (snap ? `الاسم: \`${fileName}\`\n` : '') +
                            (welcomeStateBuf ? 'وارفق **welcome_state.json** — استعيده بـ `/restorewelcome`.' : '') +
                            `\nارفع \`/import\` لاستعادة الـsnapshot لو حصل حاجة.`,
                        files,
                    });
                } catch (err) {
                    console.log(`⚠️ [backup] فشل إرسال الباك أب لـ ${ownerId}: ${err.message}`);
                }
            }
            console.log(`📦 [backup] snapshot (${trigger}) sent (${files.length} ملف، ${kb} KB)`);
        } catch (err) {
            console.log(`⚠️ [backup] فشل الباك أب اليومي: ${err.message}`);
        }
    }

    async function sendFreshStartAlert() {
        if (!isFreshStart()) return;
        console.log('🆕 [backup] Fresh start detected — sending DM to owners');

        for (const ownerId of client.ownerIds ?? []) {
            try {
                const user = await client.users.fetch(ownerId);
                const dm = await user.createDM();
                const embed = new EmbedBuilder()
                    .setTitle('🆕 Fresh start detected')
                    .setDescription(
                        'البوت اتعمله deploy جديد على Render و الملفات كلها فاضية.\n\n' +
                        'لو عندك snapshot سابق (\`at-snapshot-*.abs\`) رفعته على الخاص قبل كده، ' +
                        'استخدم **`/import`** مع الـattachment ده لاسترجاعه و بعدين **`/restart`**.\n\n' +
                        'لو ما فيش snapshot، البوت هيبدأ نضيف — يبعت أول snapshot تاني يوم الساعة 3 UTC.',
                    )
                    .setColor(0xFFAA00)
                    .setFooter({ text: 'tokyo-bot • SQLite ephemeral on Render free tier' })
                    .setTimestamp();
                await dm.send({ embeds: [embed] });
            } catch (err) {
                console.log(`⚠️ [backup] fresh-start DM failed for ${ownerId}: ${err.message}`);
            }
        }
    }

    // أول باك أب بعد دقيقتين، ثم كل 24 ساعة
    setTimeout(async () => {
        await sendFreshStartAlert();
        await sendDailyBackup('first');
        setInterval(() => sendDailyBackup('daily'), BACKUP_INTERVAL_MS).unref();
    }, FIRST_BACKUP_MS);

    console.log('✅ Backup Cog Loaded Successfully. (unified snapshot + fresh-start alert)');
}
