---
ledgerKey: minPoolCost
plainName: Minimum fixed cost of a stake pool
description: "minPoolCost is the lowest fixed cost a Cardano stake pool may declare. Each pool takes its own fixed cost from its rewards before delegators are paid."
related:
  glossary: [spo, delegation]
  guides: [for-delegators, voting-as-an-spo]
updated: 2026-12-19
---

## What it does

Every stake pool declares a fixed cost per epoch and a margin. When the pool earns rewards in an epoch, it first takes its fixed cost, then its margin of what is left. The rest goes to its delegators. This parameter is the lowest fixed cost a pool may declare.

For example, at 170 ada, a pool charging that minimum takes the first 170 ada of its rewards each epoch before its delegators are paid. For a large pool that is a small share of its rewards. For a small pool it can be most of them, which makes small pools less attractive to delegate to. If a pool earns less than its fixed cost in an epoch, it keeps all of it.

## The limits in plain words

The constitution allows at most 500 ada, and it must not be negative. The guidelines recommend setting it in line with the real cost of running a pool.
