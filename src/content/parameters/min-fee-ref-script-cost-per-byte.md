---
ledgerKey: minFeeRefScriptCostPerByte
plainName: Fee per byte of a reference script
description: "minFeeRefScriptCostPerByte sets the fee per byte for using reference scripts on Cardano, with a higher rate for large scripts. Limits and history."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

A reference script is a script stored once in an output on chain, so that later transactions can point to it instead of carrying the whole script again. Since the Conway era a transaction that uses reference scripts pays an extra fee for their size, set by this parameter in lovelace per byte.

The price rises in steps. The first 25,600 bytes of reference scripts in a transaction cost the base rate, each further block of 25,600 bytes costs 1.2 times the rate of the block before it. So very large scripts get more expensive per byte. At 15 lovelace per byte, a transaction that uses a 10,000 byte reference script pays an extra 150,000 lovelace, 0.15 ada.

The constitution calls it minFeeRefScriptCoinsPerByte.

## History

On mainnet it was set to 15 lovelace per byte at the Chang hard fork by Conway genesis and has not changed since.

## Limits

The constitution allows at most 1,000 lovelace (0.001 ada) per byte, so that transactions can still be paid for, and the value must not be negative. Two guidelines ask that it is adjusted together with the script prices and the fixed fee, and that every change weighs the cost of a denial of service attack against the largest possible fee.
