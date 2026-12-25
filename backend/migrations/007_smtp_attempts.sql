-- Durable reply delivery attempts; existing messages and attachments are unchanged.
CREATE TABLE smtp_attempts (
  operation_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','sent','failed','uncertain','not_configured')),
  lease_until TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX smtp_attempts_thread_fingerprint_idx ON smtp_attempts(thread_id, fingerprint, state);
