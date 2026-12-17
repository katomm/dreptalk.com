-- Temperature check on Proposal Drafts: before a proposer pays the deposit,
-- DReps, SPOs and committee members say whether they would support the action.
-- One row per draft, role and on-chain identity (drep_id, pool_id, cc_cred).
-- Off-chain and non-binding. DRep answers are weighted by voting power at read
-- time, so the row stores no power.
CREATE TABLE draft_temperature (
  topic_id   TEXT NOT NULL,
  voter_role TEXT NOT NULL CHECK (voter_role IN ('drep', 'spo', 'cc')),
  voter_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  stance     TEXT NOT NULL CHECK (stance IN ('support', 'neutral', 'oppose')),
  created_at INTEGER NOT NULL, -- unix seconds
  updated_at INTEGER NOT NULL, -- unix seconds
  PRIMARY KEY (topic_id, voter_role, voter_id)
);

CREATE INDEX idx_draft_temperature_user ON draft_temperature (user_id);
