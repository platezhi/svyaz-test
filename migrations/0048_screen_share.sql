-- Additive only: no ordinary call history or signaling table is replaced.
-- No screen frames/content, only short-lived authorized SDP and opaque receipts.
CREATE TABLE IF NOT EXISTS screen_share_events (
 contact TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
 call_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('offer','answer','hangup')),
 mode TEXT NOT NULL CHECK(mode='screen'),
 sdp TEXT NOT NULL DEFAULT '',
 created INTEGER NOT NULL,
 PRIMARY KEY(contact,call_id,kind)
);
CREATE INDEX IF NOT EXISTS screen_share_events_time ON screen_share_events(created);
CREATE TABLE IF NOT EXISTS screen_share_markers (
 contact TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
 call_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('offer','answer','hangup')),
 mode TEXT NOT NULL CHECK(mode='screen'),
 created INTEGER NOT NULL,
 PRIMARY KEY(contact,call_id,kind)
);
CREATE INDEX IF NOT EXISTS screen_share_markers_time ON screen_share_markers(created);
