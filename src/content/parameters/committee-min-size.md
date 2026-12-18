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

The constitutional committee checks every governance action, except no confidence motions and committee updates, against the constitution. This parameter is the fewest active members the committee needs. If fewer members are active, for example because their terms ran out, the committee can no longer approve actions. Those actions wait until enough members are active again, and they can expire in the meantime. This check did not apply during the bootstrap phase of on-chain governance. The constitution describes it as the fewest members a committee may have after an action that changes the committee.

At 5, the committee needs at least 5 active members to approve actions.

## The limits in plain words

The constitution keeps it between 3 and 10, and it must not be negative.
