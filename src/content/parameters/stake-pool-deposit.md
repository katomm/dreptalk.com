---
ledgerKey: stakePoolDeposit
plainName: Deposit to register a stake pool
description: "stakePoolDeposit is the ada deposit locked when a Cardano stake pool registers. It goes back to the pool's reward account when the pool retires."
related:
  glossary: [spo]
  guides: [voting-as-an-spo]
updated: 2026-12-19
---

## What it does

Registering a new stake pool locks this deposit. When the pool retires, the deposit goes back to the pool's reward account. It gives operators a reason to retire pools they no longer run, because each registered pool takes memory on every node and adds work to the reward and stake snapshot calculations.

For example, at 500,000,000 lovelace, registering a pool locks 500 ada.

The constitution calls it the pool registration lovelace deposit.

## The limits in plain words

The constitution keeps it between 250 ada and 500 ada, and it must not be negative.
