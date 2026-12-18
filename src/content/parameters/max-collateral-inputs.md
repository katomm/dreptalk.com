---
ledgerKey: maxCollateralInputs
plainName: Maximum collateral inputs
description: "maxCollateralInputs caps how many inputs a Cardano script transaction can name as collateral. What it means for dApps, its limits and its history."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

A transaction that runs Plutus scripts must name collateral: ada that the network keeps if a script fails, so that failed scripts still pay for the work they caused. The collateral comes from inputs of the transaction, and this parameter caps how many inputs can be used for it. How much collateral is needed is set by [collateralPercentage](/protocol-parameters/collateral-percentage/).

At 3, a wallet can gather the collateral from up to 3 inputs. A wallet that has no single input large enough has to combine several, so a low limit can make script transactions harder to build.

The constitution lists it with the technical and security parameters, while it is voted on with the network group.

## History

On mainnet it was introduced with the Alonzo hard fork at 3 and has not changed since.

## Limits

The constitution only sets a minimum: it must be at least 1.
