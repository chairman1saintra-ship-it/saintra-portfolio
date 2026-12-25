// طبقة قاعدة البيانات: SQLite المدمجة في Node (بلا مكتبات خارجية).
// كل الاستعلامات في هذا الملف وفي app.js بصيغة SQL قياسية، لينتقل المشروع إلى PostgreSQL بتبديل هذه الطبقة فقط.
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

export function openDb(file = ':memory:') {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 4000;');
  const db = {
    raw, file,
    all: (sql, ...p) => raw.prepare(sql).all(...p),
    get: (sql, ...p) => raw.prepare(sql).get(...p),
    run: (sql, ...p) => raw.prepare(sql).run(...p),
    tx(fn) { raw.exec('BEGIN'); try { const r = fn(); raw.exec('COMMIT'); return r; } catch (e) { raw.exec('ROLLBACK'); throw e; } },
    close: () => raw.close()
  };
  return db;
}

export function migrate(db) {
  db.raw.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set(db.all('SELECT version FROM schema_migrations').map(r => r.version));
  const files = readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort();
  const applied = [];
  for (const f of files) {
    if (done.has(f)) continue;
    db.tx(() => { db.raw.exec(readFileSync(join(MIGRATIONS, f), 'utf8')); db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', f, new Date().toISOString()); });
    applied.push(f);
  }
  return applied;
}
