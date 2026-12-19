---
ledgerKey: maxTxSize
plainName: Maximum transaction size
description: "maxTxSize caps the size of a single Cardano transaction in bytes. It limits how many inputs, outputs, tokens and scripts one transaction can hold."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

This parameter caps the size of one transaction in bytes. It limits how many inputs, outputs, tokens, signatures, metadata and scripts fit into a single transaction. A transaction that would be larger has to be split into several.

A simple transfer takes a few hundred bytes. The limit matters mostly for large script transactions and big batches.

The constitution calls it the maximum transaction size.

## The limits in plain words

The constitution allows at most 32,768 bytes (32KB). It must not be negative or lowered, and it must not exceed the block size. It should not grow by more than 2,560 bytes in one epoch, ideally 2,048 bytes or less, and should stay at no more than a quarter of the block size.
