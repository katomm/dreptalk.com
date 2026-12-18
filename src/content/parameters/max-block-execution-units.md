---
ledgerKey: maxBlockExecutionUnits
plainName: Script limit per block
description: "maxBlockExecutionUnits caps the memory and CPU steps all Plutus scripts in one Cardano block may use together. What it means, limits and history."
related:
  glossary: [spo, protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

Running Plutus scripts costs the nodes memory and processor time, counted in execution units: memory units and CPU steps. This parameter caps how many of each all scripts in one block may use together. It keeps the time a node needs to check a block short enough for blocks to reach the whole network in time. With a higher limit more script transactions fit into each block, but each block takes longer to check.

The constitution calls it the maximum script execution units in a single block.

## History

On mainnet it was introduced with the Alonzo hard fork. The memory limit was raised twice during the Alonzo era and once in the Conway era by a governance action. The step limit was halved with the Valentine hard fork in the Babbage era.

## Limits

The constitution allows at most 120,000,000 memory units and 40,000,000,000 steps per block. Neither may be negative, and neither may be lower than the matching limit per transaction. In one epoch the memory limit should move by at most 10,000,000 units and the step limit by at most 2,000,000,000 steps. Every change needs benchmarks that show blocks still reach the network in time, together with the block size: the target is 3 seconds for the whole block diffusion, with 95% of blocks arriving within 5 seconds.
