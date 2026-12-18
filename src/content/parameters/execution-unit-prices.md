---
ledgerKey: executionUnitPrices
plainName: Prices for running scripts
description: "executionUnitPrices sets what Cardano transactions pay for each memory unit and CPU step their Plutus scripts use. Its effect, limits and history."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

A transaction that runs Plutus scripts pays for the memory units and CPU steps the scripts use, on top of the normal fee. This parameter holds the two prices in lovelace: one per memory unit and one per step. The fee for the scripts is memory units x memory price + steps x step price.

At 0.0577 lovelace per memory unit and 0.0000721 lovelace per step, a script that uses 1,000,000 memory units and 400,000,000 steps adds 57,700 + 28,840 = 86,540 lovelace, about 0.087 ada, to the fee.

Like every fee, the script fees go into the reward pot of the epoch, so script execution earns an economic return, and the prices make it expensive to flood the network with heavy scripts.

## The limits in plain words

The constitution keeps the memory price between 0.04 and 0.2 lovelace per unit, and the step price between 0.00005 and 0.0002 lovelace per step. The constitution also requires, without the guardrails script being able to check it, that a transaction using the most steps allowed, or the most memory allowed, costs about as much as a transaction of the largest size without scripts. A guideline says the prices should be adjusted whenever the transaction fees are.
