// تشغيل الخادم: npm start
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './env.js';
import { openDb, migrate } from './db.js';
import { createApp, bootstrap } from './app.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
loadEnv(join(ROOT, '.env'));
const E = process.env;

let secret = E.JWT_SECRET || '';
if (secret.length < 32) {
  secret = randomBytes(48).toString('base64url');
  console.warn('⚠️  JWT_SECRET غير مضبوط في .env، فاستُخدم سر مؤقت. ستنتهي جلسات الدخول عند إعادة تشغيل الخادم.');
}
const db = openDb(resolve(ROOT, E.DATABASE_FILE || './data/saintra.db'));
const applied = migrate(db); if (applied.length) console.log('تحديثات قاعدة البيانات:', applied.join(', '));
const seed = JSON.parse(readFileSync(join(ROOT, 'seed', 'default-data.json'), 'utf8'));
bootstrap(db, { adminUser: (E.ADMIN_USERNAME || '').trim(), adminPass: E.ADMIN_PASSWORD || '', seed }).forEach(n => console.log(n));

const app = createApp({ db, config: {
  jwtSecret: secret,
  tokenTtlHours: Number(E.TOKEN_TTL_HOURS) || 12,
  corsOrigins: (E.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
  staticDir: E.STATIC_DIR ? resolve(ROOT, E.STATIC_DIR) : '',
  publicApiUrl: (E.PUBLIC_API_URL || '').replace(/\/+$/, ''),
  trustProxy: E.TRUST_PROXY === '1',
  uploadDir: resolve(ROOT, E.UPLOAD_DIR || './data/uploads'),
  smtp: { host: (E.SMTP_HOST || '').trim(), port: Number(E.SMTP_PORT) || 587, secure: (E.SMTP_SECURE || '').trim(), user: (E.SMTP_USER || '').trim(), pass: E.SMTP_PASS || '', from: (E.MAIL_FROM || '').trim(), fromName: (E.MAIL_FROM_NAME || '').trim() }
} });
const port = Number(E.PORT) || 8787;
createServer(app).listen(port, () => {
  console.log(`خادم ساينترا يعمل على http://localhost:${port}`);
  if (E.STATIC_DIR) console.log(`الموقع: http://localhost:${port}/   ·   لوحة التحكم: http://localhost:${port}/dashboard/`);
});
