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

The price rises in steps. The first 25,600 bytes of reference scripts in a transaction cost the base rate, each further 25,600 bytes cost 1.2 times the rate of the 25,600 bytes before them. So very large scripts get more expensive per byte. At 15 lovelace per byte, a transaction that uses a 10,000 byte reference script pays an extra 150,000 lovelace, 0.15 ada.

The constitution calls it minFeeRefScriptCoinsPerByte.

## The limits in plain words

The constitution allows at most 1,000 lovelace (0.001 ada) per byte, so that transactions can still be paid for, and the value must not be negative. A guideline says it should be adjusted whenever the script prices or the fixed fee are. The constitution also requires, without the guardrails script being able to check it, that every change weighs the cost of a denial of service attack against the largest possible fee.
