-- End-to-end seed: one DRep with a valid CIP-129 id, applied after
-- scripts/seed-dev.sql. The dev seed's DRep ids are readable placeholders,
-- which the delegation tracking rejects, so the delegate test needs a real
-- encoding. The id is drep 0x22 header plus the credential hash in `hex`.
-- Below it, the proposer and co-proposer fixtures of the co-proposer test.
-- LOCAL USE ONLY. Re-runnable. Apply with: npm run db:seed:e2e
DELETE FROM dreps WHERE drep_id = 'drep1yt3wqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqg8jz4t6';
INSERT INTO dreps (drep_id, hex, has_script, status, active, deposit, voting_power, expires_epoch_no, name, slug, bio, image_url, links, anchor_url, anchor_hash, anchor_status, registered_epoch, last_synced_at, created_at) VALUES
  ('drep1yt3wqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqg8jz4t6', 'e2e00000000000000000000000000000000000000000000000000001', 0, 'registered', 1, '500000000', '1000000000000', 340, 'E2E Test DRep', 'e2e-test-drep', 'DRep row for the end-to-end tests.', NULL, '[]', NULL, NULL, 'ok', 300, strftime('%s','now')*1000, strftime('%s','now')*1000);

-- Co-proposer flow (tests/co-proposer.spec.ts). The proposer P is account
-- 2147480001 of the default test mnemonic, its stake address derived with
-- prepareWallet({ accountIndex: 2147480001, networkId: 0 }) from cip30-test-wallet:
--   stake_test1uqrf3k3rjdamuy5f30gxkr9wfzd6dm640dzy52e8x4cvjxcnw98lv
-- The co-proposer is a fresh account per run, the app rate-limits new topics
-- per account. P is the return address of three actions: two open ones with a
-- thread each, one enacted. The cleanup also removes what a previous run wrote:
-- replies in these threads, the drafts written under P's grants, the grants.
DELETE FROM post_reactions WHERE post_id IN (SELECT id FROM posts WHERE topic_id IN (SELECT id FROM topics WHERE id LIKE 'e2e-coprop-%' OR proposer_grant_id IN (SELECT id FROM proposer_grants WHERE proposer_stake_addr = 'stake_test1uqrf3k3rjdamuy5f30gxkr9wfzd6dm640dzy52e8x4cvjxcnw98lv')));
DELETE FROM post_flags WHERE post_id IN (SELECT id FROM posts WHERE topic_id IN (SELECT id FROM topics WHERE id LIKE 'e2e-coprop-%' OR proposer_grant_id IN (SELECT id FROM proposer_grants WHERE proposer_stake_addr = 'stake_test1uqrf3k3rjdamuy5f30gxkr9wfzd6dm640dzy52e8x4cvjxcnw98lv')));
DELETE FROM post_revisions WHERE post_id IN (SELECT id FROM posts WHERE topic_id IN (SELECT id FROM topics WHERE id LIKE 'e2e-coprop-%' OR proposer_grant_id IN (SELECT id FROM proposer_grants WHERE proposer_stake_addr = 'stake_test1uqrf3k3rjdamuy5f30gxkr9wfzd6dm640dzy52e8x4cvjxcnw98lv')));
DELETE FROM notifications WHERE topic_id IN (SELECT id FROM topics WHERE id LIKE 'e2e-coprop-%' OR proposer_grant_id IN (SELECT id FROM proposer_grants WHERE proposer_stake_addr = 'stake_test1uqrf3k3rjdamuy5f30gxkr9wfzd6dm640dzy52e8x4cvjxcnw98lv'));
DELETE FROM activity WHERE topic_id IN (SELECT id FROM topics WHERE id LIKE 'e2e-coprop-%' OR proposer_grant_id IN (SELECT id FROM proposer_grants WHERE proposer_stake_addr = 'stake_test1uqrf3k3rjdamuy5f30gxkr9wfzd6dm640dzy52e8x4cvjxcnw98lv'));
DELETE FROM cip100_docs WHERE topic_id IN (SELECT id FROM topics WHERE id LIKE 'e2e-coprop-%' OR proposer_grant_id IN (SELECT id FROM proposer_grants WHERE proposer_stake_addr = 'stake_test1uqrf3k3rjdamuy5f30gxkr9wfzd6dm640dzy52e8x4cvjxcnw98lv'));
DELETE FROM posts WHERE topic_id IN (SELECT id FROM topics WHERE id LIKE 'e2e-coprop-%' OR proposer_grant_id IN (SELECT id FROM proposer_grants WHERE proposer_stake_addr = 'stake_test1uqrf3k3rjdamuy5f30gxkr9wfzd6dm640dzy52e8x4cvjxcnw98lv'));
DELETE FROM topics WHERE id IN (SELECT id FROM topics WHERE id LIKE 'e2e-coprop-%' OR proposer_grant_id IN (SELECT id FROM proposer_grants WHERE proposer_stake_addr = 'stake_test1uqrf3k3rjdamuy5f30gxkr9wfzd6dm640dzy52e8x4cvjxcnw98lv'));
DELETE FROM proposer_grants WHERE proposer_stake_addr = 'stake_test1uqrf3k3rjdamuy5f30gxkr9wfzd6dm640dzy52e8x4cvjxcnw98lv';
DELETE FROM action_rationale WHERE ga_id = 'e2ec0a000000000000000000000000000000000000000000000000000000c0a1#0';
DELETE FROM drep_votes WHERE ga_id = 'e2ec0a000000000000000000000000000000000000000000000000000000c0a1#0';
DELETE FROM governance_actions WHERE id IN (
  'e2ec0a000000000000000000000000000000000000000000000000000000c0a1#0',
  'e2ec0a000000000000000000000000000000000000000000000000000000c0a2#0',
  'e2ec0a000000000000000000000000000000000000000000000000000000c0a3#0'
);

INSERT INTO topics (id, category_slug, author_id, source, title, slug, pinned, locked, deleted, post_count, last_post_at, created_at) VALUES
  ('e2e-coprop-topic-1', 'governance-actions', 'gov-sync', 'governance', 'PFMS: Bringing Government Scale Adoption to Cardano by Trivolve Tech', 'pfms-bringing-government-scale-adoption-to-cardano-e2ec1', 0, 0, 0, 1, strftime('%s','now')*1000 - 1*86400000, strftime('%s','now')*1000 - 1*86400000),
  ('e2e-coprop-topic-2', 'governance-actions', 'gov-sync', 'governance', 'E2E Second Open Action of the Proposer', 'e2e-second-open-action-of-the-proposer-e2ec2', 0, 0, 0, 1, strftime('%s','now')*1000 - 5*86400000, strftime('%s','now')*1000 - 5*86400000),
  ('e2e-coprop-topic-3', 'governance-actions', 'gov-sync', 'governance', 'E2E Finished Action of the Proposer', 'e2e-finished-action-of-the-proposer-e2ec3', 0, 0, 0, 1, strftime('%s','now')*1000 - 60*86400000, strftime('%s','now')*1000 - 60*86400000);

INSERT INTO governance_actions (id, proposal_id, type, title, abstract, anchor_status, return_address, deposit, submitted_epoch, expiry_epoch, status, authors, submitted_at, topic_id, created_at, last_synced_at) VALUES
  ('e2ec0a000000000000000000000000000000000000000000000000000000c0a1#0', 'gov_action1e2ecoproposerpfmsqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq1', 'TreasuryWithdrawals', 'PFMS: Bringing Government Scale Adoption to Cardano by Trivolve Tech', 'Fixture action for the co-proposer end-to-end test.', 'ok', 'stake_test1uqrf3k3rjdamuy5f30gxkr9wfzd6dm640dzy52e8x4cvjxcnw98lv', '100000000000', 289, 295, 'active', '["Trivolve Tech","Cardano Foundation"]', strftime('%s','now')*1000 - 1*86400000, 'e2e-coprop-topic-1', strftime('%s','now')*1000 - 1*86400000, strftime('%s','now')*1000),
  ('e2ec0a000000000000000000000000000000000000000000000000000000c0a2#0', 'gov_action1e2ecoproposersecondqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq2', 'InfoAction', 'E2E Second Open Action of the Proposer', 'Second open fixture action of the same return address.', 'ok', 'stake_test1uqrf3k3rjdamuy5f30gxkr9wfzd6dm640dzy52e8x4cvjxcnw98lv', '100000000000', 288, 294, 'active', '["Trivolve Tech"]', strftime('%s','now')*1000 - 5*86400000, 'e2e-coprop-topic-2', strftime('%s','now')*1000 - 5*86400000, strftime('%s','now')*1000),
  ('e2ec0a000000000000000000000000000000000000000000000000000000c0a3#0', 'gov_action1e2ecoproposerfinishedqqqqqqqqqqqqqqqqqqqqqqqqqqqq3', 'InfoAction', 'E2E Finished Action of the Proposer', 'Enacted fixture action of the same return address.', 'ok', 'stake_test1uqrf3k3rjdamuy5f30gxkr9wfzd6dm640dzy52e8x4cvjxcnw98lv', '100000000000', 270, 276, 'enacted', NULL, strftime('%s','now')*1000 - 60*86400000, 'e2e-coprop-topic-3', strftime('%s','now')*1000 - 60*86400000, strftime('%s','now')*1000);

INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at) VALUES
  ('e2e-coprop-post-1', 'e2e-coprop-topic-1', 'gov-sync', 'Fixture action for the co-proposer end-to-end test.', '<p>Fixture action for the co-proposer end-to-end test.</p>', strftime('%s','now')*1000 - 1*86400000),
  ('e2e-coprop-post-2', 'e2e-coprop-topic-2', 'gov-sync', 'Second open fixture action of the same return address.', '<p>Second open fixture action of the same return address.</p>', strftime('%s','now')*1000 - 5*86400000),
  ('e2e-coprop-post-3', 'e2e-coprop-topic-3', 'gov-sync', 'Enacted fixture action of the same return address.', '<p>Enacted fixture action of the same return address.</p>', strftime('%s','now')*1000 - 60*86400000);

-- Vote replies (also tests/co-proposer.spec.ts). Three DReps of the dev seed
-- voted on the main action, each with an anchor and a loaded rationale: Liam
-- No and Maya Yes are on chain, Stefan's vote was cast here and still waits for
-- confirmation, so the team can answer only the first two.
INSERT INTO drep_votes (ga_id, voter_role, voter_id, voter_hex, vote, meta_url, meta_hash, block_time, local_status, synced_at) VALUES
  ('e2ec0a000000000000000000000000000000000000000000000000000000c0a1#0', 'DRep', 'drep1seedliamparkq2w4e6r8t0y1u3i5o7p9a1s3d5f7g9h1j3k5l7z9x1c3', '11aa222233334444555566667777888899990000aaaabbbbccccddd1', 'No', 'https://example.org/rationales/liam-pfms.jsonld', 'e2e0000000000000000000000000000000000000000000000000000000000a01', strftime('%s','now') - 6*3600, NULL, strftime('%s','now')*1000),
  ('e2ec0a000000000000000000000000000000000000000000000000000000c0a1#0', 'DRep', 'drep1seedmayaokaforv5b7n9m1q3w5e7r9t1y3u5i7o9p1a3s5d7f9g1h3j5', '22bb333344445555666677778888999900001111aaaabbbbccccddd2', 'Yes', 'https://example.org/rationales/maya-pfms.jsonld', 'e2e0000000000000000000000000000000000000000000000000000000000a02', strftime('%s','now') - 4*3600, NULL, strftime('%s','now')*1000),
  ('e2ec0a000000000000000000000000000000000000000000000000000000c0a1#0', 'DRep', 'drep1seedstefanvolkovk7l9z1x3c5v7b9n1m3q5w7e9r1t3y5u7i9o1p3a5', '33cc444455556666777788889999000011112222aaaabbbbccccddd3', 'Yes', 'https://example.org/rationales/stefan-pfms.jsonld', 'e2e0000000000000000000000000000000000000000000000000000000000a03', NULL, 'pending', strftime('%s','now')*1000);
INSERT INTO action_rationale (ga_id, voter_id, body_html, body_text, source, anchor_url, status, attempts, created_at, fetched_at) VALUES
  ('e2ec0a000000000000000000000000000000000000000000000000000000c0a1#0', 'drep1seedliamparkq2w4e6r8t0y1u3i5o7p9a1s3d5f7g9h1j3k5l7z9x1c3', '<p>The budget has no milestones a DRep could check, so I vote No until it does.</p>', 'The budget has no milestones a DRep could check, so I vote No until it does.', 'onchain', 'https://example.org/rationales/liam-pfms.jsonld', 'ok', 1, strftime('%s','now')*1000 - 6*3600000, strftime('%s','now')*1000),
  ('e2ec0a000000000000000000000000000000000000000000000000000000c0a1#0', 'drep1seedmayaokaforv5b7n9m1q3w5e7r9t1y3u5i7o9p1a3s5d7f9g1h3j5', '<p>Government adoption is worth funding and the team has delivered before.</p>', 'Government adoption is worth funding and the team has delivered before.', 'onchain', 'https://example.org/rationales/maya-pfms.jsonld', 'ok', 1, strftime('%s','now')*1000 - 4*3600000, strftime('%s','now')*1000),
  ('e2ec0a000000000000000000000000000000000000000000000000000000c0a1#0', 'drep1seedstefanvolkovk7l9z1x3c5v7b9n1m3q5w7e9r1t3y5u7i9o1p3a5', '<p>Yes, with a request for quarterly reports.</p>', 'Yes, with a request for quarterly reports.', 'dreptalk', NULL, 'ok', 1, strftime('%s','now')*1000, strftime('%s','now')*1000);

-- DRep group pages (tests/drep-groups.spec.ts). A permissioned group founded at height 0xe2e00a,
-- managed 2 of 3 by the test wallet's DRep key (account 0 of the default test mnemonic, key hash
-- a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa), Alice and Erin, the admission policy
-- the same as the control policy. Bob's request to join at 0xe2e01e is pending, and the wallet DRep
-- opened an approval of it that needs the wallet and Alice: Alice signed, Erin signed as an
-- optional signer. Carol is a registered key DRep outside the group for the founding wizard.
-- Alice, Bob, Carol and Erin are the fixed ed25519 test keys 1, 2, 3 and 5 of the group route tests.
-- The engine rows below were produced by running the group engine and the action routes over this
-- history, so they are consistent with each other. They replace the single drep_group_meta row,
-- which moves the local group index frontier to this fixture history.
DELETE FROM notifications WHERE event_key IN ('e2e-group-join:drep_group1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq8zuq9qq43v6lk', 'group-sign:e2e00000000000000000000000000a01');
INSERT OR REPLACE INTO dreps (drep_id, hex, has_script, status, active, deposit, voting_power, expires_epoch_no, name, slug, bio, image_url, links, anchor_url, anchor_hash, anchor_status, registered_epoch, last_synced_at, created_at) VALUES
  ('drep1y2jmg4g450lced7q9n34rq6d5vjwkm0ugx6h0894u6ur92s9txn3a', 'a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa', 0, 'registered', 1, '500000000', '3000000000000', 340, 'E2E Wallet DRep', 'e2e-wallet-drep', NULL, NULL, '[]', NULL, NULL, 'ok', 300, strftime('%s','now')*1000, strftime('%s','now')*1000),
  ('drep1ygxk54m7j3q6mrkevcunryrwf4p7e68c93cjk8gzxkhlkps6qcwph', '0d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06', 0, 'registered', 1, '500000000', '2000000000000', 340, 'E2E Admin Alice', 'e2e-admin-alice', NULL, NULL, '[]', NULL, NULL, 'ok', 300, strftime('%s','now')*1000, strftime('%s','now')*1000),
  ('drep1yt74jw0m2cq7tdq7aenxmws5cznaz5w5ekdsu9nfrn36nfqv4qv3r', 'fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4', 0, 'registered', 1, '500000000', '1000000000000', 340, 'E2E Admin Erin', 'e2e-admin-erin', NULL, NULL, '[]', NULL, NULL, 'ok', 300, strftime('%s','now')*1000, strftime('%s','now')*1000),
  ('drep1ygqgk3uyfkfgzt7rp50s4jdkl0ecw7xvh2wmsvf2myreq7g9t76dg', '008b47844d92812fc30d1f0ac9b6fbf38778ccba9db8312ad9079079', 0, 'registered', 1, '500000000', '500000000000', 340, 'E2E Applicant Bob', 'e2e-applicant-bob', NULL, NULL, '[]', NULL, NULL, 'ok', 300, strftime('%s','now')*1000, strftime('%s','now')*1000),
  ('drep1y29ftj8dtzpsd65gsc94f6cvvhnhm74en9ufe30xegqg0xg9gts5g', NULL, 0, 'registered', 1, '500000000', '500000000000', 340, 'E2E Cofounder Carol', 'e2e-cofounder-carol', NULL, NULL, '[]', NULL, NULL, 'ok', 300, strftime('%s','now')*1000, strftime('%s','now')*1000);
INSERT OR IGNORE INTO users (id, drep_id, is_drep, is_proposer, is_spo, is_cc, role, status, created_at, last_verified_at) VALUES
  ('drep1y2jmg4g450lced7q9n34rq6d5vjwkm0ugx6h0894u6ur92s9txn3a', 'drep1y2jmg4g450lced7q9n34rq6d5vjwkm0ugx6h0894u6ur92s9txn3a', 1, 0, 0, 0, 'member', 'active', strftime('%s','now')*1000, strftime('%s','now')*1000);
INSERT OR REPLACE INTO drep_group_anchor_refs (hash, tx_hash) VALUES (X'e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2', X'0000000000000000000000000000000000000000000000000000000000e2e00a');
INSERT OR REPLACE INTO drep_group_instances (join_tx, join_ix, group_tx, group_ix, cred, drep_id, mode, joined_h, joined_ti, joined_ph, joined_ix, joined_tx, approved_h, approved_ti, approved_ph, approved_ix, approved_tx, closed_h, closed_ti, closed_ph, closed_ix, closed_tx, close_reason, counted_as, eff_h, eff_ti, eff_ph, eff_ix, eff_tx, eff_reason) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 1, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, X'00a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa', 'drep1y2jmg4g450lced7q9n34rq6d5vjwkm0ugx6h0894u6ur92s9txn3a', 'permissioned', 14868490, 0, 2, 1, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 14868490, 0, 2, 4, X'0000000000000000000000000000000000000000000000000000000000e2e00a', NULL, NULL, NULL, NULL, NULL, NULL, 'open', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT OR REPLACE INTO drep_group_instances (join_tx, join_ix, group_tx, group_ix, cred, drep_id, mode, joined_h, joined_ti, joined_ph, joined_ix, joined_tx, approved_h, approved_ti, approved_ph, approved_ix, approved_tx, closed_h, closed_ti, closed_ph, closed_ix, closed_tx, close_reason, counted_as, eff_h, eff_ti, eff_ph, eff_ix, eff_tx, eff_reason) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 2, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, X'000d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06', 'drep1ygxk54m7j3q6mrkevcunryrwf4p7e68c93cjk8gzxkhlkps6qcwph', 'permissioned', 14868490, 0, 2, 2, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 14868490, 0, 2, 5, X'0000000000000000000000000000000000000000000000000000000000e2e00a', NULL, NULL, NULL, NULL, NULL, NULL, 'open', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT OR REPLACE INTO drep_group_instances (join_tx, join_ix, group_tx, group_ix, cred, drep_id, mode, joined_h, joined_ti, joined_ph, joined_ix, joined_tx, approved_h, approved_ti, approved_ph, approved_ix, approved_tx, closed_h, closed_ti, closed_ph, closed_ix, closed_tx, close_reason, counted_as, eff_h, eff_ti, eff_ph, eff_ix, eff_tx, eff_reason) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 3, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, X'00fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4', 'drep1yt74jw0m2cq7tdq7aenxmws5cznaz5w5ekdsu9nfrn36nfqv4qv3r', 'permissioned', 14868490, 0, 2, 3, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 14868490, 0, 2, 6, X'0000000000000000000000000000000000000000000000000000000000e2e00a', NULL, NULL, NULL, NULL, NULL, NULL, 'open', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT OR REPLACE INTO drep_group_instances (join_tx, join_ix, group_tx, group_ix, cred, drep_id, mode, joined_h, joined_ti, joined_ph, joined_ix, joined_tx, approved_h, approved_ti, approved_ph, approved_ix, approved_tx, closed_h, closed_ti, closed_ph, closed_ix, closed_tx, close_reason, counted_as, eff_h, eff_ti, eff_ph, eff_ix, eff_tx, eff_reason) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e01e', 0, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, X'00008b47844d92812fc30d1f0ac9b6fbf38778ccba9db8312ad9079079', 'drep1ygqgk3uyfkfgzt7rp50s4jdkl0ecw7xvh2wmsvf2myreq7g9t76dg', 'permissioned', 14868510, 0, 2, 0, X'0000000000000000000000000000000000000000000000000000000000e2e01e', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'pending', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT OR REPLACE INTO drep_group_ledger (tx_hash, cert_index, cred, kind, block_height, block_hash, tx_index, block_time, witness, witness_state, witness_attempts, witness_retry_at) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e001', 0, X'00a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa', 'reg', 14868481, X'0000000000000000000000000000000000000000000000000000000000e2e001', 0, 297369620, NULL, 'na', 0, 0);
INSERT OR REPLACE INTO drep_group_ledger (tx_hash, cert_index, cred, kind, block_height, block_hash, tx_index, block_time, witness, witness_state, witness_attempts, witness_retry_at) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e002', 0, X'000d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06', 'reg', 14868482, X'0000000000000000000000000000000000000000000000000000000000e2e002', 0, 297369640, NULL, 'na', 0, 0);
INSERT OR REPLACE INTO drep_group_ledger (tx_hash, cert_index, cred, kind, block_height, block_hash, tx_index, block_time, witness, witness_state, witness_attempts, witness_retry_at) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e003', 0, X'00fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4', 'reg', 14868483, X'0000000000000000000000000000000000000000000000000000000000e2e003', 0, 297369660, NULL, 'na', 0, 0);
INSERT OR REPLACE INTO drep_group_ledger (tx_hash, cert_index, cred, kind, block_height, block_hash, tx_index, block_time, witness, witness_state, witness_attempts, witness_retry_at) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e014', 0, X'00008b47844d92812fc30d1f0ac9b6fbf38778ccba9db8312ad9079079', 'reg', 14868500, X'0000000000000000000000000000000000000000000000000000000000e2e014', 0, 297370000, NULL, 'na', 0, 0);
INSERT OR REPLACE INTO drep_group_meta (id, L, L_hash, R, G_h, G_ti, G_ph, G_ix, G_tx, rec_first_kind, rec_first_above, rec_first_time, rec_then_above, rec_then_time, rec_phase, rebuilding, lib_version, reg_time, reg_offset, probe_active, probe_below, operator_truncate) VALUES (1, 14868520, NULL, 14868520, 14868520, 9007199254740991, 2, 9007199254740991, X'', NULL, NULL, NULL, NULL, NULL, NULL, 0, NULL, NULL, 0, 0, NULL, NULL);
INSERT OR REPLACE INTO drep_group_policy_keys (key, script) VALUES (X'0d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06', X'f9247a21782694bee53b70586b596f3ddc8037ff427bf025d9b6d13a');
INSERT OR REPLACE INTO drep_group_policy_keys (key, script) VALUES (X'a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa', X'f9247a21782694bee53b70586b596f3ddc8037ff427bf025d9b6d13a');
INSERT OR REPLACE INTO drep_group_policy_keys (key, script) VALUES (X'fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4', X'f9247a21782694bee53b70586b596f3ddc8037ff427bf025d9b6d13a');
INSERT OR REPLACE INTO drep_group_queue (tx_hash, idx, subject, at_h, at_ti, at_ph, at_ix, at_tx, group_tx, group_ix, event_json, applied) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 1, X'00a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa', 14868490, 0, 2, 1, X'0000000000000000000000000000000000000000000000000000000000e2e00a', X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, '{"ok":true,"event":{"tag":"join","group":{"local":0},"member":{"kind":"key","hash":"a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa"}}}', 1);
INSERT OR REPLACE INTO drep_group_queue (tx_hash, idx, subject, at_h, at_ti, at_ph, at_ix, at_tx, group_tx, group_ix, event_json, applied) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 2, X'000d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06', 14868490, 0, 2, 2, X'0000000000000000000000000000000000000000000000000000000000e2e00a', X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, '{"ok":true,"event":{"tag":"join","group":{"local":0},"member":{"kind":"key","hash":"0d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06"}}}', 1);
INSERT OR REPLACE INTO drep_group_queue (tx_hash, idx, subject, at_h, at_ti, at_ph, at_ix, at_tx, group_tx, group_ix, event_json, applied) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 3, X'00fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4', 14868490, 0, 2, 3, X'0000000000000000000000000000000000000000000000000000000000e2e00a', X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, '{"ok":true,"event":{"tag":"join","group":{"local":0},"member":{"kind":"key","hash":"fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4"}}}', 1);
INSERT OR REPLACE INTO drep_group_queue (tx_hash, idx, subject, at_h, at_ti, at_ph, at_ix, at_tx, group_tx, group_ix, event_json, applied) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 4, X'00a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa', 14868490, 0, 2, 4, X'0000000000000000000000000000000000000000000000000000000000e2e00a', X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, '{"ok":true,"event":{"tag":"approve","join":{"local":1}}}', 1);
INSERT OR REPLACE INTO drep_group_queue (tx_hash, idx, subject, at_h, at_ti, at_ph, at_ix, at_tx, group_tx, group_ix, event_json, applied) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 5, X'000d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06', 14868490, 0, 2, 5, X'0000000000000000000000000000000000000000000000000000000000e2e00a', X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, '{"ok":true,"event":{"tag":"approve","join":{"local":2}}}', 1);
INSERT OR REPLACE INTO drep_group_queue (tx_hash, idx, subject, at_h, at_ti, at_ph, at_ix, at_tx, group_tx, group_ix, event_json, applied) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 6, X'00fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4', 14868490, 0, 2, 6, X'0000000000000000000000000000000000000000000000000000000000e2e00a', X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, '{"ok":true,"event":{"tag":"approve","join":{"local":3}}}', 1);
INSERT OR REPLACE INTO drep_group_queue (tx_hash, idx, subject, at_h, at_ti, at_ph, at_ix, at_tx, group_tx, group_ix, event_json, applied) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e01e', 0, X'00008b47844d92812fc30d1f0ac9b6fbf38778ccba9db8312ad9079079', 14868510, 0, 2, 0, X'0000000000000000000000000000000000000000000000000000000000e2e01e', X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, '{"ok":true,"event":{"tag":"join","group":{"txHash":"0000000000000000000000000000000000000000000000000000000000e2e00a","index":0},"member":{"kind":"key","hash":"008b47844d92812fc30d1f0ac9b6fbf38778ccba9db8312ad9079079"}}}', 1);
INSERT OR REPLACE INTO drep_group_scripts (hash, at_h, at_ti, at_ph, at_ix, at_tx, bytes, display_json) VALUES (X'f9247a21782694bee53b70586b596f3ddc8037ff427bf025d9b6d13a', 14868490, 0, 1, -1, X'0000000000000000000000000000000000000000000000000000000000e2e00a', X'830302838200581c0d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb068200581ca5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa8200581cfd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4', '{"type":"nOfK","n":"2","scripts":[{"type":"sig","keyHash":"0d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06"},{"type":"sig","keyHash":"a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa"},{"type":"sig","keyHash":"fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4"}]}');
INSERT OR REPLACE INTO drep_group_tracked (cred, seq, known, history_done, solo, history_offset, pending_witness, gen, found_h, found_ti, found_ph, found_ix, found_tx, applied_h, applied_ti, applied_ph, applied_ix, applied_tx, next_h, next_ti, next_ph, next_ix, next_tx, retiring, retired_at_h, retired_at_ti, retired_at_ph, retired_at_ix, retired_at_tx) VALUES (X'00a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa', 1, 1, 1, 0, 0, 0, 1, NULL, NULL, NULL, NULL, NULL, 14868490, 0, 2, 4, X'0000000000000000000000000000000000000000000000000000000000e2e00a', NULL, NULL, NULL, NULL, NULL, 0, NULL, NULL, NULL, NULL, NULL);
INSERT OR REPLACE INTO drep_group_tracked (cred, seq, known, history_done, solo, history_offset, pending_witness, gen, found_h, found_ti, found_ph, found_ix, found_tx, applied_h, applied_ti, applied_ph, applied_ix, applied_tx, next_h, next_ti, next_ph, next_ix, next_tx, retiring, retired_at_h, retired_at_ti, retired_at_ph, retired_at_ix, retired_at_tx) VALUES (X'000d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06', 2, 1, 1, 0, 0, 0, 1, NULL, NULL, NULL, NULL, NULL, 14868490, 0, 2, 5, X'0000000000000000000000000000000000000000000000000000000000e2e00a', NULL, NULL, NULL, NULL, NULL, 0, NULL, NULL, NULL, NULL, NULL);
INSERT OR REPLACE INTO drep_group_tracked (cred, seq, known, history_done, solo, history_offset, pending_witness, gen, found_h, found_ti, found_ph, found_ix, found_tx, applied_h, applied_ti, applied_ph, applied_ix, applied_tx, next_h, next_ti, next_ph, next_ix, next_tx, retiring, retired_at_h, retired_at_ti, retired_at_ph, retired_at_ix, retired_at_tx) VALUES (X'00fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4', 3, 1, 1, 0, 0, 0, 1, NULL, NULL, NULL, NULL, NULL, 14868490, 0, 2, 6, X'0000000000000000000000000000000000000000000000000000000000e2e00a', NULL, NULL, NULL, NULL, NULL, 0, NULL, NULL, NULL, NULL, NULL);
INSERT OR REPLACE INTO drep_group_tracked (cred, seq, known, history_done, solo, history_offset, pending_witness, gen, found_h, found_ti, found_ph, found_ix, found_tx, applied_h, applied_ti, applied_ph, applied_ix, applied_tx, next_h, next_ti, next_ph, next_ix, next_tx, retiring, retired_at_h, retired_at_ti, retired_at_ph, retired_at_ix, retired_at_tx) VALUES (X'00008b47844d92812fc30d1f0ac9b6fbf38778ccba9db8312ad9079079', 4, 1, 1, 0, 0, 0, 1, NULL, NULL, NULL, NULL, NULL, 14868510, 0, 2, 0, X'0000000000000000000000000000000000000000000000000000000000e2e01e', NULL, NULL, NULL, NULL, NULL, 0, NULL, NULL, NULL, NULL, NULL);
INSERT OR REPLACE INTO drep_group_trim_due (group_tx, group_ix, oldest_h) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, 14868490);
INSERT OR REPLACE INTO drep_group_tx_context (tx_hash, block_height, tx_index, signers, required_signers, invalid_before, invalid_hereafter) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 14868490, 0, X'a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa0d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4', X'a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa0d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4', NULL, NULL);
INSERT OR REPLACE INTO drep_group_tx_context (tx_hash, block_height, tx_index, signers, required_signers, invalid_before, invalid_hereafter) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e01e', 14868510, 0, X'008b47844d92812fc30d1f0ac9b6fbf38778ccba9db8312ad9079079', X'008b47844d92812fc30d1f0ac9b6fbf38778ccba9db8312ad9079079', NULL, NULL);
INSERT OR REPLACE INTO drep_group_txs (tx_hash, block_height, block_hash, tx_index, marker, payload, required_signers, witness_key_hashes, invalid_before, invalid_hereafter, is_valid, payload_repeated, bytes, refetch, refetch_attempts) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 14868490, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, 0, X'a300010187850001581cf9247a21782694bee53b70586b596f3ddc8037ff427bf025d9b6d13a581cf9247a21782694bee53b70586b596f3ddc8037ff427bf025d9b6d13a8281782368747470733a2f2f6578616d706c652e746573742f6532652d67726f75702e6a736f6e5820e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2830381008200581ca5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa830381008200581c0d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06830381008200581cfd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a48204810182048102820481030281825840830302838200581c0d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb068200581ca5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb55824e6b832aa8200581cfd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4', X'a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa0d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4', X'a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa0d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4', NULL, NULL, 1, 0, 368, 0, 0);
INSERT OR REPLACE INTO drep_group_txs (tx_hash, block_height, block_hash, tx_index, marker, payload, required_signers, witness_key_hashes, invalid_before, invalid_hereafter, is_valid, payload_repeated, bytes, refetch, refetch_attempts) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e01e', 14868510, X'0000000000000000000000000000000000000000000000000000000000e2e01e', 0, 0, X'a20001018183038258200000000000000000000000000000000000000000000000000000000000e2e00a008200581c008b47844d92812fc30d1f0ac9b6fbf38778ccba9db8312ad9079079', X'008b47844d92812fc30d1f0ac9b6fbf38778ccba9db8312ad9079079', X'008b47844d92812fc30d1f0ac9b6fbf38778ccba9db8312ad9079079', NULL, NULL, 1, 0, 75, 0, 0);
INSERT OR REPLACE INTO drep_group_verdicts (tx_hash, idx, group_tx, group_ix, at_h, at_ti, at_ph, at_ix, at_tx, tag, valid, reason, subject) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, 14868490, 0, 2, 0, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 'create', 1, NULL, NULL);
INSERT OR REPLACE INTO drep_group_verdicts (tx_hash, idx, group_tx, group_ix, at_h, at_ti, at_ph, at_ix, at_tx, tag, valid, reason, subject) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 1, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, 14868490, 0, 2, 1, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 'join', 1, NULL, X'00a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa');
INSERT OR REPLACE INTO drep_group_verdicts (tx_hash, idx, group_tx, group_ix, at_h, at_ti, at_ph, at_ix, at_tx, tag, valid, reason, subject) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 4, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, 14868490, 0, 2, 4, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 'approve', 1, NULL, X'00a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa');
INSERT OR REPLACE INTO drep_group_verdicts (tx_hash, idx, group_tx, group_ix, at_h, at_ti, at_ph, at_ix, at_tx, tag, valid, reason, subject) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 2, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, 14868490, 0, 2, 2, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 'join', 1, NULL, X'000d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06');
INSERT OR REPLACE INTO drep_group_verdicts (tx_hash, idx, group_tx, group_ix, at_h, at_ti, at_ph, at_ix, at_tx, tag, valid, reason, subject) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 5, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, 14868490, 0, 2, 5, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 'approve', 1, NULL, X'000d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06');
INSERT OR REPLACE INTO drep_group_verdicts (tx_hash, idx, group_tx, group_ix, at_h, at_ti, at_ph, at_ix, at_tx, tag, valid, reason, subject) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 3, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, 14868490, 0, 2, 3, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 'join', 1, NULL, X'00fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4');
INSERT OR REPLACE INTO drep_group_verdicts (tx_hash, idx, group_tx, group_ix, at_h, at_ti, at_ph, at_ix, at_tx, tag, valid, reason, subject) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 6, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, 14868490, 0, 2, 6, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 'approve', 1, NULL, X'00fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4');
INSERT OR REPLACE INTO drep_group_verdicts (tx_hash, idx, group_tx, group_ix, at_h, at_ti, at_ph, at_ix, at_tx, tag, valid, reason, subject) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e01e', 0, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, 14868510, 0, 2, 0, X'0000000000000000000000000000000000000000000000000000000000e2e01e', 'join', 1, NULL, X'00008b47844d92812fc30d1f0ac9b6fbf38778ccba9db8312ad9079079');
INSERT OR REPLACE INTO drep_group_versions (group_tx, group_ix, at_h, at_ti, at_ph, at_ix, at_tx, mode, control, admission, profile_url, profile_hash, seq, status, created_h, created_ti, created_ph, created_ix, created_tx, profile_set_h, profile_set_ti, profile_set_ph, profile_set_ix, profile_set_tx) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, 14868490, 0, 2, 0, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 'permissioned', X'f9247a21782694bee53b70586b596f3ddc8037ff427bf025d9b6d13a', X'f9247a21782694bee53b70586b596f3ddc8037ff427bf025d9b6d13a', 'https://example.test/e2e-group.json', X'e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2', '0', 'active', 14868490, 0, 2, 0, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 14868490, 0, 2, 0, X'0000000000000000000000000000000000000000000000000000000000e2e00a');
INSERT OR REPLACE INTO drep_groups (group_tx, group_ix, cur_h, cur_ti, cur_ph, cur_ix, cur_tx, mode, control, admission, profile_url, profile_hash, seq, status, created_h, created_ti, created_ph, created_ix, created_tx, profile_set_h, profile_set_ti, profile_set_ph, profile_set_ix, profile_set_tx, dissolved_h, dissolved_ti, dissolved_ph, dissolved_ix, dissolved_tx, members, pending, former, applied_events, not_applied_events, trimmed_applied, trimmed_not_applied, member_power, closing, gen) VALUES (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, 14868490, 0, 2, 0, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 'permissioned', X'f9247a21782694bee53b70586b596f3ddc8037ff427bf025d9b6d13a', X'f9247a21782694bee53b70586b596f3ddc8037ff427bf025d9b6d13a', 'https://example.test/e2e-group.json', X'e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2', '0', 'active', 14868490, 0, 2, 0, X'0000000000000000000000000000000000000000000000000000000000e2e00a', 14868490, 0, 2, 0, X'0000000000000000000000000000000000000000000000000000000000e2e00a', NULL, NULL, NULL, NULL, NULL, 3, 1, 0, 8, 0, 0, 0, 0, 0, 2);
-- The approval row keeps the 34 byte group id form it was stored with before the one byte index, the readers match every form.
INSERT OR REPLACE INTO pending_multisig_tx (id, drep_id, action, action_params, unsigned_tx_cbor, body_hash, native_script, witnesses, status, tx_hash, created_by, created_at, expires_at, subject_kind, required_signers, invalid_hereafter, fee_inputs, fee_pay_keys, event_count, control_slot, profile_hash, resolution, resolved_at, resolved_h, never_included_at, spent_seen_h, cancelled_at) VALUES ('e2e00000000000000000000000000a01', 'drep_group1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq8zuq9qqqqc2ldj9', 'group_approve', '{"kind":"group_approve","group":"drep_group1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq8zuq9qqqqc2ldj9","joins":["0000000000000000000000000000000000000000000000000000000000e2e01e#0"]}', '84a60081825820f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f100018182581d60257142d4d679c6c25ac4927eb220a86fa03e0b07c04d4310961ec9ec1a004c4b40021a00030d40031a0011e5400758209b2d05a1c6090c925eeb4e913dc728fc5528a424e37d0be05801fbfe488041c10e82581c0d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06581ca5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aaa0f5a11920e0a20001018182048258200000000000000000000000000000000000000000000000000000000000e2e01e00', '31e13c60e163c38cd6d9a5799419f9d4cc497a4015f6c8be05c04f4c99fb6504', '{"type":"nOfK","n":"2","scripts":[{"type":"sig","keyHash":"0d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06"},{"type":"sig","keyHash":"a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa"},{"type":"sig","keyHash":"fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4"}]}', '[{"key_hash":"0d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06","witness_hex":"a100d90102818258208a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c5840e4e3793a496c9378f3fbfeff4261ba824c52abce4fcd353da6b76785a216e34ebd2ea9a77fe7851d2d5fa0215b415eb2a2e9690291e4c01ab27c0600444f8606","role":"signer"},{"key_hash":"fd5939fb5601e5b41eee666dba14c0a7d151d4cd9b0e16691ce3a9a4","witness_hex":"a100d90102818258206e7a1cdd29b0b78fd13af4c5598feff4ef2a97166e3ca6f2e4fbfccd80505bf1584024691d43dd7c9c0994ac0251d7a1555c02303a9df70b16a7275d24a84ea565baf203738926b19494b4638be29e5bebfcf16efc613cf6c010f6d2069c02aec701","role":"signer"}]', 'collecting', NULL, 'drep1y2jmg4g450lced7q9n34rq6d5vjwkm0ugx6h0894u6ur92s9txn3a', CAST(strftime('%s','now') AS INTEGER), CAST(strftime('%s','now') AS INTEGER) + 172800, 'group', '["0d6a577e9441ad8ed9663931906e4d43ece8f82c712b1d0235affb06","a5b45515a3ff8cb7c02ce351834da324eb6dfc41b5779cb5e6b832aa"]', 1172800, '[{"txHash":"f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1","index":0}]', '["257142d4d679c6c25ac4927eb220a86fa03e0b07c04d4310961ec9ec"]', 1, 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
INSERT OR REPLACE INTO drep_group_profiles (group_tx, group_ix, profile_url, data_hash, status, name, description, website, charter, payment_addresses_json, fetched_at) VALUES
  (X'0000000000000000000000000000000000000000000000000000000000e2e00a', 0, 'https://example.test/e2e-group.json', X'e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2', 'ok', 'E2E Permissioned Council', 'Three DReps who confirm every member.', 'https://example.test', NULL, '[]', strftime('%s','now')*1000);
-- The voting power of the three active members, which the power job would add up.
UPDATE drep_groups SET member_power = 6000000000000 WHERE group_tx = X'0000000000000000000000000000000000000000000000000000000000e2e00a' AND group_ix = 0;
-- The instances above come before their group row, so their triggers found no group to count in.
-- The listing count is taken from the stored leads once the group row exists.
UPDATE drep_groups SET counted_members = (SELECT COUNT(*) FROM drep_group_leads l
    WHERE l.group_tx = drep_groups.group_tx AND l.group_ix = drep_groups.group_ix)
  WHERE group_tx = X'0000000000000000000000000000000000000000000000000000000000e2e00a' AND group_ix = 0;
-- A dreps write while an instance is open queues the DRep for the power job, which this fixture does not run.
DELETE FROM drep_group_power_changes WHERE drep_id IN ('drep1y2jmg4g450lced7q9n34rq6d5vjwkm0ugx6h0894u6ur92s9txn3a', 'drep1ygxk54m7j3q6mrkevcunryrwf4p7e68c93cjk8gzxkhlkps6qcwph', 'drep1yt74jw0m2cq7tdq7aenxmws5cznaz5w5ekdsu9nfrn36nfqv4qv3r', 'drep1ygqgk3uyfkfgzt7rp50s4jdkl0ecw7xvh2wmsvf2myreq7g9t76dg');
INSERT INTO notifications (id, recipient_id, type, event_key, payload, created_at) VALUES
  ('e2e-group-notif-join', 'drep1y2jmg4g450lced7q9n34rq6d5vjwkm0ugx6h0894u6ur92s9txn3a', 'group_join_request', 'e2e-group-join:drep_group1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq8zuq9qq43v6lk', '{"groupId":"drep_group1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq8zuq9qq43v6lk","groupName":"E2E Permissioned Council","memberName":"E2E Applicant Bob"}', strftime('%s','now')*1000 - 60000),
  ('e2e-group-notif-sign', 'drep1y2jmg4g450lced7q9n34rq6d5vjwkm0ugx6h0894u6ur92s9txn3a', 'group_signature_request', 'group-sign:e2e00000000000000000000000000a01', '{"groupId":"drep_group1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq8zuq9qq43v6lk","groupName":"E2E Permissioned Council","actionId":"e2e00000000000000000000000000a01","summary":"Approve E2E Applicant Bob"}', strftime('%s','now')*1000);

-- Thread map (tests/thread-map.spec.ts). Three plain budget topics and one
-- governance action with a long discussion. The posts are generated with a
-- counter so the fixture stays short. Bodies are a word repeated n times
-- (hex(zeroblob(n)) gives n "00" pairs). Reply schema: a direct reply has
-- parent_post_id and reply_to_post_id on the top-level post, a depth-2 reply
-- keeps parent_post_id on the top-level post and points reply_to_post_id at
-- the reply it answers.
DELETE FROM post_reactions WHERE post_id LIKE 'e2e-tmap-%';
DELETE FROM notifications WHERE topic_id LIKE 'e2e-tmap-%';
DELETE FROM activity WHERE topic_id LIKE 'e2e-tmap-%';
DELETE FROM posts WHERE topic_id LIKE 'e2e-tmap-%';
DELETE FROM topics WHERE id LIKE 'e2e-tmap-%';
DELETE FROM governance_actions WHERE id = 'e2e7a0000000000000000000000000000000000000000000000000000000e7a1#0';
DELETE FROM governance_actions WHERE id = 'e2e7a0000000000000000000000000000000000000000000000000000000e7a2#0';

INSERT INTO topics (id, category_slug, author_id, source, title, slug, pinned, locked, deleted, post_count, last_post_at, created_at) VALUES
  ('e2e-tmap-long', 'budget', 'drep1seedadahernandezxq8f7w2lk9p3m5r6t0v4y7c2e5h8j1n4q7s0u3w6', 'user', 'E2E Thread Map Long Thread', 'e2e-thread-map-long-thread-e2e7a1', 0, 0, 0, 30, strftime('%s','now')*1000 - 1*86400000, strftime('%s','now')*1000 - 10*86400000),
  ('e2e-tmap-words', 'budget', 'drep1seedliamparkq2w4e6r8t0y1u3i5o7p9a1s3d5f7g9h1j3k5l7z9x1c3', 'user', 'E2E Thread Map Few Long Posts', 'e2e-thread-map-few-long-posts-e2e7a2', 0, 0, 0, 4, strftime('%s','now')*1000 - 1*86400000, strftime('%s','now')*1000 - 10*86400000),
  ('e2e-tmap-short', 'budget', 'drep1seedmayaokaforv5b7n9m1q3w5e7r9t1y3u5i7o9p1a3s5d7f9g1h3j5', 'user', 'E2E Thread Map Short Thread', 'e2e-thread-map-short-thread-e2e7a3', 0, 0, 0, 3, strftime('%s','now')*1000 - 1*86400000, strftime('%s','now')*1000 - 10*86400000),
  ('e2e-tmap-ga', 'governance-actions', 'gov-sync', 'governance', 'E2E Thread Map Governance Action', 'e2e-thread-map-governance-action-e2e7a4', 0, 0, 0, 26, strftime('%s','now')*1000 - 1*86400000, strftime('%s','now')*1000 - 10*86400000);

INSERT INTO governance_actions (id, proposal_id, type, title, abstract, anchor_status, return_address, deposit, submitted_epoch, expiry_epoch, status, authors, submitted_at, topic_id, created_at, last_synced_at) VALUES
  ('e2e7a0000000000000000000000000000000000000000000000000000000e7a1#0', 'gov_action1e2ethreadmapgovernanceqqqqqqqqqqqqqqqqqqqqqqqqqq1', 'InfoAction', 'E2E Thread Map Governance Action', 'Fixture action with a long discussion for the thread map test.', 'ok', NULL, '100000000000', 288, 294, 'active', '["E2E"]', strftime('%s','now')*1000 - 10*86400000, 'e2e-tmap-ga', strftime('%s','now')*1000 - 10*86400000, strftime('%s','now')*1000);

-- Five seeded DReps take turns as authors, the first one opens the long topic.
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 30),
authors(k, id) AS (VALUES
  (0, 'drep1seedadahernandezxq8f7w2lk9p3m5r6t0v4y7c2e5h8j1n4q7s0u3w6'),
  (1, 'drep1seedliamparkq2w4e6r8t0y1u3i5o7p9a1s3d5f7g9h1j3k5l7z9x1c3'),
  (2, 'drep1seedmayaokaforv5b7n9m1q3w5e7r9t1y3u5i7o9p1a3s5d7f9g1h3j5'),
  (3, 'drep1seedstefanvolkovk7l9z1x3c5v7b9n1m3q5w7e9r1t3y5u7i9o1p3a5'),
  (4, 'drep1seedanonskepticd3f5g7h9j1k3l5z7x9c1v3b5n7m9q1w3e5r7t9y1u3')),
rows AS (
  SELECT i,
    'e2e-tmap-long-' || printf('%02d', i) AS id,
    CASE WHEN i IN (4, 5, 6) THEN 'e2e-tmap-long-03' WHEN i IN (10, 11, 12) THEN 'e2e-tmap-long-09' END AS parent,
    CASE WHEN i IN (4, 5) THEN 'e2e-tmap-long-03' WHEN i = 6 THEN 'e2e-tmap-long-05' WHEN i IN (10, 11, 12) THEN 'e2e-tmap-long-09' END AS reply_to,
    CASE WHEN i = 7 THEN 900 ELSE 40 + (i * 37) % 160 END AS words
  FROM n)
INSERT INTO posts (id, topic_id, author_id, body_md, body_html, parent_post_id, reply_to_post_id, created_at)
SELECT rows.id, 'e2e-tmap-long', authors.id,
  trim(replace(hex(zeroblob(words)), '00', 'budget ')),
  '<p>Post ' || i || ' ' || trim(replace(hex(zeroblob(words)), '00', 'budget ')) || '</p>',
  parent, reply_to, strftime('%s','now')*1000 - 10*86400000 + i * 3600000
FROM rows JOIN authors ON authors.k = (i - 1) % 5;

WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 4)
INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at)
SELECT 'e2e-tmap-words-' || i, 'e2e-tmap-words',
  CASE WHEN i = 1 THEN 'drep1seedliamparkq2w4e6r8t0y1u3i5o7p9a1s3d5f7g9h1j3k5l7z9x1c3' ELSE 'drep1seedstefanvolkovk7l9z1x3c5v7b9n1m3q5w7e9r1t3y5u7i9o1p3a5' END,
  trim(replace(hex(zeroblob(900)), '00', 'treasury ')),
  '<p>' || trim(replace(hex(zeroblob(900)), '00', 'treasury ')) || '</p>',
  strftime('%s','now')*1000 - 10*86400000 + i * 3600000
FROM n;

WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3)
INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at)
SELECT 'e2e-tmap-short-' || i, 'e2e-tmap-short', 'drep1seedmayaokaforv5b7n9m1q3w5e7r9t1y3u5i7o9p1a3s5d7f9g1h3j5',
  'A short post.', '<p>A short post.</p>', strftime('%s','now')*1000 - 10*86400000 + i * 3600000
FROM n;

-- Governance discussion: the system opener plus 25 posts of a few hundred
-- words, so the post column is clearly taller than the action's sidebar.
INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at) VALUES
  ('e2e-tmap-ga-00', 'e2e-tmap-ga', 'gov-sync', 'Fixture action with a long discussion for the thread map test.', '<p>Fixture action with a long discussion for the thread map test.</p>', strftime('%s','now')*1000 - 10*86400000);
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 25),
authors(k, id) AS (VALUES
  (0, 'drep1seedadahernandezxq8f7w2lk9p3m5r6t0v4y7c2e5h8j1n4q7s0u3w6'),
  (1, 'drep1seedliamparkq2w4e6r8t0y1u3i5o7p9a1s3d5f7g9h1j3k5l7z9x1c3'),
  (2, 'drep1seedmayaokaforv5b7n9m1q3w5e7r9t1y3u5i7o9p1a3s5d7f9g1h3j5'),
  (3, 'drep1seedstefanvolkovk7l9z1x3c5v7b9n1m3q5w7e9r1t3y5u7i9o1p3a5'),
  (4, 'drep1seedanonskepticd3f5g7h9j1k3l5z7x9c1v3b5n7m9q1w3e5r7t9y1u3'))
INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at)
SELECT 'e2e-tmap-ga-' || printf('%02d', i), 'e2e-tmap-ga', authors.id,
  trim(replace(hex(zeroblob(300)), '00', 'governance ')),
  '<p>' || trim(replace(hex(zeroblob(300)), '00', 'governance ')) || '</p>',
  strftime('%s','now')*1000 - 10*86400000 + i * 3600000
FROM n JOIN authors ON authors.k = (i - 1) % 5;

-- Thread paging (tests/thread-paging.spec.ts). A page holds 50 top-level
-- posts: one plain topic with exactly 50, one with 60 (so the second page is
-- long enough for the thread map) and a reply under post 53, and a governance
-- action whose discussion has the system opener plus 59 posts. The topic ids
-- match the e2e-tmap- cleanup above. The post ids have the UUID shape of real
-- post ids, which the post location endpoint insists on.
INSERT INTO topics (id, category_slug, author_id, source, title, slug, pinned, locked, deleted, post_count, last_post_at, created_at) VALUES
  ('e2e-tmap-p50', 'budget', 'drep1seedadahernandezxq8f7w2lk9p3m5r6t0v4y7c2e5h8j1n4q7s0u3w6', 'user', 'E2E Thread Paging Fifty', 'e2e-thread-paging-fifty-e2e7a5', 0, 0, 0, 50, strftime('%s','now')*1000 - 1*86400000, strftime('%s','now')*1000 - 10*86400000),
  ('e2e-tmap-p60', 'budget', 'drep1seedadahernandezxq8f7w2lk9p3m5r6t0v4y7c2e5h8j1n4q7s0u3w6', 'user', 'E2E Thread Paging Sixty', 'e2e-thread-paging-sixty-e2e7a6', 0, 0, 0, 61, strftime('%s','now')*1000 - 1*86400000, strftime('%s','now')*1000 - 10*86400000),
  ('e2e-tmap-gap', 'governance-actions', 'gov-sync', 'governance', 'E2E Thread Paging Governance Action', 'e2e-thread-paging-governance-e2e7a7', 0, 0, 0, 60, strftime('%s','now')*1000 - 1*86400000, strftime('%s','now')*1000 - 10*86400000);

INSERT INTO governance_actions (id, proposal_id, type, title, abstract, anchor_status, return_address, deposit, submitted_epoch, expiry_epoch, status, authors, submitted_at, topic_id, created_at, last_synced_at) VALUES
  ('e2e7a0000000000000000000000000000000000000000000000000000000e7a2#0', 'gov_action1e2ethreadpaginggovernanceqqqqqqqqqqqqqqqqqqqqqq2', 'InfoAction', 'E2E Thread Paging Governance Action', 'Fixture action with a two-page discussion for the paging test.', 'ok', NULL, '100000000000', 288, 294, 'active', '["E2E"]', strftime('%s','now')*1000 - 10*86400000, 'e2e-tmap-gap', strftime('%s','now')*1000 - 10*86400000, strftime('%s','now')*1000);

WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60),
authors(k, id) AS (VALUES
  (0, 'drep1seedadahernandezxq8f7w2lk9p3m5r6t0v4y7c2e5h8j1n4q7s0u3w6'),
  (1, 'drep1seedliamparkq2w4e6r8t0y1u3i5o7p9a1s3d5f7g9h1j3k5l7z9x1c3'),
  (2, 'drep1seedmayaokaforv5b7n9m1q3w5e7r9t1y3u5i7o9p1a3s5d7f9g1h3j5'),
  (3, 'drep1seedstefanvolkovk7l9z1x3c5v7b9n1m3q5w7e9r1t3y5u7i9o1p3a5'),
  (4, 'drep1seedanonskepticd3f5g7h9j1k3l5z7x9c1v3b5n7m9q1w3e5r7t9y1u3')),
topics_n(topic, prefix, top) AS (VALUES ('e2e-tmap-p50', 'e2e7a500-0000-4000-8000-', 50), ('e2e-tmap-p60', 'e2e7a600-0000-4000-8000-', 60))
INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at)
SELECT prefix || printf('%012d', i), topic, authors.id,
  'Post ' || i || ' ' || trim(replace(hex(zeroblob(10)), '00', 'paging ')),
  '<p>Post ' || i || ' ' || trim(replace(hex(zeroblob(10)), '00', 'paging ')) || '</p>',
  strftime('%s','now')*1000 - 10*86400000 + i * 3600000
FROM topics_n JOIN n ON i <= top JOIN authors ON authors.k = (i - 1) % 5;

INSERT INTO posts (id, topic_id, author_id, body_md, body_html, parent_post_id, reply_to_post_id, created_at) VALUES
  ('e2e7a600-0000-4000-8000-000000000a01', 'e2e-tmap-p60', 'drep1seedliamparkq2w4e6r8t0y1u3i5o7p9a1s3d5f7g9h1j3k5l7z9x1c3', 'A reply on the second page.', '<p>A reply on the second page.</p>', 'e2e7a600-0000-4000-8000-000000000053', 'e2e7a600-0000-4000-8000-000000000053', strftime('%s','now')*1000 - 2*86400000);

INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at) VALUES
  ('e2e7a700-0000-4000-8000-000000000000', 'e2e-tmap-gap', 'gov-sync', 'Fixture action with a two-page discussion for the paging test.', '<p>Fixture action with a two-page discussion for the paging test.</p>', strftime('%s','now')*1000 - 10*86400000);
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 59),
authors(k, id) AS (VALUES
  (0, 'drep1seedadahernandezxq8f7w2lk9p3m5r6t0v4y7c2e5h8j1n4q7s0u3w6'),
  (1, 'drep1seedliamparkq2w4e6r8t0y1u3i5o7p9a1s3d5f7g9h1j3k5l7z9x1c3'),
  (2, 'drep1seedmayaokaforv5b7n9m1q3w5e7r9t1y3u5i7o9p1a3s5d7f9g1h3j5'),
  (3, 'drep1seedstefanvolkovk7l9z1x3c5v7b9n1m3q5w7e9r1t3y5u7i9o1p3a5'),
  (4, 'drep1seedanonskepticd3f5g7h9j1k3l5z7x9c1v3b5n7m9q1w3e5r7t9y1u3'))
INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at)
SELECT 'e2e7a700-0000-4000-8000-' || printf('%012d', i), 'e2e-tmap-gap', authors.id,
  'Post ' || i || ' ' || trim(replace(hex(zeroblob(10)), '00', 'paging ')),
  '<p>Post ' || i || ' ' || trim(replace(hex(zeroblob(10)), '00', 'paging ')) || '</p>',
  strftime('%s','now')*1000 - 10*86400000 + i * 3600000
FROM n JOIN authors ON authors.k = (i - 1) % 5;

-- CIP-0185 Governance Action Addendums (tests/addendums.spec.ts).
DELETE FROM ga_addendum_anchors WHERE ga_id = 'e2ea000000000000000000000000000000000000000000000000000000000001#0';
DELETE FROM ga_addendums WHERE ga_id = 'e2ea000000000000000000000000000000000000000000000000000000000001#0';
DELETE FROM ga_action_author_sets WHERE ga_id = 'e2ea000000000000000000000000000000000000000000000000000000000001#0';
DELETE FROM posts WHERE topic_id = 'e2e-addendum-topic-1';
DELETE FROM topics WHERE id = 'e2e-addendum-topic-1';
DELETE FROM governance_actions WHERE id = 'e2ea000000000000000000000000000000000000000000000000000000000001#0';

INSERT INTO topics (id, category_slug, author_id, source, title, slug, pinned, locked, deleted, post_count, last_post_at, created_at) VALUES
  ('e2e-addendum-topic-1', 'governance-actions', 'gov-sync', 'governance', 'E2E Governance Action With Addendums', 'e2e-addendums-fixture-action', 0, 0, 0, 1, strftime('%s','now')*1000 - 2*86400000, strftime('%s','now')*1000 - 2*86400000);

INSERT INTO governance_actions (id, proposal_id, type, title, abstract, anchor_url, anchor_hash, anchor_status, return_address, deposit, submitted_epoch, expiry_epoch, status, authors, submitted_at, topic_id, created_at, last_synced_at) VALUES
  ('e2ea000000000000000000000000000000000000000000000000000000000001#0', NULL, 'InfoAction', 'E2E Governance Action With Addendums', 'Fixture action carrying CIP-0185 addendums for end-to-end verification.', NULL, NULL, 'missing', NULL, '100000000000', 289, 295, 'active', '[]', strftime('%s','now') - 2*86400, 'e2e-addendum-topic-1', strftime('%s','now')*1000 - 2*86400000, strftime('%s','now')*1000);

INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at) VALUES
  ('e2e-addendum-post-1', 'e2e-addendum-topic-1', 'gov-sync', 'Fixture action carrying CIP-0185 addendums for end-to-end verification.', '<p>Fixture action carrying CIP-0185 addendums for end-to-end verification.</p>', strftime('%s','now')*1000 - 2*86400000);

INSERT INTO ga_action_author_sets (ga_id, anchor_url, anchor_hash, status, author_keys_json, onchain_mismatch, onchain_mismatch_reason, attempts, verified_at, updated_at) VALUES
  ('e2ea000000000000000000000000000000000000000000000000000000000001#0', NULL, NULL, 'no-anchor', '[]', 0, NULL, 1, NULL, strftime('%s','now'));

-- A second fixture action without metadata whose deposit returns to proposer Q,
-- so Q may publish an addendum hosted on DRepTalk (tests/addendums.spec.ts).
-- Q is account 2147480002 of the default test mnemonic, derived like P above:
--   stake_test1upjdcg0y4rdda2qak5aje9k3cfpf0rtr4fh78ja0w82dnuqawam7n
DELETE FROM addendum_docs WHERE ga_id = 'e2ea000000000000000000000000000000000000000000000000000000000002#0';
DELETE FROM ga_action_author_sets WHERE ga_id = 'e2ea000000000000000000000000000000000000000000000000000000000002#0';
DELETE FROM posts WHERE topic_id = 'e2e-addendum-topic-2';
DELETE FROM topics WHERE id = 'e2e-addendum-topic-2';
DELETE FROM governance_actions WHERE id = 'e2ea000000000000000000000000000000000000000000000000000000000002#0';

INSERT INTO topics (id, category_slug, author_id, source, title, slug, pinned, locked, deleted, post_count, last_post_at, created_at) VALUES
  ('e2e-addendum-topic-2', 'governance-actions', 'gov-sync', 'governance', 'E2E Governance Action For Proposer Addendums', 'e2e-addendums-proposer-action', 0, 0, 0, 1, strftime('%s','now')*1000 - 2*86400000, strftime('%s','now')*1000 - 2*86400000);

INSERT INTO governance_actions (id, proposal_id, type, title, abstract, anchor_url, anchor_hash, anchor_status, return_address, deposit, submitted_epoch, expiry_epoch, status, authors, submitted_at, topic_id, created_at, last_synced_at) VALUES
  ('e2ea000000000000000000000000000000000000000000000000000000000002#0', NULL, 'InfoAction', 'E2E Governance Action For Proposer Addendums', 'Fixture action whose proposer publishes an addendum hosted on DRepTalk.', NULL, NULL, 'missing', 'stake_test1upjdcg0y4rdda2qak5aje9k3cfpf0rtr4fh78ja0w82dnuqawam7n', '100000000000', 289, 295, 'active', '[]', strftime('%s','now') - 2*86400, 'e2e-addendum-topic-2', strftime('%s','now')*1000 - 2*86400000, strftime('%s','now')*1000);

INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at) VALUES
  ('e2e-addendum-post-2', 'e2e-addendum-topic-2', 'gov-sync', 'Fixture action whose proposer publishes an addendum hosted on DRepTalk.', '<p>Fixture action whose proposer publishes an addendum hosted on DRepTalk.</p>', strftime('%s','now')*1000 - 2*86400000);

INSERT INTO ga_action_author_sets (ga_id, anchor_url, anchor_hash, status, author_keys_json, onchain_mismatch, onchain_mismatch_reason, attempts, verified_at, updated_at) VALUES
  ('e2ea000000000000000000000000000000000000000000000000000000000002#0', NULL, NULL, 'no-anchor', '[]', 0, NULL, 1, NULL, strftime('%s','now'));

INSERT INTO ga_addendum_anchors (tx_hash, ga_id, data_hash, uri, block_height, block_hash, abs_slot, tx_index, block_time, discovered_at) VALUES
  ('e2ea111111111111111111111111111111111111111111111111111111111111', 'e2ea000000000000000000000000000000000000000000000000000000000001#0', 'e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1', 'https://example.org/e2e-clarification.jsonld', 14868550, 'e2eb111111111111111111111111111111111111111111111111111111111111', 80000100, 0, strftime('%s','now') - 86400, strftime('%s','now')),
  ('e2ea222222222222222222222222222222222222222222222222222222222222', 'e2ea000000000000000000000000000000000000000000000000000000000001#0', 'e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2', 'https://example.org/e2e-update.jsonld', 14868560, 'e2eb222222222222222222222222222222222222222222222222222222222222', 80000200, 0, strftime('%s','now') - 43200, strftime('%s','now'));

INSERT INTO ga_addendums (
  ga_id, data_hash, first_tx_hash, first_uri, first_block_height, first_abs_slot, first_tx_index, first_block_time,
  anchor_count, fetch_status, fetch_attempts, body_hash, valid_signers_json, invalid_witness_count, total_witness_count,
  doc_type, signed_gov_action_id, action_match, update_type, sequence_number, supersedes, update_context_html,
  binding_statements_json, references_json, comment, external_updates_json, extract_warnings_json,
  verification_status, signed_original_count, original_author_count, matched_authors_json, warnings_json, evaluated_at, updated_at
) VALUES
  (
    'e2ea000000000000000000000000000000000000000000000000000000000001#0',
    'e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1',
    'e2ea111111111111111111111111111111111111111111111111111111111111',
    'https://example.org/e2e-clarification.jsonld',
    14868550, 80000100, 0, strftime('%s','now') - 86400, 1, 'ok', 1,
    'b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1',
    '[{"pubKeyHex":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","name":"Proposer Alice","witnessAlgorithm":"CIP-0008"}]',
    0, 1, 'GovernanceActionUpdate', 'gov_action1...', 1, 'Clarification', 1, NULL,
    '<p>Budget milestone breakdown added for clarity.</p>',
    '[{"field":"budget","originalText":"100k ada","revisedText":"100k ada across 2 milestones","rationale":"Milestone clarity"}]',
    '[{"@type":"Other","label":"Milestone Addendum","uri":"https://example.org/milestones"}]',
    'Clarifying payout schedule.', NULL, '[]',
    'author-complete', 1, 1,
    '[{"pubKeyHex":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","name":"Proposer Alice"}]',
    '[]', strftime('%s','now'), strftime('%s','now')
  ),
  (
    'e2ea000000000000000000000000000000000000000000000000000000000001#0',
    'e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2',
    'e2ea222222222222222222222222222222222222222222222222222222222222',
    'https://example.org/e2e-update.jsonld',
    14868560, 80000200, 0, strftime('%s','now') - 43200, 1, 'ok', 1,
    'b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2',
    '[{"pubKeyHex":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","name":"Outsider","witnessAlgorithm":"CIP-0008"}]',
    0, 1, 'GovernanceActionUpdate', 'gov_action1...', 1, 'Update', 2, NULL,
    '<p>Third-party note.</p>',
    NULL, NULL, NULL, NULL, '[]',
    'unverified', 0, 1, '[]',
    '[{"code":"non-author-witness","message":"Update claims to be an author update, but includes a signer not in the original proposal authors."}]',
    strftime('%s','now'), strftime('%s','now')
  );
-- Two synthetic constitution versions for the viewer test, in the two
-- spellings the real on-chain versions use (ATX for the older, setext for the
-- one in force). The real text is not part of this repository.
DELETE FROM constitution_versions;
INSERT INTO constitution_versions (action_id, enacted_epoch, anchor_url, anchor_hash, script_hash, body, fetched_at) VALUES
  ('gov_action1e2eoldconstitutionqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq', 100, 'ipfs://bafkreie2eold', 'aa' || hex(zeroblob(31)), NULL,
   '# SAMPLE CONSTITUTION' || char(10) || char(10) || '## PREAMBLE' || char(10) || char(10) || 'The older wording.' || char(10), 1),
  ('gov_action1e2ecurrentconstitutionqqqqqqqqqqqqqqqqqqqqqqqqqqqqq', 200, 'ipfs://bafkreie2ecurrent', 'bb' || hex(zeroblob(31)), 'fa24fb305126805cf2164c161d852a0e7330cf988f1fe558cf7d4a64',
   '**SAMPLE CONSTITUTION**' || char(10) || '=======================' || char(10) || char(10) ||
   '**PREAMBLE**' || char(10) || '------------' || char(10) || char(10) || 'We, the community, write this.' || char(10) || char(10) ||
   '**DEFINED TERMS**' || char(10) || '-----------------' || char(10) || char(10) ||
   '1.  Active Voting Stake. The total amount of lovelace delegated to active DReps.' || char(10) || char(10) ||
   '**ARTICLE III. CONSTITUTIONAL COMMITTEE**' || char(10) || '-----------------------------------------' || char(10) || char(10) ||
   '### **Section 3 Election Process**' || char(10) || char(10) ||
   '1.  The CC shall be in a state of confidence or of no confidence.' || char(10) || char(10) ||
   '**APPENDIX I. GUARDRAILS**' || char(10) || '--------------------------' || char(10) || char(10) ||
   '### **2.1. Critical Protocol Parameters**' || char(10) || char(10) ||
   '##### **GUARDRAILS**' || char(10) || char(10) ||
   'PARAM-03a (y) A parameter that is critical to the operation of the' || char(10) || 'blockchain requires an SPO vote.' || char(10) || char(10) ||
   'PARAM-04a (x) At least 90 days should normally pass.' || char(10) || char(10) ||
   'TFPB-01 (y) txFeePerByte must not be lower than 30.' || char(10), 1);

-- A Proposal Draft for the temperature check test, written by the system
-- account so that every test wallet is someone else than the author.
INSERT OR REPLACE INTO topics (id, category_slug, author_id, source, title, slug, pinned, locked, deleted, post_count, last_post_at, created_at) VALUES
  ('e2e-temp-draft', 'proposal-drafts', 'gov-sync', 'user', 'E2E Temperature Check Draft', 'e2e-temperature-check-draft', 0, 0, 0, 1, strftime('%s','now')*1000 - 2*86400000, strftime('%s','now')*1000 - 2*86400000);
INSERT OR REPLACE INTO posts (id, topic_id, author_id, body_md, body_html, created_at) VALUES
  ('e2e7e470-0000-4000-8000-000000000001', 'e2e-temp-draft', 'gov-sync', 'A draft to take the temperature of.', '<p>A draft to take the temperature of.</p>', strftime('%s','now')*1000 - 2*86400000);
DELETE FROM draft_temperature WHERE topic_id = 'e2e-temp-draft';

-- Protocol parameter archive (tests/protocol-parameters.spec.ts). A small
-- synthetic change log replaces whatever the local database holds: protocol
-- major 2, then 9 and 10, the fee per byte, the minimum output value from
-- 1000000 to 0 (retired by the registry, not by its last value), coinsPerUTxO
-- first per word (major below 7) and then per byte, one DRep threshold, the epoch the
-- log has reached and a few epoch totals. No cost models.
DELETE FROM param_changes;
DELETE FROM param_log_state;
DELETE FROM epoch_totals;
INSERT INTO param_changes (param_key, epoch, value_json, gov_action_id) VALUES
  ('protocol_major', 4, '"2"', NULL),
  ('protocol_minor', 4, '"0"', NULL),
  ('min_fee_a', 4, '"44"', NULL),
  ('min_fee_b', 4, '"155381"', NULL),
  ('min_utxo_value', 4, '"1000000"', NULL),
  ('coins_per_utxo_size', 4, '"34482"', NULL),
  ('protocol_major', 163, '"9"', NULL),
  ('min_utxo_value', 163, '"0"', NULL),
  ('coins_per_utxo_size', 163, '"4310"', NULL),
  ('dvt_p_p_economic_group', 163, '0.67', NULL),
  ('protocol_major', 180, '"10"', NULL);
INSERT INTO param_log_state (id, last_epoch) VALUES (1, 200);
INSERT INTO epoch_totals (epoch, reserves, treasury, supply, computed_at) VALUES
  (198, '7000000000000000', '1500000000000000', '37000000000000000', 0),
  (199, '6990000000000000', '1505000000000000', '37010000000000000', 0),
  (200, '6980000000000000', '1510000000000000', '37020000000000000', 0);

-- An open ParameterChange that lowers the fee per byte, with its thread, for
-- the overview's proposal marker and the archive link on the action's page.
DELETE FROM posts WHERE topic_id = 'e2e-param-topic';
DELETE FROM topics WHERE id = 'e2e-param-topic';
DELETE FROM governance_actions WHERE id = 'e2e9a7a0000000000000000000000000000000000000000000000000000000a1#0';
INSERT INTO topics (id, category_slug, author_id, source, title, slug, pinned, locked, deleted, post_count, last_post_at, created_at) VALUES
  ('e2e-param-topic', 'governance-actions', 'gov-sync', 'governance', 'E2E Lower the Fee per Byte', 'e2e-lower-the-fee-per-byte-e2epa1', 0, 0, 0, 1, strftime('%s','now')*1000 - 2*86400000, strftime('%s','now')*1000 - 2*86400000);
INSERT INTO governance_actions (id, proposal_id, type, title, abstract, anchor_status, deposit, submitted_epoch, expiry_epoch, status, onchain_payload, submitted_at, topic_id, created_at, last_synced_at) VALUES
  ('e2e9a7a0000000000000000000000000000000000000000000000000000000a1#0', 'gov_action1e2eparamfeeperbyteqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq1', 'ParameterChange', 'E2E Lower the Fee per Byte', 'Fixture parameter change for the protocol parameter archive test.', 'ok', '100000000000', 198, 204, 'active',
   '{"tag":"ParameterChange","contents":[null,{"txFeePerByte":40},null]}',
   strftime('%s','now')*1000 - 2*86400000, 'e2e-param-topic', strftime('%s','now')*1000 - 2*86400000, strftime('%s','now')*1000);
INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at) VALUES
  ('e2e-param-post-1', 'e2e-param-topic', 'gov-sync', 'Fixture parameter change for the protocol parameter archive test.', '<p>Fixture parameter change for the protocol parameter archive test.</p>', strftime('%s','now')*1000 - 2*86400000);

-- Yearly recap (tests/recap.spec.ts): a full 2026 recap for the E2E Test DRep
-- (stored under an older name, the page shows the live one)
-- above, every card shown, and a registered but inactive DRep with a small one.
DELETE FROM drep_recap WHERE year = 2026 AND drep_id IN ('drep1yt3wqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqg8jz4t6', 'drep1e2erecapinactive');
DELETE FROM dreps WHERE drep_id = 'drep1e2erecapinactive';
INSERT INTO dreps (drep_id, hex, has_script, status, active, deposit, voting_power, expires_epoch_no, name, slug, bio, image_url, links, anchor_url, anchor_hash, anchor_status, registered_epoch, last_synced_at, created_at) VALUES
  ('drep1e2erecapinactive', 'e2e00000000000000000000000000000000000000000000000000002', 0, 'registered', 0, '500000000', '2000000000', 150, 'E2E Inactive DRep', 'e2e-inactive-drep', 'Inactive DRep row for the recap test.', NULL, '[]', NULL, NULL, 'ok', 100, strftime('%s','now')*1000, strftime('%s','now')*1000);
INSERT INTO drep_recap (year, drep_id, payload) VALUES
  (2026, 'drep1yt3wqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqg8jz4t6', '{"drepId":"drep1yt3wqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqg8jz4t6","name":"E2E Stored Name","votes":{"total":42,"yes":30,"no":8,"abstain":4},"participation":{"voted":38,"eligible":40,"shareBelow":81},"rationale":{"pct":90,"shareBelow":70},"speed":{"medianHours":30.5,"networkMedianHours":120,"fastest":{"gaId":"e2e#0","title":"E2E Fast Action","hours":0.5}},"treasury":{"rows":[{"gaId":"e2e#1","title":"E2E Big Withdrawal","lovelace":"120000000000000","vote":"Yes"},{"gaId":"e2e#2","title":null,"lovelace":"25400000000000","vote":"No"}]},"growth":{"fromLovelace":"1000000000000","toLovelace":"1500000000000","growthPct":50,"series":["1000000000000","1200000000000","1500000000000"],"sinceMonth":null,"endMonth":"December","delegatorDelta":12},"community":{"posts":5,"upvotes":9,"badges":["first-vote","active-voice","shows-the-work","iron-streak","full-spectrum","constitution-voter","hard-fork-voter","genesis-drep","veteran","identified","hello-governance"]},"archetype":{"id":"explainer","shareBelow":88},"summary":[{"key":"votes","value":42},{"key":"participation","value":38},{"key":"rationale","value":90},{"key":"speed","value":30.5}],"asOf":1797760658748}'),
  (2026, 'drep1e2erecapinactive', '{"drepId":"drep1e2erecapinactive","name":"E2E Inactive DRep","votes":{"total":11,"yes":11,"no":0,"abstain":0},"participation":null,"rationale":null,"speed":null,"treasury":null,"growth":null,"community":null,"archetype":{"id":"builder","shareBelow":null},"summary":[{"key":"votes","value":11}],"asOf":1797760658748}');
INSERT OR REPLACE INTO drep_recap_meta (year, computed_at, finalized_at) VALUES (2026, 1797760658748, NULL);

-- Treasury contract flows (tests/treasury-contract-flows.spec.ts): one enacted
-- withdrawal to three script addresses and a key address. The first contract has a
-- checked snapshot, the second only its on-chain name, the third one small payment.
DELETE FROM treasury_contract_flows WHERE stake_address IN ('stake_test17rqurswpc8qurswpc8qurswpc8qurswpc8qurswpc8qursg4qllme', 'stake_test17rpv9skzctpv9skzctpv9skzctpv9skzctpv9skzctpv9ssxwrtu4', 'stake_test17rzvf3xycnzvf3xycnzvf3xycnzvf3xycnzvf3xycnzvf3qfs7v9r');
DELETE FROM treasury_contract_names WHERE stake_address IN ('stake_test17rqurswpc8qurswpc8qurswpc8qurswpc8qurswpc8qursg4qllme', 'stake_test17rpv9skzctpv9skzctpv9skzctpv9skzctpv9skzctpv9ssxwrtu4', 'stake_test17rzvf3xycnzvf3xycnzvf3xycnzvf3xycnzvf3xycnzvf3qfs7v9r');
DELETE FROM governance_actions WHERE id = 'e2ef10a0000000000000000000000000000000000000000000000000000000a1#0';
INSERT INTO governance_actions (id, proposal_id, type, title, anchor_status, submitted_epoch, expiry_epoch, status, enacted_epoch, onchain_payload, submitted_at, created_at, last_synced_at) VALUES
  ('e2ef10a0000000000000000000000000000000000000000000000000000000a1#0', 'gov_action1e2etreasuryflowsqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq1', 'TreasuryWithdrawals', 'E2E Treasury Contract Funding', 'ok', 190, 196, 'enacted', 195,
   '{"tag":"TreasuryWithdrawals","contents":[[[{"credential":{"scriptHash":"c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"}},300000000000],[{"credential":{"scriptHash":"c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2"}},90000000000],[{"credential":{"scriptHash":"c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4"}},2000000000],[{"credential":{"keyHash":"c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3"}},1000000000]],null]}',
   strftime('%s','now')*1000 - 90*86400000, strftime('%s','now')*1000 - 90*86400000, strftime('%s','now')*1000);
INSERT INTO treasury_contract_names (stake_address, status, instance, label, publish_tx, checked_at) VALUES
  ('stake_test17rqurswpc8qurswpc8qurswpc8qurswpc8qurswpc8qursg4qllme', 'named', 'c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1', 'E2E First Contract', '0000000000000000000000000000000000000000000000000000000000000320', strftime('%s','now')*1000),
  ('stake_test17rpv9skzctpv9skzctpv9skzctpv9skzctpv9skzctpv9ssxwrtu4', 'named', 'c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2', 'E2E Second Contract', '0000000000000000000000000000000000000000000000000000000000000321', strftime('%s','now')*1000),
  ('stake_test17rzvf3xycnzvf3xycnzvf3xycnzvf3xycnzvf3xycnzvf3qfs7v9r', 'named', 'c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4', 'E2E Third Contract', '0000000000000000000000000000000000000000000000000000000000000322', strftime('%s','now')*1000);
INSERT INTO treasury_contract_flows (stake_address, instance, snapshot, verified_at, attempted_at) VALUES
  ('stake_test17rqurswpc8qurswpc8qurswpc8qurswpc8qurswpc8qursg4qllme', 'c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1',
   '{"version":1,"received":{"ada":"300000000000"},"held":{"ada":"68000000000"},"uncollected":"0","otherAssets":false,"projects":[{"id":"E2E-01","label":"<b>Bold</b> project","milestones":[{"label":null,"status":"Withdrawn","amounts":{"ada":"19000000000"},"otherAssets":false,"tx":"0000000000000000000000000000000000000000000000000000000000000001","at":1790000000},{"label":"Second step","status":"Active","amounts":{"ada":"1000000000"},"otherAssets":false,"tx":null,"at":null}]},{"id":"E2E-02","label":"E2E project 2","milestones":[{"label":null,"status":"Withdrawn","amounts":{"ada":"18000000000"},"otherAssets":false,"tx":"0000000000000000000000000000000000000000000000000000000000000002","at":1790000000},{"label":"Second step","status":"Active","amounts":{"ada":"1000000000"},"otherAssets":false,"tx":null,"at":null}]},{"id":"E2E-03","label":"E2E project 3","milestones":[{"label":null,"status":"Withdrawn","amounts":{"ada":"17000000000"},"otherAssets":false,"tx":"0000000000000000000000000000000000000000000000000000000000000003","at":1790000000},{"label":"Second step","status":"Active","amounts":{"ada":"1000000000"},"otherAssets":false,"tx":null,"at":null}]},{"id":"E2E-04","label":"E2E project 4","milestones":[{"label":null,"status":"Withdrawn","amounts":{"ada":"16000000000"},"otherAssets":false,"tx":"0000000000000000000000000000000000000000000000000000000000000004","at":1790000000},{"label":"Second step","status":"Active","amounts":{"ada":"1000000000"},"otherAssets":false,"tx":null,"at":null}]},{"id":"E2E-05","label":"E2E project 5","milestones":[{"label":null,"status":"Withdrawn","amounts":{"ada":"15000000000"},"otherAssets":false,"tx":"0000000000000000000000000000000000000000000000000000000000000005","at":1790000000},{"label":"Second step","status":"Active","amounts":{"ada":"1000000000"},"otherAssets":false,"tx":null,"at":null}]},{"id":"E2E-06","label":"E2E project 6","milestones":[{"label":null,"status":"Withdrawn","amounts":{"ada":"14000000000"},"otherAssets":false,"tx":"0000000000000000000000000000000000000000000000000000000000000006","at":1790000000},{"label":"Second step","status":"Active","amounts":{"ada":"1000000000"},"otherAssets":false,"tx":null,"at":null}]},{"id":"E2E-07","label":"E2E project 7","milestones":[{"label":null,"status":"Withdrawn","amounts":{"ada":"13000000000"},"otherAssets":false,"tx":"0000000000000000000000000000000000000000000000000000000000000007","at":1790000000},{"label":"Second step","status":"Active","amounts":{"ada":"1000000000"},"otherAssets":false,"tx":null,"at":null}]},{"id":"E2E-08","label":"E2E project 8","milestones":[{"label":null,"status":"Withdrawn","amounts":{"ada":"12000000000"},"otherAssets":false,"tx":"0000000000000000000000000000000000000000000000000000000000000008","at":1790000000},{"label":"Second step","status":"Active","amounts":{"ada":"1000000000"},"otherAssets":false,"tx":null,"at":null}]},{"id":"E2E-09","label":"E2E project 9","milestones":[{"label":null,"status":"Withdrawn","amounts":{"ada":"11000000000"},"otherAssets":false,"tx":"0000000000000000000000000000000000000000000000000000000000000009","at":1790000000},{"label":"Second step","status":"Active","amounts":{"ada":"1000000000"},"otherAssets":false,"tx":null,"at":null}]},{"id":"E2E-10","label":"E2E project 10","milestones":[{"label":null,"status":"Withdrawn","amounts":{"ada":"10000000000"},"otherAssets":false,"tx":"000000000000000000000000000000000000000000000000000000000000000a","at":1790000000},{"label":"Second step","status":"Active","amounts":{"ada":"1000000000"},"otherAssets":false,"tx":null,"at":null}]},{"id":"E2E-11","label":"E2E project 11","milestones":[{"label":null,"status":"Withdrawn","amounts":{"ada":"9000000000"},"otherAssets":false,"tx":"000000000000000000000000000000000000000000000000000000000000000b","at":1790000000},{"label":"Second step","status":"Active","amounts":{"ada":"1000000000"},"otherAssets":false,"tx":null,"at":null}]},{"id":"E2E-12","label":"E2E project 12","milestones":[{"label":null,"status":"Withdrawn","amounts":{"ada":"8000000000"},"otherAssets":false,"tx":"000000000000000000000000000000000000000000000000000000000000000c","at":1790000000},{"label":"Second step","status":"Active","amounts":{"ada":"1000000000"},"otherAssets":false,"tx":null,"at":null}]}],"payments":[{"label":"E2E transfer to the second contract","amounts":{"ada":"50000000000"},"otherAssets":false,"tx":"0000000000000000000000000000000000000000000000000000000000000384","at":1791000000,"toInstance":"c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2"}],"returns":[{"lovelace":"8000000000","tx":"0000000000000000000000000000000000000000000000000000000000000385","at":1792000000}]}',
   strftime('%s','now')*1000, strftime('%s','now')*1000),
  ('stake_test17rzvf3xycnzvf3xycnzvf3xycnzvf3xycnzvf3xycnzvf3qfs7v9r', 'c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4',
   '{"version":1,"received":{"ada":"2000000000"},"held":{"ada":"1990000000"},"uncollected":"0","otherAssets":false,"projects":[],"payments":[{"label":"E2E test payment","amounts":{"ada":"10000000"},"otherAssets":false,"tx":"0000000000000000000000000000000000000000000000000000000000000386","at":1791000000,"toInstance":null}],"returns":[]}',
   strftime('%s','now')*1000, strftime('%s','now')*1000);
