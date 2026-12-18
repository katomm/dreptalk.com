---
ledgerKey: poolPledgeInfluence
plainName: Pledge influence on pool rewards
description: "poolPledgeInfluence (a0) sets how much a pool owner's pledge raises the pool's Cardano rewards. What it means for pools and delegators, limits and history."
related:
  glossary: [spo, delegation]
  guides: [voting-as-an-spo]
updated: 2026-12-19
---

## What it does

Pool owners can pledge their own ada to their pool. This parameter, often called a0, sets how much that pledge raises the rewards the pool can earn. With a higher value, pools whose owners pledge more earn more, and pools with little pledge earn less.

The pledge makes it more expensive to run many pools under different names, because each would need its own pledge to compete. The constitution names this protection against Sybil attacks as the reason for the parameter. It has an economic effect as well, so the constitution asks for economic advice before it changes.

## History

On mainnet it has been 0.3 since the Shelley hard fork and has never changed.

## Limits

The constitution keeps it between 0.1 and 1.0, and it must not be negative. A guideline asks that it changes by no more than 10% up or down in any 18 epochs, about three months.
