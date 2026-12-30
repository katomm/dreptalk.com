-- Queue every action for another vote history sweep. The sweep asked Koios with
-- the wrong id, got an empty list and marked the action as swept without
-- archiving anything. 0 instead of NULL: the vote-change stats only read actions
-- with a marker, and the epoch stats repair pauses while one is NULL.
UPDATE governance_actions SET vote_history_swept_at = 0 WHERE vote_history_swept_at IS NOT NULL;
