---
ledgerKey: stakePoolDeposit
plainName: Deposit to register a stake pool
description: "stakePoolDeposit is the refundable ada deposit for registering a Cardano stake pool. Its amount, the limits the constitution allows and its history."
related:
  glossary: [spo]
  guides: [voting-as-an-spo]
updated: 2026-12-19
---

## What it does

Registering a new stake pool locks this deposit. When the pool retires, the deposit goes back to the pool's reward account. It gives operators a reason to retire pools they no longer run, because each registered pool takes memory on every node and adds work to the reward and stake snapshot calculations.

At 500,000,000 lovelace, registering a pool locks 500 ada.

The constitution calls it the pool registration lovelace deposit.

## History

On mainnet it has been 500 ada since the Shelley hard fork and has never changed.

## Limits

The constitution keeps it between 250 ada and 500 ada, and it must not be negative.
