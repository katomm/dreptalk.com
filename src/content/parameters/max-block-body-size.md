---
ledgerKey: maxBlockBodySize
plainName: Maximum block size
description: "maxBlockBodySize caps how many bytes of transactions fit in one Cardano block, and so the network's capacity. Its limits and its history."
related:
  glossary: [spo, protocol-parameter-change]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

A block carries the transactions the network accepts, and this parameter caps the size of its body in bytes. Together with the block interval it sets how much the network can carry. A larger block fits more transactions, but takes longer to send to every node. If blocks travel too slowly, stake pools miss each other's blocks and the chain forks more often.

The constitution calls it the maximum block body size.

## History

On mainnet it started at 65,536 bytes (64KB) with the Shelley hard fork and was raised in three steps during the Alonzo era to 90,112 bytes (88KB).

## Limits

The constitution keeps it between 24,576 bytes (24KB) and 122,880 bytes (120KB). It must fit at least one transaction of the largest size, and it must not be lowered except when security, performance or functionality is at risk. A change should move it by at most 10,240 bytes per epoch, ideally 8,192 bytes or less. Every increase needs benchmarks that show blocks still reach the network in time: the target is 3 seconds for the whole block diffusion, with 95% of blocks arriving within 5 seconds.
