-- Local deletion receipts contain only opaque IDs and deletion time.
-- Never store SDP, media, name, duration, outcome or remote history here.
CREATE TABLE IF NOT EXISTS call_history_deleted (
 contact TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
 call_id TEXT NOT NULL,
 deleted_at INTEGER NOT NULL,
 PRIMARY KEY(contact,call_id)
);
CREATE INDEX IF NOT EXISTS call_history_deleted_at ON call_history_deleted(deleted_at);
