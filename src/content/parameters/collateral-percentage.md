---
ledgerKey: collateralPercentage
plainName: Script collateral as a share of the fee
description: "collateralPercentage sets how much collateral a Cardano script transaction must put up, as a share of its fee. What it means for you, limits and history."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

A transaction that runs Plutus scripts must put up collateral, ada on top of the fee. If a script fails when the transaction is checked on chain, the network keeps the collateral to pay for the wasted work. If the scripts succeed, the collateral is never touched. This parameter sets how much collateral is needed, as a percentage of the transaction's fee.

At 150%, a script transaction with a fee of 0.4 ada must put up at least 0.6 ada of collateral. A wallet can run the scripts before it submits, so a failure usually shows up before anything is at stake. Collateral mainly makes a failing script more expensive than a working one, which protects the network against cheap attacks.

The constitution calls it the proportion of collateral needed for scripts.

## History

On mainnet it was introduced with the Alonzo hard fork at 150% and has not changed since.

## Limits

The constitution keeps it between 100% and 200%, and it must be neither zero nor negative.
