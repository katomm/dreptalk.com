---
ledgerKey: committeeMaxTermLength
plainName: Longest term of a committee member
description: "committeeMaxTermLength sets the longest term a Cardano constitutional committee member can be elected for, in epochs. Its limits and its history."
related:
  glossary: [constitutional-committee, update-constitutional-committee]
  guides: [voting-as-a-cc-member]
updated: 2026-12-19
---

## What it does

Members of the constitutional committee are elected with an expiry epoch. This parameter caps how far ahead that expiry may be when a member is added or their term is extended. It makes sure every seat comes up for a new decision regularly. One epoch is 5 days.

At 146 epochs, a member can be elected for at most about two years at a time.

The constitution calls it the maximum term length for the constitutional committee members.

## History

On mainnet it was set to 146 epochs at the Chang hard fork by Conway genesis and has not changed since.

## Limits

The constitution keeps it between 18 epochs (about three months) and 293 epochs (about four years), and it must be neither zero nor negative. It says it should not exceed 220 epochs, about three years.
