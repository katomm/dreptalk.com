---
ledgerKey: committeeMinSize
plainName: Minimum size of the constitutional committee
description: "committeeMinSize sets the fewest members the Cardano constitutional committee needs to approve governance actions. What it means, limits and history."
related:
  glossary: [constitutional-committee, update-constitutional-committee]
  guides: [voting-as-a-cc-member, governance-action-types]
updated: 2026-12-19
---

## What it does

The constitutional committee checks every governance action, except no confidence motions and committee updates, against the constitution. This parameter is the fewest active members the committee needs. If fewer members are active, for example because their terms ran out, the committee can no longer approve actions, and those actions wait until enough members are active again. The constitution describes it as the fewest members a committee may have after an action that changes the committee.

At 5, the committee needs at least 5 active members to approve actions.

## History

On mainnet it was set to 7 at the Chang hard fork by Conway genesis and later lowered to 5 by a governance action.

## Limits

The constitution keeps it between 3 and 10, and it must not be negative.
