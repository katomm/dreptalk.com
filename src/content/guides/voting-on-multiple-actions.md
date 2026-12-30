---
title: "How to vote on multiple governance actions at once"
description: "How a DRep selects several open governance actions on the voting dashboard and submits all votes as one transaction, with shared or per-action rationales, and the limits that apply."
cardLabel: "Voting on multiple actions"
category: "For DReps"
order: 5
updated: 2026-12-30
---

When several governance actions are open at the same time, you do not have to vote on them one by one. The voting dashboard lets you pick a choice for each action and submit everything as a single transaction: one wallet prompt, one signature, one network fee. This guide covers how the batch flow works, how rationales behave in a batch, and the limits that apply.

## How it works

1. Open your voting dashboard and connect as usual (see [How to vote](/help/voting/)).
2. Each open action has Yes, No, and Abstain buttons directly in its row. Pick a choice for every action you want to vote on. Clicking the same choice again deselects it.
3. A bar appears at the bottom counting your selections. Open **Review & submit** to check the batch: remove entries, add rationales, then submit. To change a choice, use the buttons in the action's row.
4. Your wallet shows one transaction containing all selected votes. Approve it once and every vote is cast together.

<img class="shot" src="/help/shots/multivote-review.webp" alt="The batch review on the voting dashboard: three selected Yes votes, a warning that two of them change earlier on-chain votes, per-action rationale links, a shared rationale option, and the signing wallet" width="760" height="604" loading="lazy" />

Selecting a choice in a row does not submit anything by itself. When you submit, the rationale documents are uploaded first, then your wallet asks for approval, and no vote is cast until you approve the transaction.

## Rationales in a batch

You have three options, and you can mix them freely:

- **No rationale.** Leave everything empty.
- **One shared rationale.** Write a single text that is attached to every vote in the batch.
- **Per-action rationales.** Give any action its own custom text, which replaces the shared rationale for that action only.

Rationales are written in the same editor as single votes, with Markdown support and a preview. Each rationale is hosted as a CIP-100 document, and its address and hash are recorded on-chain with the vote. Identical texts share one published document. Once a rationale is written, a checkbox **Also post the rationales under Discussion** adds a copy to each action's discussion thread, off by default.

## Limits

- **Up to 50 votes per batch.** All submitted as one transaction. In practice the real ceiling is simply how many governance actions are open at the same time.
- **Up to 10 different rationale texts per batch.** What counts is the number of distinct texts, not the number of votes. No rationale and one shared rationale always work, at any batch size: a shared text counts once even when it is attached to 50 votes. Identical custom texts are also counted once. If a batch exceeds the limit, the submit button is disabled and a notice explains it before anything is signed. Reuse the shared rationale for some votes, or split the batch into two submissions.
- **Up to 60,000 characters per rationale**, same as for single votes.

## Good to know

- **A batch is all-or-nothing.** If one of the selected actions stops accepting votes before the transaction is confirmed, the whole transaction fails and no vote in it is cast. The dashboard re-checks every selected action right before signing and removes closed ones with a notice, so this should practically never happen.
- **Re-voting is allowed.** On-chain, your newest vote on an action counts. The batch bar warns you when a selection would change the position of one of your earlier votes, and the review list shows exactly which vote changes.
- **Drafts survive, locally.** Your selections and rationale texts are kept in your browser's local storage until the transaction is submitted, so an accidental reload or a crash does not lose your writing. While you edit, a draft stays on your device, so it does not follow you to another browser or device. On submit, the rationale documents are uploaded before the wallet prompt so the votes can link them. If you then reject the transaction, documents that no vote links are deleted after 30 days.
- **Single voting still works.** Voting inline on an action's page is unchanged, and DReps with a script credential (multisig) continue to vote there.
