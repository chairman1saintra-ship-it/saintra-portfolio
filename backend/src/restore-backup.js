import { backup, DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

// Compare the complete schema and every row, including SQLite's sequence table.
function snapshot(raw) {
  const schema = raw.prepare('SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name').all();
  const tables = schema.filter(x => x.type === 'table').map(x => x.name);
  const rows = tables.map(name => [name, raw.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"').all().map(row => JSON.stringify(row)).sort()]);
  return JSON.stringify({ schema, rows });
}

// The caller must compare the verified backup to the live DB inside its write
// transaction, since writes can occur while SQLite's online backup runs.
export async function makeRestoreBackup(db, configuredDir) {
  const dir = configuredDir || (db.file !== ':memory:' && db.file ? join(dirname(resolve(db.file)), 'backups') : '');
  if (!dir) throw new Error('يجب ضبط مجلد آمن لنسخ قاعدة البيانات الاحتياطية قبل الاستعادة');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'before-restore-' + new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID() + '.sqlite');
  await backup(db.raw, path);
  const copy = new DatabaseSync(path, { readOnly: true });
  try {
    if (copy.prepare('PRAGMA integrity_check').all().some(r => r.integrity_check !== 'ok') || copy.prepare('PRAGMA foreign_key_check').all().length) throw new Error('فشل فحص النسخة الاحتياطية');
    const saved = snapshot(copy);
    return { path, matches: () => snapshot(db.raw) === saved };
  } finally { copy.close(); }
}
