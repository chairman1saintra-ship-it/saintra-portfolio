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
    assert.deepEqual(migrate(db), ['004_rename_projects.sql', '005_applications.sql', '006_remove_orders.sql', '007_smtp_attempts.sql']);
    assert.deepEqual(db.get('SELECT * FROM projects WHERE id = ?', 'existing-id'), before);
    assert.equal(db.get('SELECT perms FROM users WHERE username = ?', 'existing-admin').perms, perms);
    assert.deepEqual(JSON.parse(db.get('SELECT perms FROM users WHERE username = ?', 'order-admin').perms), ['settings', 'messages']);
    assert.equal(db.get("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'orders'"), undefined);
    assert.deepEqual(db.all('PRAGMA foreign_key_check'), []);
    assert.deepEqual(migrate(db), []);
  } finally { db.close(); }
});
