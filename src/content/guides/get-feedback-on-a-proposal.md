---
title: "Get feedback on a Cardano governance proposal before you submit it"
description: "Share a draft governance action with DReps on DRepTalk, collect feedback before you pay the deposit, and connect the draft to the on-chain vote once you submit."
cardLabel: "Feedback on a proposal"
category: "Understanding governance"
order: 6
updated: 2026-12-15
faqs:
  - q: "Can I get feedback on a Cardano governance action before I submit it?"
    a: "Yes. Open a thread in Proposal Drafts, and anyone with a governance role can reply before anything is on-chain."
  - q: "Who can open a proposal draft?"
    a: "Any signed-in DRep, SPO, Constitutional Committee member, proposer or co-proposer, and anyone holding a valid draft invite. Everyone can read drafts."
  - q: "I have no governance role. Can I still open a draft?"
    a: "Yes, if a DRep, SPO, Constitutional Committee member or proposer sends you a single-use invite link. After you redeem it with your own wallet you have 30 days to open one draft. An invite only means the inviter let this person open a draft. It says nothing about whether they support the proposal."
  - q: "How do I see whether my proposal has a chance?"
    a: "Every draft has a temperature check. DReps, SPOs and committee members answer Support, Neutral or Oppose, and the DRep answers are weighted by voting power and set against the active DRep stake."
  - q: "How do I connect my draft to the governance action?"
    a: "Put the draft thread's link into `body.references` of your action's metadata. DRepTalk connects both threads once the action is on-chain."
  - q: "What happens to the draft once it is connected?"
    a: "It closes for replies and points to the governance thread, where the discussion and the vote continue."
  - q: "What if someone else links my draft?"
    a: "As the draft's author you can unlink their action, and that link stays removed."
---

A governance action is hard to change once it is on-chain. The metadata is
fixed, the [deposit](/protocol-parameters/gov-action-deposit/) (100,000 ada on mainnet) is locked until the action is
enacted, expires or is dropped, and DReps can only vote Yes, No or Abstain. The best time to hear
what they think is before you submit.

[Proposal Drafts](/c/proposal-drafts/) is the place for that. You describe the
action you plan to submit, DReps and other governance participants reply, and
you refine the proposal before it goes on-chain.

## Open a draft

1. Sign in with your governance role. Drafts can be opened by DReps, SPOs,
   Constitutional Committee members, proposers who have submitted an action
   before, and [co-proposers](/help/proposers/) a proposer has invited for one
   of their actions. A co-proposer with mandates from several proposers picks
   whom a draft speaks for. See
   [Signing in](/help/signing-in/).
2. Go to [Proposal Drafts](/c/proposal-drafts/) and start a new thread.
3. The editor starts with a short outline: summary, action type, requested
   amount for treasury withdrawals, motivation and planned submission. Fill
   in what applies and delete the rest.

Drafts are public. Anyone can read them, and anyone with a governance role can
reply. Not sure which action type fits? See
[Governance action types](/help/governance-action-types/).

## No governance role yet?

You can still open a draft if someone with a governance role invites you. A
DRep, SPO, Constitutional Committee member or proposer creates an invite link
on their [home page](/home/). The link works once and is valid for 7 days. Share
it over a private channel, because whoever opens it first can use it.

1. Open the link and sign in with your own wallet. That redeems the invite.
2. You then have 30 days to open one draft in
   [Proposal Drafts](/c/proposal-drafts/).
3. The draft shows **Invited by** with the inviter's role and name, so readers
   know who let you in.

An invite only means the inviter let this person open a draft. It says nothing
about whether they support the proposal. The inviter can withdraw the invite at any time. After that you cannot write
in the draft anymore, but it stays readable and shows that the invite was
withdrawn. Once your action is on-chain, linking works like it does for any
other draft.

## What makes a draft useful

- **Say what you will actually submit.** The action type, the amount and the
  recipient for a treasury withdrawal, the parameter and its new value for a
  parameter change.
- **Explain why now.** DReps weigh a proposal against the budget, the
  Constitution and other open actions.
- **Name a submission date.** Replies come faster when people know how long
  the draft is open for.
- **Update the opening post** as the proposal changes, so a late reader sees
  the current version first.

## Temperature check

Every draft has a temperature check in its sidebar. It asks one question:
would you support this on chain? DReps, SPOs and Constitutional Committee
members answer Support, Neutral or Oppose, and can change or withdraw their
answer while the draft is open. You do not answer on your own draft.

- **DRep answers are weighted by voting power**, the current power of each DRep,
  so the bar shows how the answering stake splits. A line below says how much
  of the active DRep voting power has answered, which is the same base the
  on-chain thresholds use.
- **SPO and committee answers are counted**, not weighted. DRepTalk keeps no
  pool stake.
- **Who answered** lists every DRep with their answer and power.

Answers here do not count on chain. Voting power moves between now and the
vote, and on chain only the thresholds decide. Only active DReps carry weight, a DRep
that has gone inactive still shows up with no weight. Once the draft is
connected to its governance action, answers close. The card stays, and its
weights keep following today's voting power. If the link is removed again,
the draft and its temperature check reopen.

## Connect the draft to your governance action

If you [submit the action on DRepTalk](/help/submit-a-governance-action/), pick
your draft under **Link a Proposal Draft** in the form. DRepTalk adds it as a
reference for you. With another tool, add the link to your draft thread to the
references of the action's metadata document. They sit inside `body`, as
CIP-108 describes, next to the title, abstract and rationale:

```json
{
  "body": {
    "title": "...",
    "abstract": "...",
    "references": [
      {
        "@type": "Other",
        "label": "Discussion draft on DRepTalk",
        "uri": "https://dreptalk.com/t/your-draft-thread/"
      }
    ]
  }
}
```

Put the draft link early in the list. DRepTalk reads up to 20 references per
action, so a link further down is not seen.

As its author you see your draft's exact link with a copy button until the
draft is connected. Use that link as it is: a draft on the preprod test network has a
`preprod.dreptalk.com` address and connects only to preprod actions.

Once the action is on-chain, DRepTalk opens its
[governance thread](/help/understanding-a-governance-action/), usually within
a few minutes, and connects it to your draft. That needs a metadata document
DRepTalk can read and verify. If it cannot be read yet, the thread waits for it.
Once connected:

- the draft shows **Now on-chain** with a link to the governance thread,
- the governance thread shows **Discussed as a draft** in its sidebar,
- the draft closes for new replies and edits, so it stays a record of what was
  discussed before submission.

If you submit the same proposal again later, for example after it expired,
reference the same draft. Both actions appear on it.

## If someone else links your draft

The references are free text, so anyone can put your draft's link into their
own action. As the draft's author you see **Not your action? Unlink** next to
each connected action. For a draft you opened as a co-proposer, that needs the
same mandate to be still active. Unlinking detaches that action permanently,
and the draft reopens once no connected action remains.

## Related

- [Proposers of Cardano governance actions](/help/proposers/)
- [Governance action types](/help/governance-action-types/)
- [Understanding a governance action](/help/understanding-a-governance-action/)
