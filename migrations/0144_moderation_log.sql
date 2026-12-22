-- One row per change of posts.hidden, so it stays visible that a post was once
-- hidden even after the flags behind it are withdrawn (a withdrawn flag deletes
-- its post_flags row, see src/lib/db/postFlags.ts).
-- A trigger rather than an app write: it runs in the same transaction as the
-- change, also covers manual SQL, and flagging keeps working on a database that
-- has not been migrated yet.
-- No flagger is recorded, only how many flags the post had at that moment. The
-- public page (src/pages/moderation-log/) shows neither the count nor the time
-- of day, see src/lib/db/moderationLog.ts.
CREATE TABLE moderation_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id    TEXT NOT NULL,
  hidden     INTEGER NOT NULL,  -- 1 = the post was hidden, 0 = it became visible again
  flag_count INTEGER NOT NULL,
  created_at INTEGER NOT NULL   -- ms
);

CREATE TRIGGER posts_moderation_log_au AFTER UPDATE OF hidden ON posts
WHEN old.hidden IS NOT new.hidden
BEGIN
  INSERT INTO moderation_log (post_id, hidden, flag_count, created_at)
  VALUES (new.id, new.hidden, new.flag_count, CAST(unixepoch('subsec') * 1000 AS INTEGER));
END;
