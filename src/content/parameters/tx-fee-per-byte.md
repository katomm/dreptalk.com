---
ledgerKey: txFeePerByte
plainName: Fee per byte of a transaction
description: "txFeePerByte sets how much every byte of a Cardano transaction adds to its fee, so bigger transactions with more inputs and outputs pay more."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

Every Cardano transaction pays a fee made of two parts: a fixed amount ([txFeeFixed](/protocol-parameters/tx-fee-fixed/)) and an amount for each byte of the transaction. This parameter is the second part, in lovelace per byte (1 ada is 1,000,000 lovelace). Bigger transactions, with more inputs, outputs, tokens or metadata, pay more.

The constitution writes the rule as fee = txFeeFixed + txFeePerByte x size in bytes. For example, at 44 lovelace per byte and a fixed part of 155,381 lovelace, a simple 300 byte transfer pays 13,200 + 155,381 = 168,581 lovelace, about 0.17 ada. Transactions that run scripts or use reference scripts pay extra on top of this.

The constitution calls it the minimum fee coefficient.

## The limits in plain words

The constitution keeps it between 30 lovelace (0.00003 ada) and 1,000 lovelace (0.001 ada) per byte. The lower bound protects the network against cheap denial of service attacks. The upper bound makes sure a transaction can still be paid for. The guidelines recommend adjusting the fees whenever the script prices change. Any change must consider whether it makes an attack cheaper or raises the maximum fee so high that a transaction can no longer be built. The guardrails script cannot check this.
