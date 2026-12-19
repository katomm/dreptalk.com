---
ledgerKey: costModels
plainName: Plutus cost models
description: "costModels assign memory units and CPU steps to each Plutus operation on Cardano. These values determine script fees and how much fits in a transaction."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

A Plutus script is made of many small operations, such as adding two numbers, comparing two byte strings or checking a signature. A cost model assigns memory units and CPU steps to each operation. The ledger adds these values to get the script's total execution units. The [script prices](/protocol-parameters/execution-unit-prices/) turn those units into a fee. Separate limits cap the units allowed per [transaction](/protocol-parameters/max-tx-execution-units/) and per [block](/protocol-parameters/max-block-execution-units/).

There is one cost model for each Plutus version, each with more than a hundred values. Lower costs for an operation make scripts that use it cheaper and let more of them fit into a transaction. A new Plutus version or new operations need a new or extended cost model. There are too many values to list here. This page shows when the cost models changed and how each change was approved.

## The limits in plain words

The constitution sets no numeric limit. The values must come from benchmarks on a reference machine. Every Plutus version the protocol supports must have a cost model, and a cost model must be updated when new operations or a new Plutus version are added. The guardrails script cannot check these requirements. Values should not normally be negative, and a negative value must be justified.
