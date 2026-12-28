-- Owner-local per-channel monotonic read cursor. No history or provider data changed.
-- A separate insert-order sequence is stable across identical/backwards clocks.
CREATE TABLE IF NOT EXISTS personal_channel_post_seq (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 post TEXT NOT NULL UNIQUE REFERENCES personal_channel_posts(id) ON DELETE CASCADE,
 channel TEXT NOT NULL REFERENCES personal_channels(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS personal_channel_seq_order ON personal_channel_post_seq(channel,seq);
INSERT OR IGNORE INTO personal_channel_post_seq(post,channel)
 SELECT p.id,p.channel FROM personal_channel_posts p WHERE NOT EXISTS(SELECT 1 FROM personal_channel_post_seq q WHERE q.post=p.id) ORDER BY p.created,p.id;
CREATE TRIGGER IF NOT EXISTS personal_channel_seq_insert AFTER INSERT ON personal_channel_posts
BEGIN
 INSERT INTO personal_channel_post_seq(post,channel) VALUES(NEW.id,NEW.channel);
END;
CREATE TABLE IF NOT EXISTS personal_channel_read_cursor (
 channel TEXT PRIMARY KEY NOT NULL REFERENCES personal_channels(id) ON DELETE CASCADE,
 through_seq INTEGER NOT NULL CHECK(through_seq>=0)
);
