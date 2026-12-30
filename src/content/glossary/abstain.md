---
term: "Abstain"
description: "Abstain is a vote option and a predefined delegation choice in Cardano governance: abstained stake records no position and is excluded from ratification percentages."
group: "Voting and delegation"
order: 3
updated: 2026-12-30
---

**Abstain** appears in Cardano governance in two places. As a vote, it lets a [DRep](/glossary/drep/) or other voter formally record participation on a [governance action](/glossary/governance-action/) without taking a position: abstained stake is excluded when the Yes share is computed, so it neither helps nor blocks ratification. This differs from simply not voting: the power of an active DRep that does not vote counts as No.

As a [delegation](/glossary/delegation/) choice, **Always Abstain** is one of the two predefined options every ada holder can pick instead of a specific DRep. Stake delegated this way is treated as abstaining on every action automatically, keeping it out of the tallies while still satisfying the requirement to have a governance delegation set. One exception is the SPO vote on a hard fork, where a pool that does not vote counts as No even if its reward account delegates to Always Abstain.

## Related

- [How to delegate your voting power to a DRep](/help/delegate-to-a-drep/)
- [How to vote on a governance action as a DRep](/help/voting/)
