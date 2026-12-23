import Database from 'better-sqlite3';
import { join } from 'node:path';
import { resolveDataDir } from '../lib/data-dir.js';
const db = new Database(join(resolveDataDir(), 'logger.db'));
const rows = db.prepare("SELECT sql FROM sqlite_master WHERE type='table'").all();
for (const r of rows) {
  if (r.sql) console.log(r.sql);
}
db.close();
