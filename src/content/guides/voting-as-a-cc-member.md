---
title: "How to vote as a Constitutional Committee member"
description: "How a Constitutional Committee member casts a vote with a CIP-136 rationale on DRepTalk: the hot key signs offline with cardano-signer or cardano-cli, the wallet only pays the fee."
cardLabel: "Voting as a committee member"
category: "Understanding governance"
order: 9
updated: 2026-12-30
faqs:
  - q: "Does DRepTalk ever see my hot key?"
    a: "No. You sign the transaction's body hash on your own machine and paste only the signature and the public key."
  - q: "Which seats can vote on DRepTalk?"
    a: "Seats whose hot credential is a single key. Seats with a script hot credential are listed with a note and vote with their own tooling for now."
  - q: "Can I change my vote?"
    a: "Yes. A new vote from the same seat on the same action replaces the previous one, as long as the action is open."
---

Members of the [Constitutional Committee](/glossary/constitutional-committee/) vote on whether a governance action is in line with the [Cardano Constitution](/constitution/). The committee votes on every action type except a [motion of no confidence](/glossary/motion-of-no-confidence/) and an [update to the committee](/glossary/update-constitutional-committee/).

A committee vote is signed with the seat's **hot key**. Browser wallets do not hold that key, so on DRepTalk the vote is split in two: the page builds the transaction and your wallet pays the network fee, and you sign the vote itself on your own machine.

## Which seats can vote here

The [voting page](/cc/vote/) lists the seats of the current committee that have an authorized hot credential. A seat whose hot credential is a single key can vote from DRepTalk. A seat whose hot credential is a script (several keys, or a smart contract such as a credential manager) is listed with a note. DRepTalk does not build those votes yet, use the seat's own tooling.

## Step by step

1. Open the [voting page](/cc/vote/), or follow "Committee member? Vote on this action" in the committee tab of an action.
2. Pick your seat, the action and your vote: Constitutional, Unconstitutional or Abstain.
3. Write your rationale. It is optional but recommended, and switched on by default. DRepTalk publishes it in the committee format (CIP-136): a summary of at most 300 characters, the rationale statement, and optionally a precedent discussion, a counterargument discussion, a conclusion and the relevant articles. Link articles and guardrails straight from the [constitution](/constitution/). The text is fixed by its hash on chain and can not be edited afterwards.
4. Connect a wallet and build the vote. The wallet only pays the network fee, about 0.2 ada.
5. Sign the body hash the page shows with your hot key, either with cardano-signer:

   ```
   cardano-signer sign --data-hex <body hash> --secret-key cc-hot.skey --json
   ```

   or with cardano-cli, using the unsigned transaction the page lets you download:

   ```
   cardano-cli latest transaction witness --tx-body-file cc-vote.unsigned.json --signing-key-file cc-hot.skey --out-file cc-vote.witness
   ```

6. Paste the output (the JSON from cardano-signer, or the content of the witness file) and select **Check signature**. DRepTalk checks that the signature belongs to your seat's hot key and to exactly this transaction.
7. Select **Pay the fee and submit**. Your wallet signs its inputs and submits the vote.

The vote appears in the committee tab of the action once the transaction is confirmed. A new vote from the same seat replaces the previous one while the action is open.

## If the signature is refused

- **Different key:** the signature was made with a key that is not the seat's current hot key. Check that you selected the right seat and used the hot key, not the cold key.
- **Does not match this transaction:** the body hash changes every time the vote is built again. Sign the hash that is on the page right now.

## Related

- [The Cardano Constitution in force](/constitution/)
- [Constitutional Committee members](/cc/)
- [How to vote on governance actions as an SPO](/help/voting-as-an-spo/)
