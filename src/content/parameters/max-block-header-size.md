---
ledgerKey: maxBlockHeaderSize
plainName: Maximum block header size
description: "maxBlockHeaderSize caps the size of a Cardano block header, the part nodes check before fetching a block. Its limits and its history."
related:
  glossary: [spo]
  guides: [voting-as-an-spo]
updated: 2026-12-19
---

## What it does

Every block has a header with the information needed to check it: who made it, where it sits in the chain and the proofs that the pool was allowed to make it. Nodes pass headers around first and fetch the full block only when they want it. This parameter caps the size of the header in bytes.

Only the protocol decides what a header contains, so this parameter rarely needs to move. It matters mostly to stake pools and node developers.

The constitution calls it the maximum block header size.

## History

On mainnet it has been 1,100 bytes since the Shelley hard fork and has never changed.

## Limits

The constitution allows at most 5,000 bytes, and it must not be negative. It must be large enough for the largest valid header, should normally rise only when the protocol changes, and should fit into what a network connection may send before its first reply (3 or 10 packets).
