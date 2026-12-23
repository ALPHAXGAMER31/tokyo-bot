import path from 'node:path';
import { openDb } from '../lib/db-common.js';
import { ensureDataDir } from '../lib/data-dir.js';
import { resolveOwnerIds } from '../lib/owners.js';

const dataDir = ensureDataDir();
const db = openDb(path.join(dataDir, 'roles.sqlite'));
db.exec('CREATE TABLE IF NOT EXISTS whitelist (guild_id TEXT, user_id TEXT, PRIMARY KEY (guild_id, user_id))');

import { GUILD_ID } from '../config.js';
// 👑 المالك من الـenv بس (fix/owner-infinite Task A) — مفيش id ثابت:
//  SERVER_OWNER_ID اختياري + OWNER_IDS (نفس مصدر lib/owners.js).
//  resolveOwnerIds هنا من غير client/guild — السيمدة بتحصل وقت التحميل
//  قبل ما نعرف السيرفر، فمفيش guild.ownerId متاح هنا.
const ownerIds = [
    ...(process.env.SERVER_OWNER_ID ? [process.env.SERVER_OWNER_ID.trim()] : []),
    ...resolveOwnerIds(null, null),
];
if (GUILD_ID) {
    const add = db.prepare('INSERT OR IGNORE INTO whitelist (guild_id, user_id) VALUES (?, ?)');
    for (const userId of new Set(ownerIds)) add.run(GUILD_ID, userId);
} else {
    console.log('⚠️ [Roles Access] GUILD_ID غير معرّف في .env — تخطّي تخصيص السيرفر');
}
db.close();

export async function setup() {
    if (ownerIds.length) {
        console.log(`✅ [Roles Access] owners authorized for /roles manage (${ownerIds.join(', ')})`);
    } else {
        console.log('⚠️ [Roles Access] مفيش أونرز مضبوطين في الـenv (SERVER_OWNER_ID / OWNER_IDS) — الـwhitelist فاضية');
    }
}
