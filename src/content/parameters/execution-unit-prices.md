---
ledgerKey: executionUnitPrices
plainName: Prices for running scripts
description: "executionUnitPrices sets what Cardano transactions pay for each memory unit and CPU step their Plutus scripts use, on top of the normal fee."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

A transaction that runs Plutus scripts pays for the memory units and CPU steps the scripts use, on top of the normal fee. This parameter holds the two prices in lovelace: one per memory unit and one per step. The fee for the scripts is memory units x memory price + steps x step price.

For example, at 0.0577 lovelace per memory unit and 0.0000721 lovelace per step, a script that uses 1,000,000 memory units and 400,000,000 steps adds 57,700 + 28,840 = 86,540 lovelace, about 0.087 ada, to the fee.

Script fees go into the epoch's reward pot, like other transaction fees. The prices also make it expensive to flood the network with scripts that need a lot of memory or processing time.

## The limits in plain words

The constitution keeps the memory price between 0.04 and 0.2 lovelace per unit, and the step price between 0.00005 and 0.0002 lovelace per step. A transaction that uses the maximum allowed steps must cost about as much as the largest allowed transaction without scripts. The same must hold for a transaction that uses the maximum allowed memory. The guardrails script cannot check this. The guidelines recommend adjusting the prices whenever the transaction fees change.
