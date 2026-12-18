---
ledgerKey: monetaryExpansion
plainName: Share of the reserves paid out each epoch
description: "monetaryExpansion (rho) sets the share of Cardano's reserves released each epoch as rewards and treasury income. Its effect, limits and history."
related:
  glossary: [delegation, spo]
  guides: [for-delegators]
updated: 2026-12-19
---

## What it does

Of the 45 billion ada that can ever exist, the part not yet in circulation sits in the reserves. Each epoch a share of what is left in the reserves is released. Together with the transaction fees of the epoch it pays the treasury and the staking rewards of pools and delegators. This parameter is that share, often called rho.

At 0.3%, each epoch releases 0.3% of the reserves still left. Because the reserves shrink every epoch, the amount released shrinks too, even when the parameter stays the same.

## History

On mainnet it has been 0.3% per epoch since the Shelley hard fork and has never changed.

## Limits

The constitution keeps it between 0.1% and 0.5% per epoch, and it must not be negative. Two guidelines ask that it changes by no more than 10% up or down in any 73 epochs (about a year) and no more than once in 36 epochs (about six months).
