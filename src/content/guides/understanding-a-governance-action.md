---
title: "Understanding a governance action page"
description: "A tour of a Cardano governance action page on DRepTalk: the Overview, Discussion, Votes, On-chain Data, and History tabs, the voting information sidebar, and why some rationales in the discussion are frozen."
cardLabel: "Reading a governance action"
category: "Understanding governance"
order: 1
updated: 2026-12-30
faqs:
  - q: "Who can post in a governance action's discussion?"
    a: "Anyone can read. Posting needs a sign-in with an on-chain governance role, and delegators can only read."
  - q: "Why is a rationale post in the discussion marked as frozen?"
    a: "It copies a rationale committed on-chain with a vote, so it cannot be edited here."
  - q: "Why is a vote marked as not counted?"
    a: "It was cast after the action was already ratified, so it did not change the outcome."
  - q: "Are the vote numbers on the page live?"
    a: "No. Tallies sync from the chain about every 15 minutes and vote lists about every 20 minutes while an action is open, and each page shows the time of its data."
---

Every Cardano governance action has its own page on DRepTalk, whether or not
anyone has commented on it yet. The page collects everything about the action
in one place: what it proposes, what the community says about it, who voted
and why, and where it stands in its lifecycle. This guide walks through each
part of the page.

You can reach an action from the [governance actions list](/c/governance-actions/),
from a DRep's voting record, or by pasting its id into the search box. The
list offers several sort orders. [Sorting governance
actions](/help/sorting/) explains what each one means.

## The tab bar

Under the action's title sits a tab bar with five tabs: **Overview**,
**Discussion**, **Votes**, **On-chain Data**, and **History**. Discussion and
Votes carry counts, so you can see at a glance how much conversation and how
many votes an action has drawn. On a phone the bar scrolls sideways.

<img class="shot" src="/help/shots/ga-tabs.webp" alt="A governance action page header on DRepTalk with the tab bar: Overview, Discussion, Votes, On-chain Data, and History" width="1180" height="178" loading="lazy" />

## Overview

The Overview is what the proposer submitted: a summary of the on-chain
changes the action would make, followed by the abstract, motivation, and
rationale from the proposal's metadata. It is the tab to read first when you
want to understand what is actually being decided.

Below the proposal text, **Rationale highlights** shows a balanced selection
of vote rationales: the strongest Yes and No positions by voting power, side by
side where the screen is wide enough, each expandable in place. A side without a
rationale says so. It is a quick way to hear the best argument from both sides
without reading every vote.

The sidebar next to the content answers the status questions:

- **Status.** Where the action stands (active, ratified, enacted, expired)
  and, while it is open, when the voting window ends. The labels are
  explained in [Governance action statuses](/help/governance-statuses/).
- **Voting information.** One row per voting body (DReps, SPOs, the
  Constitutional Committee). The DRep and SPO rows show the Yes share
  of the counted stake: the same basis the chain uses for ratification, where
  abstaining stake is excluded and stake that did not vote is folded into the
  No side. In the SPO vote on a hard fork, pools whose reward account delegates
  to Always Abstain count as No too, unless they vote. The Constitutional Committee row counts seats instead and reads
  "of the counted seats". Actions with an on-chain approval threshold show
  the threshold as a marker on the bar and a Met or Not met verdict. Where a
  stake breakdown is available, an "excluded" line under the bar expands to
  a full-stake breakdown of what the tally counts and what it leaves out.
  While an action is open and a body is Not met, a line under its row says
  whether the remaining votes can still reach the threshold. When DReps
  can still carry it, the DRep row links to **Path to pass** on the Votes tab: the fewest DReps whose Yes
  would get the action over the line, largest first.
  Not every body votes on every action: [Governance action
  types](/help/governance-action-types/) lists who votes on what.
- **Proposer** and **Authors.** Who submitted the action and who signed its
  proposal document. **More from this proposer** lists their other actions.
- **Discussed as a draft.** Shown when the action links a
  [Proposal Drafts](/help/get-feedback-on-a-proposal/) thread, where it was
  discussed before submission.
- **References.** The links from the proposal document.

<img class="shot" src="/help/shots/ga-voting-info.webp" alt="The voting information card on an open treasury withdrawal: one row per voting body with the yes share, a threshold marker on the bar, a Not met verdict, the excluded stake, and a line saying the action is only reachable if DReps who voted No switch, with a link to the 12 DReps who would have to switch" width="300" height="610" loading="lazy" />

## Discussion

The Discussion tab is the action's public thread. Anyone can read it without
signing in. Posting requires an on-chain governance identity: DReps,
proposers, SPOs, and Constitutional Committee members can
[sign in](/help/signing-in/) and post. A proposer can also authorize
co-proposers to write in this one thread, and their posts carry a team badge. Every post carries its author's
verified on-chain identity and links back to their profile, so you always
know whether a comment comes from a DRep, the proposer, or another voter.

### Frozen rationales

Some posts in the discussion are labeled **Rationale** and marked as
**frozen**. These are vote rationales that a DRep chose to cross-post into
the thread when casting their vote. The original document is committed
on-chain together with the vote and cannot change afterwards, so the
discussion copy cannot be edited either: what you read is exactly what was
committed, with a link to the on-chain record. You can reply to a frozen
rationale like any other post.

If the DRep votes again on DRepTalk with a new rationale, the frozen copy is
replaced by the new one, or removed if they leave the cross-post box
unchecked this time. A re-vote without a rationale, or one cast outside
DRepTalk, leaves the copy in place. When that re-vote switched position, the
copy carries a note that the author has since changed their vote, with a
link to their current position.

<a href="https://dreptalk.com/t/withdraw-120-000-000-ada-for-alphagrowth-s-cardano-prime-a59c03bc/?tab=discussion#post-61669166-a308-47dd-bf1b-f53e3daf7f75"><img class="shot" src="/help/shots/ga-frozen.webp" alt="A frozen rationale post in a discussion thread: a DRep's cross-posted vote rationale with Voted Yes and Rationale badges and a frozen notice linking to the on-chain record" width="844" height="290" loading="lazy" /></a>

This one is live too: [read this frozen rationale in its
discussion](https://dreptalk.com/t/withdraw-120-000-000-ada-for-alphagrowth-s-cardano-prime-a59c03bc/?tab=discussion#post-61669166-a308-47dd-bf1b-f53e3daf7f75).

## Votes

The Votes tab lists every DRep and SPO vote on the action, with a toggle to
switch between the two bodies. A third **CC** segment appears when the action
has Constitutional Committee votes. DRep votes show the newest first by
default, and a **Voting power** option sorts them by the DRep's current
voting power instead. SPO votes are ordered by the newest vote first. Rows
with a rationale expand in place so you can read the reasoning without
leaving the page. Rationales of votes cast outside DRepTalk are loaded only
for DReps with at least 10,000 ada of voting power, so a smaller DRep's
linked rationale shows **Rationale not loaded**. A vote that links a
rationale DRepTalk could not read shows **Rationale unavailable**. Above
the list, a short concentration strip reads how few voters cast half of the
voted power, the largest voter's share, the combined top 5, and how many of
the largest voters together held as much power as the threshold required.
While the action is open and the DRep threshold is not met, a collapsed
**Path to pass** box above the list names the fewest DReps whose Yes, a first
vote or a switch, would reach the threshold, at today's voting power. It
stays hidden early on, while more power is still open than has voted.

Two markers are worth knowing:

- **Changed votes.** While an action is open, a voter can vote again and the
  newer vote replaces the older one. When that happened, the row shows the
  earlier votes too, so vote changes are transparent rather than silent. A
  re-vote that switched position carries a **Changed** tag, one that kept the
  position (for example to attach a rationale) carries a **Revoted** tag.
- **Not counted.** Votes can technically still be cast after an action is
  ratified, but the tally was frozen at ratification. Late votes appear in
  the list and are marked as not counted in the outcome.

<a href="https://dreptalk.com/t/net-change-limit-cardano-treasury-epochs-613-713-7ac0d510/?tab=positions#voter-drep1y2csyxt7u2hl4674pl9cef5lknafaw5nraxvyx033kmd0es3awuv0"><img class="shot" src="/help/shots/ga-votes.webp" alt="A vote row on the Votes tab, expanded to show the DRep's rationale, with a Changed badge, the superseded earlier vote, and a Share button" width="840" height="269" loading="lazy" /></a>

The row above is a real example. [See this vote live on the action's Votes
tab](https://dreptalk.com/t/net-change-limit-cardano-treasury-epochs-613-713-7ac0d510/?tab=positions#voter-drep1y2csyxt7u2hl4674pl9cef5lknafaw5nraxvyx033kmd0es3awuv0),
including the earlier vote it replaced.

Rows that expand, because they carry a rationale or earlier votes, have a
**Share** button. For a DRep or SPO vote with a rationale it shares the vote's own page,
otherwise it shares a link that opens this tab at that vote. See [Linking
to DReps,
governance actions, and votes](/help/linking/).

## On-chain Data

The On-chain Data tab shows the action's raw on-chain fields: ids, type,
deposit, return address, epochs, and the anchor URL and hash. The changes the
action would make, such as parameter values or withdrawal amounts, are on the
Overview tab.

## History

The History tab shows the action's lifecycle as a timeline: when it was
submitted, how support developed over the voting window, and how it ended.
A chart tracks cumulative Yes support per voting body across the window, with
explicit No votes drawn below the zero line, so
you can see whether an action cleared its threshold early or crossed the
line late. Epochs are shown with their calendar dates. A **Compare with**
picker overlays a second, concluded action on the chart, with actions of the
same type listed first,
both curves aligned on day 0 of their own voting window.

## Related

- [Governance action types](/help/governance-action-types/)
- [Governance action statuses](/help/governance-statuses/)
- [Sorting governance actions](/help/sorting/)
- [Writing a vote rationale](/help/writing-a-vote-rationale/)
