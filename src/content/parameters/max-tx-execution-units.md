---
ledgerKey: maxTxExecutionUnits
plainName: Script limit per transaction
description: "maxTxExecutionUnits caps the memory and CPU steps the Plutus scripts of one Cardano transaction may use. What it means for dApps, limits and history."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

Smart contracts on Cardano are Plutus scripts, and running them costs the nodes memory and processor time. The ledger counts both in execution units: memory units and CPU steps. This parameter caps how many of each the scripts of one transaction may use together. A transaction whose scripts need more cannot be submitted, so the limit decides how complex a single dApp step can be.

The two values are separate. A transaction has to stay under both the memory limit and the step limit.

The constitution calls it the maximum script execution units in a single transaction.

## History

On mainnet it was introduced with the Alonzo hard fork. The memory limit was raised several times during the Alonzo era, and once more in the Conway era by a governance action. The step limit has stayed at its Alonzo value.

## Limits

The constitution allows at most 40,000,000 memory units and 15,000,000,000 steps. Neither may be negative or lowered, and neither may exceed the matching limit per block. In one epoch the memory limit should rise by at most 2,500,000 units and the step limit by at most 500,000,000 steps.
