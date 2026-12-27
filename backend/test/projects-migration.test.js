import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../src/db.js';

const migrations = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

test('existing project rows and administrator permissions survive the migration', () => {
  const db = openDb(':memory:');
  try {
    db.raw.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    for (const file of ['001_init.sql', '002_messages_admins.sql', '003_product_details.sql']) {
      db.raw.exec(readFileSync(join(migrations, file), 'utf8'));
      db.run('INSERT INTO schema_migrations VALUES (?, ?)', file, '2026-01-01');
    }
    db.run('INSERT INTO products (id, name, name_en, logo, details, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      'existing-id', 'اسم محفوظ', 'Saved name', 'logo', '{"long":"saved details"}', 'created', 'updated');
    db.run('INSERT INTO users (username, password_hash, created_at, role, perms) VALUES (?, ?, ?, ?, ?)',
      'existing-admin', 'hash', 'created', 'admin', '["products","messages"]');
    db.run('INSERT INTO users (username, password_hash, created_at, role, perms) VALUES (?, ?, ?, ?, ?)',
      'order-admin', 'hash', 'created', 'admin', '["orders","settings","messages"]');
    db.run("INSERT INTO orders (customer, phone, items, created_at, updated_at) VALUES ('demo', '', '[]', 'created', 'updated')");
    const before = db.get('SELECT * FROM products WHERE id = ?', 'existing-id');
    const perms = db.get('SELECT perms FROM users WHERE username = ?', 'existing-admin').perms;
    assert.deepEqual(migrate(db), ['004_rename_projects.sql', '005_applications.sql', '006_remove_orders.sql', '007_smtp_attempts.sql', '008_remove_applications.sql']);
    assert.deepEqual(db.get('SELECT * FROM projects WHERE id = ?', 'existing-id'), before);
    assert.equal(db.get('SELECT perms FROM users WHERE username = ?', 'existing-admin').perms, perms);
    assert.deepEqual(JSON.parse(db.get('SELECT perms FROM users WHERE username = ?', 'order-admin').perms), ['settings', 'messages']);
    assert.equal(db.get("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'orders'"), undefined);
    assert.deepEqual(db.all('PRAGMA foreign_key_check'), []);
    assert.deepEqual(migrate(db), []);
  } finally { db.close(); }
});

function preApplicationsRetirement() {
  const db = openDb(':memory:');
  db.raw.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  for (const file of ['001_init.sql', '002_messages_admins.sql', '003_product_details.sql', '004_rename_projects.sql', '005_applications.sql', '006_remove_orders.sql', '007_smtp_attempts.sql']) {
    db.raw.exec(readFileSync(join(migrations, file), 'utf8'));
    db.run('INSERT INTO schema_migrations VALUES (?, ?)', file, '2026-01-01');
  }
  db.run('INSERT INTO users (username, password_hash, created_at, role, perms) VALUES (?, ?, ?, ?, ?)', 'admin', 'hash', 'created', 'admin', '["projects","applications","reply"]');
  db.run('INSERT INTO applications (id, date, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', 'demo', '2026-01-01', 'Demo', 'created', 'updated');
  db.run('INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)', 'existing', 'Kept project', 'created', 'updated');
  return db;
}

test('applications migration removes only retired records and permission', () => {
  const db = preApplicationsRetirement();
  try {
    const project = db.get('SELECT * FROM projects WHERE id = ?', 'existing');
    assert.deepEqual(migrate(db), ['008_remove_applications.sql']);
    assert.equal(db.get("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'applications'"), undefined);
    assert.deepEqual(JSON.parse(db.get('SELECT perms FROM users WHERE username = ?', 'admin').perms), ['projects', 'reply']);
    assert.deepEqual(db.get('SELECT * FROM projects WHERE id = ?', 'existing'), project);
    assert.deepEqual(db.all('PRAGMA foreign_key_check'), []); assert.equal(db.get('PRAGMA integrity_check').integrity_check, 'ok');
  } finally { db.close(); }
});

test('applications migration rolls back when permission data is invalid', () => {
  const db = preApplicationsRetirement();
  try {
    db.run('UPDATE users SET perms = ? WHERE username = ?', 'not valid json', 'admin');
    assert.throws(() => migrate(db));
    assert.equal(db.get('SELECT COUNT(*) AS n FROM applications').n, 1);
    assert.equal(db.get('SELECT perms FROM users WHERE username = ?', 'admin').perms, 'not valid json');
    assert.equal(db.get("SELECT version FROM schema_migrations WHERE version = '008_remove_applications.sql'"), undefined);
  } finally { db.close(); }
});
