---
ledgerKey: treasuryCut
plainName: Share of rewards that goes to the treasury
description: "treasuryCut (tau) sets the share of each epoch's rewards that goes to the Cardano treasury before pools are paid. Its effect, limits and history."
related:
  glossary: [treasury-withdrawal, delegation]
  guides: [for-delegators, treasury-recipients]
updated: 2026-12-19
---

## What it does

Each epoch the ada released from the reserves and the fees of the epoch form the reward pot. Before any stake pool or delegator is paid, the treasury takes this share of the pot. The rest is the pot that pools and their delegators are paid from. The treasury pays for the work the community approves through treasury withdrawal actions. This parameter is often called tau.

At 20%, one fifth of each epoch's reward pot goes to the treasury, and pools and delegators are paid from the other four fifths. A higher value grows the treasury faster and lowers staking rewards, a lower value does the opposite.

The constitution also calls it treasury expansion.

## History

On mainnet it has been 20% since the Shelley hard fork and has never changed.

## Limits

The constitution keeps it between 10% and 30%. It must not be negative or above 100%, and it must not change more than once in any 36 epochs, about six months.
