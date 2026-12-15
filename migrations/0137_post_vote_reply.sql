-- The on-chain vote a post replies to. A proposer can answer a vote with a
-- reply that carries a reference to it. role is 'drep', 'spo' or 'cc', key is
-- the DRep id, the pool id or the CC cold key hex, vote is the cast vote and
-- hash is the rationale anchor hash when the vote has one. All four are NULL
-- for ordinary posts. The unique index allows one live reply per vote in a
-- topic, and a deleted reply frees the slot again.
ALTER TABLE posts ADD COLUMN vote_ref_role TEXT;
ALTER TABLE posts ADD COLUMN vote_ref_key TEXT;
ALTER TABLE posts ADD COLUMN vote_ref_vote TEXT;
ALTER TABLE posts ADD COLUMN vote_ref_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_posts_vote_ref
  ON posts(topic_id, vote_ref_role, vote_ref_key)
  WHERE vote_ref_key IS NOT NULL AND deleted = 0;
