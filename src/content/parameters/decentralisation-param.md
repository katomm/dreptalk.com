---
ledgerKey: decentralisationParam
plainName: Federated share of blocks
description: "decentralisationParam (d) set the share of Cardano blocks made by the federated nodes until stake pools made every block. Its history and retirement."
related:
  glossary: [spo, hard-fork-initiation]
  guides: []
updated: 2026-12-19
---

## What it does

When the Shelley hard fork brought stake pools to Cardano, the federated nodes run by the founding entities still made blocks. This parameter, called d, set their share. At 1 the federated nodes made every block, at 0 stake pools made every block. Lowering it step by step handed block production to the community.

## History

On mainnet it started at 1 with the Shelley hard fork and was lowered in many small steps over the Shelley, Allegra and Mary eras until it reached 0. Since then stake pools make every block. The Babbage era removed the parameter, as there was nothing left to hand over.

## Limits

The parameter was retired before the constitution existed, so the constitution sets no limits for it.
