---
ledgerKey: minPoolCost
plainName: Minimum fixed cost of a stake pool
description: "minPoolCost is the least a Cardano stake pool takes from its rewards each epoch before delegators are paid. What it means for you, limits and history."
related:
  glossary: [spo, delegation]
  guides: [for-delegators, voting-as-an-spo]
updated: 2026-12-19
---

## What it does

Every stake pool declares a fixed cost per epoch and a margin. When the pool earns rewards in an epoch, it first takes its fixed cost, then its margin of what is left, and the rest goes to its delegators. This parameter is the lowest fixed cost a pool may declare.

At 170 ada, every pool takes at least 170 ada of each epoch's rewards before its delegators are paid. For a large pool that is a small share of its rewards. For a small pool it can be most of them, which makes small pools less attractive to delegate to. If a pool earns less than its fixed cost in an epoch, it keeps all of it.

## History

On mainnet it started at 340 ada with the Shelley hard fork and was lowered to 170 ada in the Babbage era.

## Limits

The constitution allows at most 500 ada, and it must not be negative. A guideline asks that it is set in line with the real cost of running a pool.
