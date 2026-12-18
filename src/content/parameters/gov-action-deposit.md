---
ledgerKey: govActionDeposit
plainName: Deposit to submit a governance action
description: "govActionDeposit is the refundable ada deposit for submitting a Cardano governance action. Its amount, its constitutional limits and its history."
related:
  glossary: [governance-action, proposer]
  guides: [submit-a-governance-action, governance-action-types]
updated: 2026-12-19
---

## What it does

Every governance action, from a treasury withdrawal to an info action, locks this deposit when it is submitted. The deposit goes back to the reward account named in the action once the action is enacted, expires or is dropped. It limits how many actions are submitted, so DReps, stake pools and the constitutional committee can give each one the attention it needs.

At 100,000,000,000 lovelace, submitting an action locks 100,000 ada until the action is done.

The constitution calls it govDeposit.

## History

On mainnet it was set to 100,000 ada at the Chang hard fork by Conway genesis and has not changed since.

## Limits

The constitution keeps it between 1 ada and 10 million ada, and it must not be negative. A guideline asks that the deposit follows changes in the fiat value of ada.
