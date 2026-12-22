// تطبيق تحديثات قاعدة البيانات فقط: npm run migrate
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './env.js';
import { openDb, migrate } from './db.js';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
loadEnv(join(ROOT, '.env'));
const db = openDb(resolve(ROOT, process.env.DATABASE_FILE || './data/saintra.db'));
const a = migrate(db); console.log(a.length ? 'طُبّقت: ' + a.join(', ') : 'قاعدة البيانات محدّثة'); db.close();
