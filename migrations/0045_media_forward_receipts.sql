-- Local-only provenance for explicitly confirmed direct attachment forwards.
-- No bytes, owner keys, bearer URLs or raw pairing secrets are stored here.
CREATE TABLE IF NOT EXISTS media_forward_receipts (
 contact TEXT NOT NULL,
 id TEXT NOT NULL,
 source TEXT NOT NULL,
 source_id TEXT NOT NULL,
 source_peer TEXT NOT NULL,
 target_peer TEXT NOT NULL,
 source_pair_hash TEXT NOT NULL,
 target_pair_hash TEXT NOT NULL,
 PRIMARY KEY(contact,id),
 FOREIGN KEY(contact,id) REFERENCES media_items(contact,id) ON DELETE CASCADE
);
-- Receiving side: persists strict forwarding marker through part/finish/replay.
CREATE TABLE IF NOT EXISTS media_forward_inbound (
 contact TEXT NOT NULL,
 id TEXT NOT NULL,
 peer TEXT NOT NULL,
 pair_hash TEXT NOT NULL,
 PRIMARY KEY(contact,id),
 FOREIGN KEY(contact,id) REFERENCES media_items(contact,id) ON DELETE CASCADE
);
