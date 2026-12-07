-- Draft invites: a DRep, SPO, CC member or proposer lets one newcomer open a
-- draft. Times are unix seconds.
CREATE TABLE draft_invites (
  id                 TEXT PRIMARY KEY,
  inviter_user_id    TEXT NOT NULL,
  inviter_role       TEXT NOT NULL CHECK (inviter_role IN ('drep', 'spo', 'cc', 'proposer')),
  inviter_stake_addr TEXT,
  invitee_user_id    TEXT,
  invitee_stake_addr TEXT,
  invite_code_hash   TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'active', 'used', 'revoked')),
  topic_id           TEXT,
  created_at         INTEGER NOT NULL,
  expires_at         INTEGER NOT NULL,
  redeemed_at        INTEGER,
  used_at            INTEGER,
  revoked_at         INTEGER
);
CREATE UNIQUE INDEX idx_draft_invites_code ON draft_invites(invite_code_hash);
CREATE INDEX idx_draft_invites_inviter ON draft_invites(inviter_user_id, status);
CREATE INDEX idx_draft_invites_invitee ON draft_invites(invitee_user_id, status);
-- The expiry sweep before every create and redeem.
CREATE INDEX idx_draft_invites_sweep
  ON draft_invites(expires_at)
  WHERE status IN ('pending', 'active');
-- One unused invite per stake address.
CREATE UNIQUE INDEX idx_draft_invites_one_active
  ON draft_invites(invitee_stake_addr)
  WHERE status = 'active' AND invitee_stake_addr IS NOT NULL;

ALTER TABLE topics ADD COLUMN draft_invite_id TEXT;
CREATE INDEX idx_topics_draft_invite ON topics(draft_invite_id) WHERE draft_invite_id IS NOT NULL;
