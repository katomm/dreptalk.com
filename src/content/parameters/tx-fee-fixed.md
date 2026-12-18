---
ledgerKey: txFeeFixed
plainName: Fixed fee of every transaction
description: "txFeeFixed is the fixed part of every Cardano transaction fee. What it costs you in ada, the limits the constitution allows and its history."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

Every Cardano transaction pays a fee made of two parts: this fixed amount, and an amount for each byte of the transaction ([txFeePerByte](/protocol-parameters/tx-fee-per-byte/)). The fixed part is the same for a tiny transfer and for a large transaction.

At a fixed part of 155,381 lovelace (about 0.155 ada) and 44 lovelace per byte, a simple 300 byte transfer pays 155,381 + 13,200 = 168,581 lovelace, about 0.17 ada. Most of the fee of a small transaction is this fixed part.

The constitution calls it the minimum fee constant.

## History

On mainnet it has been 155,381 lovelace since the Shelley hard fork and has never changed.

## Limits

The constitution keeps it between 100,000 lovelace (0.1 ada) and 10,000,000 lovelace (10 ada). The lower bound protects the network against cheap denial of service attacks, the upper bound makes sure a transaction can still be paid for. Two guidelines ask that the fees and the script prices are adjusted together, and that every change weighs the cost of an attack against the largest fee a transaction can have.
