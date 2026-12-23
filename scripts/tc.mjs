import Database from 'better-sqlite3';
import { join } from 'node:path';
import { resolveDataDir } from '../lib/data-dir.js';
const db = new Database(join(resolveDataDir(), 'tickets.sqlite'));
const r = db.prepare('SELECT * FROM tickets_config').all();
console.log(JSON.stringify(r, null, 2));
db.close();
