---
ledgerKey: protocolVersion
plainName: Version of the ledger rules
description: "protocolVersion tells which rules the Cardano network runs. Each new major version is a hard fork. The full list of hard forks since Shelley."
related:
  glossary: [hard-fork-initiation, governance-action]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

The protocol version has a major and a minor number. A new major version is a hard fork: the network switches to new ledger rules, which can add features, new parameters or retire old ones. Every node has to run software that knows the new rules before the switch, or it falls behind.

From the Plomin hard fork on, the switch is decided on chain with a hard fork initiation action. Plomin itself was approved by the stake pools and the constitutional committee during the bootstrap phase of on-chain governance, later hard forks also need the DReps. Before Plomin, hard forks were started by protocol update proposals signed with the genesis delegate keys.

## History

On mainnet the network moved from version 2 (Shelley) through Allegra, Mary, Alonzo, Lobster, Vasil, Valentine, Chang and Plomin to version 11, van Rossem.

## Limits

The constitution's rules for hard fork actions (HARDFORK-01 to HARDFORK-08) apply here. The guardrails script cannot check any of them, so they rest on the voters and the constitutional committee. A new major version must be exactly one higher than the current one and then start with minor version 0. Without a new major version, the minor version must go up. At least 85% of the stake behind the pools should run a node that can handle the new rules before the switch.
