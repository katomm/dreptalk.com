---
ledgerKey: monetaryExpansion
plainName: Share of the reserves paid out each epoch
description: "monetaryExpansion (rho) sets the share of Cardano's remaining reserves released each epoch to fund staking rewards and the treasury."
related:
  glossary: [delegation, spo]
  guides: [for-delegators]
updated: 2026-12-19
---

## What it does

Of the 45 billion ada that can ever exist, the part not yet in circulation sits in the reserves. Each epoch, a share of what is left in the reserves is released. Together with the transaction fees of the epoch it pays the treasury and the staking rewards of pools and delegators. This parameter is that share, often called rho.

For example, at 0.3%, each epoch releases up to 0.3% of the reserves still left. The full share is released only when enough blocks were made in the epoch. Because the reserves shrink every epoch, the amount released shrinks too, even when the parameter stays the same.

## The limits in plain words

The constitution keeps it between 0.1% and 0.5% per epoch, and it must not be negative. The guidelines recommend changing it by no more than 10% up or down in any 73 epochs, about a year. Changes should also be at least 36 epochs apart, about six months.
