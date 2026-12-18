---
ledgerKey: dRepVotingThresholds
plainName: DRep approval thresholds
description: "dRepVotingThresholds set the share of active DRep stake that must vote yes for each type of Cardano governance action. All ten, their limits and history."
related:
  glossary: [drep, voting-power, governance-action, abstain]
  guides: [governance-action-types, voting, governance-statuses]
updated: 2026-12-19
---

## What it does

DReps vote on governance actions with the stake delegated to them. For an action to pass the DRep vote, the stake that voted yes has to reach a threshold, measured against the active voting stake. Stake that abstains does not count either way, and the stake of inactive DReps is left out.

There are ten thresholds, one for each kind of decision: a motion of no confidence, updating the constitutional committee (normal and in a state of no confidence), a new constitution, a hard fork, a treasury withdrawal, and parameter changes in each of the four groups (network, economic, technical and governance). Stake pools and the constitutional committee have their own votes, and an action needs every vote that applies to it.

At 67% for a treasury withdrawal, about two thirds of the active DRep stake has to vote yes for a withdrawal to pass the DRep vote.

## History

On mainnet all ten were set at the Chang hard fork by Conway genesis and have not changed since.

## Limits

Every threshold must be above 50% and at most 100%. The constitution adds a range for most of them: 51% to 75% for the economic, network and technical parameter groups and for no confidence, 75% to 90% for the governance parameter group, 51% to 80% for a hard fork, 65% to 90% for a new constitution and 51% to 90% for committee updates. The treasury withdrawal threshold has no range of its own.
