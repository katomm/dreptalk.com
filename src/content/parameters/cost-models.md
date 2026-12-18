---
ledgerKey: costModels
plainName: Cost of each Plutus operation
description: "costModels set how many memory units and CPU steps each Plutus operation counts on Cardano, and so what scripts pay. What they do, limits and history."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

A Plutus script is made of many small operations, such as adding two numbers, comparing two byte strings or checking a signature. A cost model lists, for each operation, how many memory units and CPU steps it counts. The ledger adds these up to get the execution units a script uses, which the [script prices](/protocol-parameters/execution-unit-prices/) turn into a fee and the [transaction](/protocol-parameters/max-tx-execution-units/) and [block](/protocol-parameters/max-block-execution-units/) limits cap.

There is one cost model for each Plutus version, each with more than a hundred values. Lower costs for an operation make scripts that use it cheaper and let more of them fit into a transaction. A new Plutus version or new operations need a new or extended cost model. Because the values are so many, this page shows when the cost models changed and who decided it, without listing the values.

## History

On mainnet the first cost model came with the Alonzo hard fork. They have been updated several times since, as new Plutus versions and operations arrived, and in the Conway era two updates came through governance actions.

## Limits

The constitution sets no numeric limit. Its guidelines ask that the values come from benchmarks on a reference machine, that a cost model exists for every Plutus version the protocol supports and is updated when operations or versions are added, and that values are not normally negative.
