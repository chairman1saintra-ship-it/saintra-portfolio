-- المشرفون وصلاحياتهم، رسائل نموذج «ابدأ مشروعك» ومرفقاتها، وشعار لكل منتج.
-- المستخدم الموجود قبل هذا التحديث هو السوبر أدمن.
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'super';
ALTER TABLE users ADD COLUMN perms TEXT NOT NULL DEFAULT '[]';
ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1;

ALTER TABLE products ADD COLUMN logo TEXT NOT NULL DEFAULT '';

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE threads (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  service TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT 'ar',
  unread INTEGER NOT NULL DEFAULT 1,
  starred INTEGER NOT NULL DEFAULT 0,
  last_text TEXT NOT NULL DEFAULT '',
  last_from TEXT NOT NULL DEFAULT 'client',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX threads_updated_idx ON threads (updated_at);
CREATE INDEX threads_email_idx ON threads (email);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads (id) ON DELETE CASCADE,
  sender TEXT NOT NULL CHECK (sender IN ('client', 'team')),
  author TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  form TEXT NOT NULL DEFAULT '',
  reply_to TEXT NOT NULL DEFAULT '',
  file_id TEXT REFERENCES files (id) ON DELETE SET NULL,
  mail_status TEXT NOT NULL DEFAULT '',
  mail_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX messages_thread_idx ON messages (thread_id, created_at);
