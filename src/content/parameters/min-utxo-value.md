---
ledgerKey: minUTxOValue
plainName: Minimum ada in an output
description: "minUTxOValue was the fixed minimum ada every Cardano output had to hold before Alonzo, when a rate per unit of output size replaced it."
related:
  glossary: [protocol-parameter-change, hard-fork-initiation]
  guides: []
updated: 2026-12-19
---

## What it does

Before the Alonzo hard fork, every output on Cardano had to hold at least this much ada. It kept the ledger from filling up with tiny outputs that cost every node memory. In the Mary era, outputs with tokens had to hold more. The extra amount came from this value and the size of the tokens. The Alonzo hard fork retired it and replaced it with a rate per unit of output size, today [utxoCostPerByte](/protocol-parameters/utxo-cost-per-byte/). The minimum now follows how much space an output takes.

## The limits in plain words

The parameter was retired before the constitution existed, so the constitution sets no limits for it.
