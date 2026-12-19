---
ledgerKey: govActionDeposit
plainName: Deposit to submit a governance action
description: "govActionDeposit is the ada locked when a Cardano governance action is submitted. The deposit comes back once the action is enacted, expires or is dropped."
related:
  glossary: [governance-action, proposer]
  guides: [submit-a-governance-action, governance-action-types]
updated: 2026-12-19
---

## What it does

Every governance action, from a treasury withdrawal to an info action, locks this deposit when it is submitted. The deposit goes back to the reward account named in the action once the action is enacted, expires or is dropped. It limits how many actions are submitted, so DReps, stake pools and the constitutional committee can give each one the attention it needs.

For example, at 100,000,000,000 lovelace, submitting an action locks 100,000 ada until the action is done.

The constitution calls it govDeposit.

## The limits in plain words

The constitution keeps it between 1 ada and 10 million ada, and it must not be negative. The guidelines recommend adjusting the deposit as the fiat value of ada changes.
