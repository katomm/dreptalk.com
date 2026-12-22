---
title: "Cardano voting power delegation: how to delegate to a DRep"
description: "How ada holders delegate Cardano voting power to a DRep in their wallet or on DRepTalk, why it is needed to withdraw staking rewards, and how to switch later."
cardLabel: "Delegating to a DRep"
category: "Start here"
order: 2
updated: 2026-12-22
---

Every ada holder on Cardano has voting power in the governance system. If you
do not want to vote yourself, you can hand that power to a DRep (delegated
representative) who will vote on your behalf. This step is called voting power
delegation. This guide explains how
delegation works, how to choose a DRep, and what your options are if you
prefer not to delegate to a specific person.

## What delegating voting power means

When you delegate your voting power, your ada stays in your wallet the entire
time. You are not sending your ada anywhere and you do not lock it up. The
only thing you are delegating is the right to cast governance votes with your
stake weight.

Delegating voting power is also completely separate from staking your ada to a
stake pool for rewards. You can do both at the same time: keep your ada staked
to a stake pool and simultaneously delegate your governance vote to a DRep.
Changing one does not affect the other.

Your delegation is proportional to your stake. If you hold a larger balance,
your delegation carries more weight in the governance system.

## Choosing a DRep

Browse the [DRep directory](/dreps/) to find someone whose views align with
yours. Each DRep profile shows their name, a bio describing their governance
philosophy, and their activity: which actions they voted on and what
rationales they published.

Not sure where to start? [Find your DRep](/match/) asks how you would have
voted on real, completed governance actions and ranks the DReps whose on-chain
votes line up with your answers, each with a link to their written rationale
where one exists. Matching runs in your browser, your answers never leave your
device.

A few things worth checking before you delegate:

- **Activity.** Has this DRep voted recently? Missed votes reduce their
  effectiveness as your representative.
- **Rationales.** Do they explain their votes? Published rationales let you
  judge whether their reasoning matches your own values.
- **Profile completeness.** A well-maintained profile is a good signal that
  the DRep is engaged.

There is no lock-in. You can switch to a different DRep or change your
delegation at any time.

## How the DRep list is ordered

The [DRep list](/dreps/) opens with DReps who vote regularly. A DRep is in this
first group when all of these are true:

- it is active
- its metadata has a name
- it holds at least 25,000 ada of voting power (1,000 ada on the preprod test network)
- it voted on at least 70% of the governance actions it could vote on, as counted on its [report card](/help/drep-report-card/)
- its metadata does not ask to be left out of listings

The first group is shown in an order that changes every day, so no DRep holds
the top position. Every other DRep follows below, ordered by the share of
actions voted on, with higher voting power first on a tie and DReps without a
report card last.

Within the first group, voting power does not decide the order. A large DRep and a small one have the
same chance of being at the top on a given day. If you want the rankings, the
control above the list switches to **Voting power** or **Delegators**. To see
who votes most or who explains their votes most, click **Voted** or
**Rationales** in the table header. A second click goes back to the daily
order. The list remembers your choice in this browser.

A new DRep gets a report card once five governance actions it could vote on
have been decided. From then on it can enter the first group, if it meets
every condition above.

## How to delegate

You can delegate directly on DRepTalk, or from inside your wallet. Both
paths end the same way: your wallet signs and submits a delegation
certificate, and once it confirms on-chain your voting power is delegated.
Your wallet needs a registered stake key. Most wallets register it when you
first delegate your ada to a stake pool, and that registration is a separate
transaction with its own refundable deposit. The vote delegation itself has
no deposit. You pay only a small network fee, similar to a standard Cardano
transaction.

**On DRepTalk:**

1. Open the profile of the DRep you chose in the [DRep
   directory](/dreps/).
2. Click **Delegate** and connect your wallet. Retired DReps have no
   Delegate button, since they can no longer vote.
3. Review the delegation in your wallet and confirm. The wallet shows the
   exact cost before anything is sent. DRepTalk never sees your keys.

**In your wallet:**

1. Open the governance or voting section of your wallet (Lace, Eternl, Yoroi
   and Typhon all have one).
2. Find the DRep you want to delegate to. You can search by DRep ID, which
   you can copy from their profile on the [DRep directory](/dreps/).
3. Select the DRep and confirm the delegation transaction.

## Why your wallet asks for a DRep before withdrawing rewards

Since the Plomin hard fork in January 2025, a wallet can only withdraw staking
rewards if its stake key has a voting power delegation. Rewards keep
accumulating either way, only the withdrawal is blocked. If you try without a
delegation, the transaction fails, and some wallets show the ledger error
`ConwayWdrlNotDelegatedToDRep`.

Any of the three choices satisfies the rule: a specific DRep, Always Abstain or
No Confidence. Delegate once, and the withdrawal works from then on. A proposal
to drop this requirement exists as CIP-0181, but until a hard fork includes it,
the rule applies.

## Abstain and No Confidence

Besides delegating to a specific DRep, two special options exist:

**Always Abstain** registers your stake as participating in governance but
counts your weight on neither the Yes nor the No side of any action. Use this
if you want to signal that you are an active participant but you prefer not to
take a position on current proposals. Abstaining stake is recorded as active
participation but counts for neither side, so it does not push an action toward
or away from its approval threshold.

**No Confidence** signals that you believe the current constitutional
committee should not hold its role. Your stake is counted toward the "no confidence" pool
of DRep voting power: it supports motions of no confidence and counts against
other actions that need DRep approval. Use this if you want your stake to
reflect a consistent no-confidence stance without delegating to a specific DRep.

You can pick either one in your wallet, in place of a specific DRep, or on
DRepTalk: the [always abstain](/dreps/always-abstain/) and
[always no confidence](/dreps/always-no-confidence/) pages each have a
Delegate button that runs the same wallet flow as a DRep profile.

## Switching or changing later

You can re-delegate at any time. Submit a new delegation transaction to a
different DRep (or to Abstain, or No Confidence), and the latest delegation
wins. There is nothing to withdraw or cancel first. The new transaction simply
replaces the old one.

The only cost is the small network fee for each delegation transaction.

## After you delegate: follow what your DRep does

Delegation is not the end of the story. You can sign in to DRepTalk as a
delegator (a free, read-only message signature) to see your DRep's votes and
rationales on your start page, spot open actions they have not voted on yet,
and get notified when they act. See
[Tracking your delegation](/help/for-delegators/). The private
[My DRep](/my-drep/) page adds the longer view: everything your DRep has done
since your delegation started, explained in [Following your own
DRep](/help/my-drep/).

## Related

- [Tracking your delegation](/help/for-delegators/)
- [Following your own DRep](/help/my-drep/)
- [How DRep matching works](/help/drep-matching/)
- [How to become a DRep](/help/become-a-drep/)
- [Governance action types](/help/governance-action-types/)
