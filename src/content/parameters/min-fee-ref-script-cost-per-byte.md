---
ledgerKey: minFeeRefScriptCostPerByte
plainName: Fee per byte of a reference script
description: "minFeeRefScriptCostPerByte sets the fee per byte for using reference scripts on Cardano. The rate rises in steps, so large scripts cost more per byte."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

A reference script is a script stored once in an output on chain, so that later transactions can point to it instead of carrying the whole script again. Since the Conway era, a transaction that uses reference scripts pays an extra fee for their size. This parameter sets that fee in lovelace per byte.

The price rises in steps. The base rate applies to the first 25,600 bytes of reference scripts in a transaction. Each further group of up to 25,600 bytes has a rate 1.2 times the previous group's rate. So very large scripts get more expensive per byte. For example, at 15 lovelace per byte, a transaction that uses a 10,000 byte reference script pays an extra 150,000 lovelace, 0.15 ada.

The constitution calls it minFeeRefScriptCoinsPerByte.

## The limits in plain words

The constitution allows at most 1,000 lovelace (0.001 ada) per byte, so that transactions can still be paid for. The value must not be negative. The guidelines recommend adjusting it whenever the script prices or the fixed fee change. Any change must consider whether it makes a denial of service attack cheaper or raises the largest possible fee. The guardrails script cannot check this.
