---
ledgerKey: poolRetireMaxEpoch
plainName: Longest notice for retiring a pool
description: "poolRetireMaxEpoch sets how many epochs ahead a Cardano stake pool can announce its retirement. A pool can still retire as early as the next epoch."
related:
  glossary: [spo]
  guides: [voting-as-an-spo]
updated: 2026-12-19
---

## What it does

A stake pool that wants to stop announces its retirement with a certificate that names the epoch it retires in. This parameter is the furthest ahead that epoch may be. It keeps retirement announcements from reaching far into the future. A pool can still retire as early as the next epoch.

For example, at 18 epochs, a pool can announce its retirement up to 18 epochs ahead, about 90 days.

The constitution calls it the pool retirement maximum epoch.

## The limits in plain words

It must not be negative. The constitution says it should be at least 1 epoch.
