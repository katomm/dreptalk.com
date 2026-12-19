---
ledgerKey: txFeeFixed
plainName: Fixed fee of every transaction
description: "txFeeFixed is the fixed part of every Cardano transaction fee. A tiny transfer and a large transaction pay the same fixed amount."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

Every Cardano transaction pays a fee made of two parts: this fixed amount, and an amount for each byte of the transaction ([txFeePerByte](/protocol-parameters/tx-fee-per-byte/)). The fixed part is the same for a tiny transfer and for a large transaction.

For example, at a fixed part of 155,381 lovelace (about 0.155 ada) and 44 lovelace per byte, a simple 300 byte transfer pays 155,381 + 13,200 = 168,581 lovelace, about 0.17 ada. Most of the fee of a small transaction is this fixed part.

The constitution calls it the minimum fee constant.

## The limits in plain words

The constitution keeps it between 100,000 lovelace (0.1 ada) and 10,000,000 lovelace (10 ada). The lower bound protects the network against cheap denial of service attacks. The upper bound makes sure a transaction can still be paid for. The guidelines recommend adjusting the fees whenever the script prices change. Any change must consider whether it makes an attack cheaper or raises the maximum fee so high that a transaction can no longer be built. The guardrails script cannot check this.
