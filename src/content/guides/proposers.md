---
title: "Proposers of Cardano governance actions"
description: "How DRepTalk shows who proposed a governance action, and how proposer accounts can authorize co-proposers to write on their behalf."
cardLabel: "Proposers"
category: "Understanding governance"
order: 5
updated: 2026-12-15
---

Every governance action has a proposer, identified on-chain by the reward
(return) address that receives the action deposit back. How that proposer is
shown depends on where you are looking.

## In the actions overview

The overview has one small slot per row, so it shows a single best label:

- **Known organizations** (such as Intersect, Eternl, Blink Labs,
  and others that propose regularly) are shown with their name and, where
  available, logo. Entries without a logo show the name with an identicon.
  This is a list DRepTalk curates and maintains by matching the action's
  reward address, it is not an on-chain verification of identity.

- **Actions whose metadata names authors** are shown with the first declared
  author's name. These names are self-declared in the action document and
  unverified. If one of them is the name of a known organization but the
  reward address is not that organization's, the row falls back to the
  identicon and address.

- **Everyone else** is shown with a deterministic identicon
  generated from the reward address, plus the address itself. The same address
  always produces the same icon, so a recurring proposer is still recognizable
  even before it is added to the curated list.

The curated labeling is **experimental**. It is a convenience for recognizing
frequent submitters, kept deliberately small, and it may change as better
on-chain identity signals become available.

## On the action page

The action detail page does not collapse anything into one label. It shows the
two on-chain signals separately, exactly as they appear on the chain:

- The **Proposer** card shows the submitter: the holder of the reward address
  that posts and reclaims the action deposit (with the curated name when known,
  otherwise the identicon and address).

- The **Authors** card lists the names the action's own metadata document
  declares as authors. They are rendered verbatim, without logos or links,
  and without verification.

Submitter and authors can differ. Some organizations, such as Intersect, submit
and administer many actions on behalf of various authors, so a known label
reflects who submitted an action, not necessarily who wrote it.

The curated list is maintained in the open. You can see exactly which
organizations and addresses are recognized, and suggest additions, in
[config/proposers.ts](https://github.com/katomm/dreptalk.com/blob/main/config/proposers.ts)
on GitHub.

## Co-proposers

A proposer account can authorize up to four **co-proposers** for each
governance action: colleagues or vendors who sign in with their own wallet and
write in that action's thread. Their posts show their own name together with a
badge naming the team, so readers always see both the person and the mandate.
The badge reads "Proposer team", or carries a team name you pick from the
authors listed in the action's metadata.

A mandate belongs to one action. A co-proposer for one action cannot write in
the thread of another, even one submitted by the same proposer. The one other
place a mandate works is [Proposal Drafts](/c/proposal-drafts/), where a draft
has no action yet. There the co-proposer can open threads and reply with a
badge reading "for" followed by your organisation or address. Everywhere else, including survey threads, a co-proposer without a role of
their own cannot post.

**Inviting.** Sign in as a proposer and open [your home page](/home/). It lists
the governance actions whose deposit goes back to your wallet. For an open action with a thread, choose
to invite a co-proposer, optionally pick a team name, and you get a one-time
link that is valid for 7 days and can be redeemed exactly once. The link is the
credential: anyone who opens it can claim the invite, so share it only over a
private channel with the person it is meant for. Only the proposer who submitted
the action can invite, co-proposers cannot invite further people.

**Accepting.** The invited person opens the link, sees which action it is for,
picks a display name, connects their own Cardano wallet, and signs a
confirmation. No on-chain role or transaction is required on their side.
Afterwards they sign in through the normal proposer sign-in with their own
wallet. One wallet can hold mandates for several actions, and the home page
lists them with the proposer who invited them.

**Revoking.** On your home page you see the pending invites and active
co-proposers of each action and can withdraw or revoke them at any time.
Revoking ends the co-proposer's access immediately. Posts written under the
mandate keep their badge, since it records who wrote on whose behalf at the
time.

## Replying to votes

The proposer and every co-proposer with an active mandate can answer a single vote directly. On the action's Votes tab, a confirmed vote that carries a rationale shows a "Reply to this vote" button. It appears in the DRep, SPO and Constitutional Committee lists. Committee ballots in the "Not counted" list are shown for the record only and have no button, and neither does a vote without a rationale.

<img class="shot" src="/help/shots/help-vote-reply-row.webp" alt="The Votes tab as seen by the proposer team: the counter 0 of 10 vote replies used with the note that the team can reply to each vote once, above an expanded No vote with its rationale and a Reply to this vote button" width="840" height="311" loading="lazy" />

The button opens the Discussion composer in vote-reply mode. Above the editor, the "Show rationale" panel holds the full rationale, so you can read it while you write. If you want to answer one specific point, select a single passage of up to 400 characters in that panel and it is inserted as an attributed blockquote. Quoting with the mouse works on desktop only. On a phone you can still write the reply, just without the quote.

The reply is a normal top-level post in the discussion. Above your text it carries a reference card with the voter, the vote badge, a short excerpt of the rationale and a "Read rationale" link. If the voter also posted the rationale in the thread, the card adds "Also posted in this thread". When the voter later changes their vote or their rationale, the card says so, so readers know your reply was written against an earlier version.

<img class="shot" src="/help/shots/help-vote-reply-card.webp" alt="A proposer reply in the discussion: a reference card naming the voter, the No badge, an excerpt and a Read rationale link, then a quoted passage from the rationale and the answer below it" width="840" height="381" loading="lazy" />

**One reply per vote.** The whole proposer team shares one reply for each vote. You can edit it later (a co-proposer only while their mandate is active), but you cannot delete it. If the conversation continues, follow up in the thread under your reply.

**Ten replies per action.** Each action allows up to 10 vote replies from the team, and the Votes tab shows "N of 10 vote replies used". At 10 the buttons go away. The limit is there so a reply stays a considered answer to a particular voter instead of a reaction to every vote. Pick the votes where an answer helps most, and when several voters raise the same point, answer it once in a post in the thread instead.

**What others see.** Everyone sees a "Proposer replied" marker on the voter's row, and the team sees "View reply" to jump to its own post. A voter who has a DRepTalk account gets a notification. It falls under the reply setting in their notification preferences.

## Discussing a proposal before you submit it

You can share a draft of your governance action in
[Proposal Drafts](/c/proposal-drafts/) and collect feedback from DReps first.
A temperature check on every draft shows how DReps, weighted by voting power,
and SPOs and committee members would vote. Once the action is on-chain, the
draft connects to its thread. See
[Get feedback on a proposal](/help/get-feedback-on-a-proposal/). As a proposer
you can also [invite someone without a governance role](/help/get-feedback-on-a-proposal/#no-governance-role-yet)
to open a draft.

## Related

- [Governance action statuses](/help/governance-statuses/)
- [Governance action types](/help/governance-action-types/)
- [Sorting governance actions](/help/sorting/)
