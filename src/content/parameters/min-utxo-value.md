---
ledgerKey: minUTxOValue
plainName: Minimum ada in an output
description: "minUTxOValue was the fixed minimum ada every Cardano output had to hold before Alonzo. What it did, its value and why it was retired."
related:
  glossary: [protocol-parameter-change, hard-fork-initiation]
  guides: []
updated: 2026-12-19
---

## What it does

Before the Alonzo hard fork every output on Cardano had to hold at least this much ada. It kept the ledger from filling up with tiny outputs that cost every node memory. In the Mary era outputs with tokens had to hold more, with the extra amount derived from this value and the size of the tokens.

## History

On mainnet it was 1,000,000 lovelace (1 ada) from the Shelley hard fork until Alonzo. The Alonzo hard fork retired it and replaced it with a rate per unit of output size, today [utxoCostPerByte](/protocol-parameters/utxo-cost-per-byte/), so the minimum now follows how much space an output takes.

## Limits

The parameter was retired before the constitution existed, so the constitution sets no limits for it.
