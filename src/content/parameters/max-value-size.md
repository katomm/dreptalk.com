---
ledgerKey: maxValueSize
plainName: Maximum size of the tokens in an output
description: "maxValueSize caps how many bytes the ada and tokens in one Cardano output can take. A wallet with many tokens has to spread them over several outputs."
related:
  glossary: [protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

An output on Cardano can hold ada and any number of native tokens. This parameter caps the size in bytes of that bundle, which the ledger calls the value of the output. It limits how many different tokens one output can carry. A wallet with many different tokens has to spread them over several outputs.

The constitution calls it the maximum size of a serialized asset value. Its guardrails sit in the technical and security part of the constitution, but it is voted on with the network group.

## The limits in plain words

The constitution allows at most 12,288 bytes (12KB). It must not be negative or reduced, must stay below the transaction size, and must be large enough for every output that already exists on chain or that new ledger rules could produce.
