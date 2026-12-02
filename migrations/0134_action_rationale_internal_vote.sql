-- The internal vote a committee member states in its rationale document
-- (CIP-136 body.internalVote): how many of the people behind the seat voted
-- constitutional, unconstitutional, abstain, or did not vote. Stored as the
-- JSON object of those counts, written by the committee vote-meta sync from the
-- same fetch as the rationale text. NULL means the document carries no counts,
-- which is every DRep and SPO row and every row written before this migration.
ALTER TABLE action_rationale ADD COLUMN internal_vote TEXT;
