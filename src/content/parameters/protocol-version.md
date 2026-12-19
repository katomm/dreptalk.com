---
ledgerKey: protocolVersion
plainName: Protocol version
description: "protocolVersion tells which rules the Cardano network runs. Each new major version is a hard fork. This page lists every hard fork since Shelley."
related:
  glossary: [hard-fork-initiation, governance-action]
  guides: [governance-action-types]
updated: 2026-12-19
---

## What it does

The protocol version has a major and a minor number. A new major version is a hard fork: the network switches to new ledger rules. These can add features, introduce parameters or retire existing ones. Every node has to run software that knows the new rules before the switch, or it falls behind.

From the Plomin hard fork on, the switch is decided on chain with a hard fork initiation action. Stake pools and the constitutional committee approved Plomin itself during the bootstrap phase of on-chain governance. Later hard forks also need DRep approval. Before Plomin, hard forks were started by protocol update proposals signed with the genesis delegate keys.

## The limits in plain words

The constitution's rules for hard fork actions (HARDFORK-01 to HARDFORK-08) apply here. The guardrails script cannot check these rules. Voters and the constitutional committee have to make sure they are followed. A new major version must be exactly one higher than the current one and then start with minor version 0. Without a new major version, the minor version must go up. At least 85% of the stake behind the pools should run a node that can handle the new rules before the switch.
