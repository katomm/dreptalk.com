---
ledgerKey: poolVotingThresholds
plainName: Stake pool approval thresholds
description: "poolVotingThresholds are Cardano's five stake pool approval thresholds. Each sets the share of pool voting stake one type of governance action needs."
related:
  glossary: [spo, governance-action, hard-fork-initiation]
  guides: [voting-as-an-spo, governance-action-types]
updated: 2026-12-19
---

## What it does

Stake pools vote on a few kinds of governance action with the stake delegated to them. For an action to pass the pool vote, the stake that voted yes has to reach a threshold. There are five thresholds: a motion of no confidence, updating the constitutional committee (normal and in a state of no confidence), a hard fork, and parameter changes that touch security.

The security threshold covers the parameters the constitution calls critical to the operation of the blockchain, such as the block and transaction sizes, the transaction fees and the governance action deposit. Changing one of them needs the pools as well as the DReps.

For example, at 51%, more than half of the stake behind the pools has to vote yes.

## The limits in plain words

The constitution says every threshold must be above 50% and at most 100%. It adds a range for most of them: 51% to 75% for no confidence, 51% to 90% for committee updates and 51% to 80% for a hard fork. The constitution's rule for technical and security parameter thresholds, 51% to 75%, covers the security threshold as well. The guardrails script checks only the general rule of 50% to 100% on it. This check keeps the pools' vote on critical parameter changes from becoming a formality.
