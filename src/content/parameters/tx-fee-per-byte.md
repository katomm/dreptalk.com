---
ledgerKey: txFeePerByte
plainName: Fee per byte of a transaction
description: "txFeePerByte sets how much every byte of a Cardano transaction adds to its fee. What it costs you, the limits the constitution allows and its history."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

Every Cardano transaction pays a fee made of two parts: a fixed amount ([txFeeFixed](/protocol-parameters/tx-fee-fixed/)) and an amount for each byte of the transaction. This parameter is the second part, in lovelace per byte (1 ada is 1,000,000 lovelace). Bigger transactions, with more inputs, outputs, tokens or metadata, pay more.

The constitution writes the rule as fee = txFeeFixed + txFeePerByte x size in bytes. At 44 lovelace per byte and a fixed part of 155,381 lovelace, a simple 300 byte transfer pays 13,200 + 155,381 = 168,581 lovelace, about 0.17 ada. Transactions that run scripts or use reference scripts pay extra on top of this.

The constitution calls it the minimum fee coefficient.

## History

On mainnet it has been 44 lovelace per byte since the Shelley hard fork and has never changed.

## Limits

The constitution keeps it between 30 lovelace (0.00003 ada) and 1,000 lovelace (0.001 ada) per byte. The lower bound protects the network against cheap denial of service attacks, the upper bound makes sure a transaction can still be paid for. Two guidelines ask that the fees and the script prices are adjusted together, and that every change weighs the cost of an attack against the largest fee a transaction can have.
