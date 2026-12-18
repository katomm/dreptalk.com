---
ledgerKey: govActionLifetime
plainName: Voting window of a governance action
description: "govActionLifetime sets how many epochs a Cardano governance action stays open for votes before it expires. What it means for voters, limits and history."
related:
  glossary: [governance-action, drep]
  guides: [governance-statuses, submit-a-governance-action]
updated: 2026-12-19
---

## What it does

Once a governance action is submitted, DReps, stake pools and the constitutional committee can vote on it for this many epochs. If it has not been ratified by then, it expires and its deposit goes back. One epoch is 5 days.

At 6 epochs, an action stays open for about 30 days. A longer window gives voters more time to read and discuss, a shorter one gets decisions made faster.

The constitution calls it the governance action maximum lifetime in epochs.

## History

On mainnet it was set to 6 epochs at the Chang hard fork by Conway genesis and has not changed since.

## Limits

The constitution keeps it between 1 epoch (5 days) and 15 epochs (75 days), and says it should be at least 2 epochs (10 days). It must stay shorter than the [DRep activity period](/protocol-parameters/drep-activity/), and it should be set in human terms, such as 30 days or two weeks, with enough time for voting.
