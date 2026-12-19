---
ledgerKey: maxBlockExecutionUnits
plainName: Script limit per block
description: "maxBlockExecutionUnits caps the memory and CPU steps all Plutus scripts in one Cardano block may use together, so blocks can still be checked in time."
related:
  glossary: [spo, protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

Running Plutus scripts costs the nodes memory and processor time, counted in execution units: memory units and CPU steps. This parameter caps how many of each all scripts in one block may use together. It keeps the time a node needs to check a block short enough for blocks to reach the whole network in time. With a higher limit, more script transactions fit into each block, but each block takes longer to check.

The constitution calls it the maximum script execution units in a single block.

## The limits in plain words

The constitution allows at most 120,000,000 memory units and 40,000,000,000 steps per block. Neither may be negative, and neither may be lower than the matching limit per transaction. In one epoch the memory limit should move by at most 10,000,000 units and the step limit by at most 2,000,000,000 steps. Every change needs benchmarks that show blocks still reach the network in time, taking the block size into account. The target is for blocks to spread across the network in 3 seconds, with 95% arriving within 5 seconds.
