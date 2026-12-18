---
ledgerKey: poolRetireMaxEpoch
plainName: Longest notice for retiring a pool
description: "poolRetireMaxEpoch sets how many epochs ahead a Cardano stake pool can announce its retirement. What it means for operators, limits and history."
related:
  glossary: [spo]
  guides: [voting-as-an-spo]
updated: 2026-12-19
---

## What it does

A stake pool that wants to stop announces its retirement with a certificate that names the epoch it retires in. This parameter is the furthest ahead that epoch may be. It gives delegators time to move their stake, while keeping announcements from reaching far into the future.

At 18 epochs, a pool can announce its retirement up to 18 epochs ahead, about 90 days. Delegators of a retiring pool should move their stake before the retirement epoch to keep earning rewards.

The constitution calls it the pool retirement maximum epoch.

## History

On mainnet it has been 18 epochs since the Shelley hard fork and has never changed.

## Limits

It must not be negative, and the constitution says it should be at least 1 epoch.
