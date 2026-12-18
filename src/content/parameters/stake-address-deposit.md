---
ledgerKey: stakeAddressDeposit
plainName: Deposit to register a stake address
description: "stakeAddressDeposit is the refundable ada deposit for registering a Cardano stake address to delegate. Its amount, its limits and its history."
related:
  glossary: [delegation, drep]
  guides: [delegate-to-a-drep, for-delegators]
updated: 2026-12-19
---

## What it does

To delegate your ada to a stake pool or a DRep, your wallet first registers a stake address. Registering locks this deposit. You get it back in full when you deregister the stake address.

At 2,000,000 lovelace, registering locks 2 ada.

The deposit gives everyone a reason to deregister stake addresses they no longer use. Each registered stake address takes memory on every node and work at every epoch boundary, when the stake snapshots are taken.

The constitution calls it the delegation key lovelace deposit.

## History

On mainnet it has been 2 ada since the Shelley hard fork and has never changed.

## Limits

The constitution keeps it between 1 ada and 5 ada, and it must not be negative.
