---
title: "How to vote on a governance action as a DRep"
description: "How a registered DRep casts a Yes, No, or Abstain vote on an open governance action directly on DRepTalk, with an optional rationale, signing in their own wallet."
cardLabel: "How to vote"
category: "For DReps"
order: 3
updated: 2026-12-08
---

As a registered DRep you can vote on open governance actions directly on DRepTalk and sign the vote in your own wallet. Voting is the core of the role: it is how you turn the voting power delegated to you into a decision on each action. This guide covers who can vote, how the flow works, and what happens to your vote and rationale.

## Who can vote

Voting is open to DReps whose registration is active on-chain, using a wallet that supports DRep features (Lace, Eternl, or Typhon work well). Reading governance actions and discussion is public and needs no wallet, but casting a vote requires you to be connected and recognized as an active DRep. SPOs, constitutional committee members, and direct voters do not vote through this flow. How a stake pool operator votes is covered in [Voting as an SPO](/help/voting-as-an-spo/), and committee members vote with their hot key as described in [Voting as a committee member](/help/voting-as-a-cc-member/).

## How to vote

You can vote in two places: inline on a governance action, or from your voting dashboard.

1. Connect your wallet and make sure you are on the right network.
2. Open an action that is still accepting votes, or go to your voting dashboard to see every open action and how you have voted so far.
3. Choose **Yes**, **No**, or **Abstain**.
4. Optionally add a rationale explaining your decision.
5. Approve the transaction in your wallet.

The vote is built for you, but your wallet signs and submits it. Your private keys never leave your wallet. DRepTalk never sees them. Your vote appears immediately and is confirmed once it is recorded on-chain.

On the voting dashboard you can also pick choices for several open actions and submit them in one transaction. [Voting on multiple actions](/help/voting-on-multiple-actions/) explains the batch flow and its limits.

### Multisig DReps

A DRep with a script credential votes on the action page with its own flow. One member picks the choice, optionally adds a rationale, and clicks **Start vote**, which uses their wallet to build the transaction. They share the co-sign link with the other script members, who each sign offline with their DRep key and paste the result under **Add signature**. Once enough signatures are collected, the wallet that started the vote clicks **Submit vote** to complete it. Batch voting is not available for script DReps.

<div data-demo="multisig-steps"></div>

## Adding a rationale

A rationale is optional but encouraged. When you include one, it is recorded with your vote on-chain and shown on the action's Votes tab, and you can see the link to the on-chain record before you sign. A checkbox lets you also post a copy into the action's discussion thread so others can respond, that cross-post is off by default. The on-chain rationale is permanent and cannot be edited, since it reflects what was committed on-chain. A rationale written on DRepTalk is stored directly, whatever your voting power. For votes cast outside DRepTalk, the rationale document is fetched only for DReps with at least 10,000 ada of voting power. Below that, the vote shows Rationale not loaded, has no rationale text on DRepTalk, and gets no vote page of its own. Above it, the vote shows Rationale unavailable until the linked document can be read. For what makes a good rationale and how to structure it, see [Writing a vote rationale](/help/writing-a-vote-rationale/).

<img class="shot" src="/help/shots/vote-panel.webp" alt="The Cast your vote panel on a governance action: Yes selected, a rationale added, and the checkbox to also post the rationale under the discussion" width="322" height="459" loading="lazy" />

## Changing your vote

While an action is still open you can change your vote. Cast again with the new choice and the later vote replaces the earlier one on-chain. If you included a rationale, it is replaced along with the vote. A discussion copy of your earlier rationale is replaced or removed only when you vote again on DRepTalk with a new rationale. [Writing a vote rationale](/help/writing-a-vote-rationale/) has the details. Once the action closes, votes are final.

## Related

- [Writing a vote rationale](/help/writing-a-vote-rationale/)
- [Understanding a governance action page](/help/understanding-a-governance-action/)
- [Governance action types](/help/governance-action-types/)
- [Managing your DRep](/help/managing-your-drep/)
- [Data freshness](/help/data-freshness/)
