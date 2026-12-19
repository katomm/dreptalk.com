---
ledgerKey: stakePoolTargetNum
plainName: Target number of stake pools
description: "stakePoolTargetNum (k) sets how many stake pools Cardano's reward formula aims for, and so the point where a pool saturates and stops earning more."
related:
  glossary: [spo, delegation]
  guides: [for-delegators, voting-as-an-spo]
updated: 2026-12-19
---

## What it does

The reward formula is designed so that, once delegators have settled, stake spreads over this many pools of equal size. This parameter is often called k. A pool earns more rewards as its stake grows, but only up to its saturation point: the ada in circulation divided by k. Stake above that point earns no extra rewards. The delegators of a saturated pool therefore earn less per ada than they could in a smaller pool.

For example, at 500, a pool saturates at one five hundredth of the ada in circulation.

The constitution treats it mainly as a security parameter that spreads stake over many pools, with an economic side as well. Large changes would push many delegators to move their stake at once.

## The limits in plain words

The constitution keeps it between 250 and 2,000, and it must be neither zero nor negative.
