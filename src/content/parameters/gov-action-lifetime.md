---
ledgerKey: govActionLifetime
plainName: Voting window of a governance action
description: "govActionLifetime sets how many epochs a Cardano governance action stays open for votes before it expires, and so how long voters have to decide."
related:
  glossary: [governance-action, drep]
  guides: [governance-statuses, submit-a-governance-action]
updated: 2026-12-20
---

## What it does

Once a governance action is submitted, DReps, stake pools and the constitutional committee can vote on it for the rest of the epoch it was submitted in, plus this many full epochs. If it has not been ratified by then, it expires and its deposit goes back. One epoch is 5 days.

For example, at 6 epochs, an action submitted in epoch 600 can be voted on until the end of epoch 606, so for about 30 to 35 days. An action can be ratified earlier than that. A longer window gives voters more time to read and discuss, a shorter one brings the deadline forward.

The constitution calls it the governance action maximum lifetime in epochs.

## The limits in plain words

The constitution keeps it between 1 epoch (5 days) and 15 epochs (75 days), and says it should be at least 2 epochs (10 days). It must stay shorter than the [DRep activity period](/protocol-parameters/drep-activity/). It should correspond to a familiar period, such as 30 days or two weeks, and leave enough time for voting.
