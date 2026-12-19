---
ledgerKey: utxoCostPerByte
plainName: Minimum ada per byte of an output
description: "utxoCostPerByte sets the minimum ada every Cardano output must hold, per byte of its size. You get this ada back when you spend the output."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

Every output on Cardano, the piece of a wallet balance that sits at an address, has to hold a minimum amount of ada. The minimum grows with the size of the output: an output with tokens, a datum or a script takes more space on every node and so has to hold more ada. You get this ada back when you spend the output, so it works like a deposit for the storage you use.

The ledger computes the minimum as (160 + the output size in bytes) x this parameter. For example, at 4,310 lovelace per byte, a plain ada output of 71 bytes must hold 231 x 4,310 = 995,610 lovelace, just under 1 ada. An output with one token, 116 bytes, must hold about 1.19 ada.

It replaced the fixed [minUTxOValue](/protocol-parameters/min-utxo-value/) with the Alonzo hard fork. Since Babbage, the rate has been measured per byte. Before that, it was measured per word of 8 bytes.

The constitution calls it the minimum lovelace deposit per byte of serialized UTxO.

## The limits in plain words

The constitution keeps it between 3,000 and 6,500 lovelace per byte, and it must be neither zero nor negative. The guidelines recommend that every change accounts for the cost and duration of an attack that fills the nodes' memory, the memory full node users can be expected to have, the sizes of outputs and the current memory use of the nodes.
