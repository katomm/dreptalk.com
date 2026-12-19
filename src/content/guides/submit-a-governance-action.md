---
title: "Submit a Cardano governance action on DRepTalk"
description: "How to put a Cardano governance action on-chain with DRepTalk: pick the action type, write the metadata, review it, and sign with your wallet. Covers the deposit, the refund and treasury withdrawals."
cardLabel: "Submit a governance action"
category: "Understanding governance"
order: 7
updated: 2026-11-30
faqs:
  - q: "Who can submit a governance action on DRepTalk?"
    a: "Anyone who is signed in. You do not need to be a DRep, an SPO or a committee member. Any ada holder can propose a governance action on Cardano."
  - q: "How much is the deposit for a Cardano governance action?"
    a: "100,000 ada on mainnet and 1,000 tADA on preprod. DRepTalk reads the current amount from the chain and shows it before you sign."
  - q: "Do I get the deposit back?"
    a: "Yes. The deposit goes back to the action's deposit return address once the action is enacted, expires or is dropped. When you submit through DRepTalk, that is the reward address of the wallet that signs."
  - q: "Do I need a wallet to write a governance action?"
    a: "No. You can fill in the form, save it as a draft and review it without a wallet. You only connect a wallet in the last step, to pay the deposit and sign."
  - q: "Which governance actions can I submit?"
    a: "Info actions, motions of no confidence, hard fork initiations, new constitutions, committee updates, treasury withdrawals and staking parameter changes. Parameter changes beyond the five staking parameters and the UTxO cost per byte are not offered yet."
  - q: "Why does a treasury withdrawal need my stake address to be registered?"
    a: "The ledger only pays treasury withdrawals to registered stake addresses. DRepTalk checks every recipient before you sign, so the transaction does not fail on-chain."
  - q: "Can I change a governance action after I submit it?"
    a: "No. Once it is on-chain, the action and its metadata are fixed. Collect feedback in Proposal Drafts first."
---

A governance action is the way to put a proposal in front of Cardano's DReps,
SPOs and the Constitutional Committee. DRepTalk can build and submit one for you.
You write the action in a form, see it the way the action page will show it,
and sign it with your wallet.

Submitting is open on [dreptalk.com](https://dreptalk.com/ga/new) and, for
testing with test ada, on [preprod.dreptalk.com](https://preprod.dreptalk.com/ga/new).

## Before you start

- **Sign in.** Any signed-in account can submit, whatever its role. See
  [Signing in](/help/signing-in/).
- **Get feedback first.** An action cannot be changed once it is on-chain.
  [Get feedback on a proposal](/help/get-feedback-on-a-proposal/) explains how
  to discuss a draft in Proposal Drafts before you pay the
  [deposit](/protocol-parameters/gov-action-deposit/).
- **Have the deposit ready.** The wallet that signs pays the deposit: 100,000
  ada on mainnet, 1,000 tADA on preprod, plus a small transaction fee. Its stake
  address has to be registered, because that is where the deposit goes back to.

## Submit an action step by step

Open **Submit action** from the account menu, or the **Submit a governance
action** card on your home page.

1. **Pick the action type.** Each card says what the action does and who votes
   on it. [Governance action types](/help/governance-action-types/) explains
   them in detail.
2. **Fill in the type's details.** A motion of no confidence, a hard fork, a
   new constitution, a committee update and a parameter change each build on
   the previous action in their chain, and DRepTalk fills in that previous
   action for you. A motion of no confidence and a committee update share one
   chain, because either one replaces the sitting committee. A hard fork
   asks for the protocol version, a new constitution for the constitution
   document, a committee update for the members and the quorum, a treasury
   withdrawal for its recipients, and a parameter change for the new values.
3. **Write the metadata.** Every action carries a title (up to 80 characters),
   an abstract, a motivation and a rationale, plus up to ten references. Link
   your Proposal Drafts thread with **Link a Proposal Draft**, so DRepTalk
   connects the draft to the action once it is on-chain. If the action comes
   with a [CIP-179 survey](/help/cip-179-surveys/), paste its reference or a
   link to it into **Linked CIP-179 survey (optional)**.
4. **Sign as author.** This is on by default. When you submit, your wallet
   signs the metadata, which makes your authorship verifiable. Enter the name you want to appear
   as the author, or turn it off to publish without an author.
5. **Connect your wallet.** Under **Sign and submit**, pick your wallet and
   connect it. DRepTalk shows the deposit next to your wallet's balance.
6. **Review and submit.** **Review and submit** opens the action exactly as
   its page on DRepTalk will render it. Check the text, the links and the
   on-chain changes. On mainnet you also tick a box confirming that the
   deposit stays locked until the action is finalized. Then **Sign and
   submit** publishes the metadata on IPFS, checks that the published file
   matches its hash, builds the transaction and asks your wallet to sign it.

Your form is saved in your browser as you type, so you can leave and come back.
The saved draft never contains wallet data.

## Treasury withdrawals

A treasury withdrawal pays ada from the Cardano treasury to one or more stake
addresses.

- Add up to 20 recipients, each with a stake address and an amount in ada. The
  form shows the exact total.
- Every recipient must be a registered stake address. DRepTalk checks them while
  you type and again right before you sign.
- **Add my wallet's stake address** puts your own stake address into the list.
  If no wallet is connected yet, **Connect wallet and add my stake address**
  connects it for you.
- The constitution's guardrails script checks every treasury withdrawal. DRepTalk
  runs that check before your wallet signs. If the script rejects the
  withdrawal, no transaction is signed and no deposit is paid. Your author
  signature and the published metadata may already exist by then. The page says the script rejected it and,
  when the script reports an error, shows it under **Details**.
- The transaction needs about 5 ada in plain ada UTxOs as collateral. It is only
  spent if the script check fails on-chain, which the check before signing is
  there to prevent.

## Protocol parameter changes

A parameter change sets new values for the staking parameters that shape pool
rewards, and for the [UTxO cost per byte](/protocol-parameters/utxo-cost-per-byte/).

- Pick any of six parameters, and several can go into one action: the
  [target number of pools](/protocol-parameters/stake-pool-target-num/) (k), the
  [pledge influence](/protocol-parameters/pool-pledge-influence/) (a0), the
  [minimum pool cost](/protocol-parameters/min-pool-cost/), the
  [monetary expansion](/protocol-parameters/monetary-expansion/) (rho), the
  [treasury cut](/protocol-parameters/treasury-cut/) (tau) and the UTxO cost per byte.
- The form shows each parameter's current value and the range the constitution
  allows. It blocks values outside that range and values equal to the current one.
- Impact panels show what the new values would do: the saturation point and the
  pools above it, the maximum pool rewards by stake and pledge, the pools below a
  new minimum cost, and how the reserve draw splits between the treasury and
  stakers. They are a model at full block production and before fees, so read
  them as an estimate.
- The UTxO cost per byte sets the minimum ada every new output must hold. It
  can range from 3,000 to 6,500 lovelace per byte, and the form shows the
  current value. At 4,310 lovelace per byte, a wallet asks for about 1 ada
  when you send plain ada. Its impact panel shows
  the minimum ada of four example outputs, now and with your value, and the
  minimum ada of a 10 KB reference script. Existing UTxOs keep their ada.
- DReps and the Constitutional Committee decide these changes. Stake pools also
  vote when the UTxO cost per byte changes, because it is a security-relevant
  parameter.
- For the minimum pool cost and the UTxO cost per byte, the constitution asks
  that at least 90 days normally pass between publishing an off-chain proposal
  and submitting the action (PARAM-06a and PARAM-04a). The form points this out
  and shows how long your linked Proposal Draft has been public. It is a
  recommendation, so you can still submit earlier.
- The constitution's guardrails script checks every parameter change. DRepTalk
  runs that check before your wallet signs. If the script rejects the change,
  no transaction is signed and no deposit is paid. Your author signature and
  the published metadata may already exist by then. The page says the script rejected it and, when the
  script reports an error, shows it under **Details**.
- **Add to abstract** is an optional button that adds a "Changes" paragraph
  with the old and new values to your abstract. After you change a value, the
  button reads **Update in abstract** and replaces that paragraph with the new
  values.

## After you submit

DRepTalk shows the transaction hash. Once the transaction is in a block, the
action gets its own page on DRepTalk with a discussion thread, the votes as they
come in, and its status. [Understanding a governance action](/help/understanding-a-governance-action/)
explains that page.

An action stays open for voting for a limited number of epochs. It is enacted
if the required bodies ratify it in time, and it expires otherwise. Either way
the deposit returns to the reward address that submitted it.

## When something goes wrong

- **"The guardrails script could not be checked."** DRepTalk could not confirm
  which guardrails script the constitution currently uses. Nothing was published
  or signed. Try again later.
- **"This stake address is not registered."** The recipient cannot receive a
  treasury withdrawal. Ask them to register their stake address first, or remove
  the row.
- **"Your wallet needs about 5 ada in plain-ada UTxOs that can serve as
  collateral."** Send about 5 ada to your wallet as a separate payment and try
  again.
- **Not enough funds.** The wallet holds less than the deposit plus the fee. The
  page tells you how much is missing.
- **"Publishing is paused for today."** DRepTalk limits how many documents it
  publishes to IPFS per day, for everyone together and per network connection.
  No transaction was signed and no deposit was spent. Try again after 00:00 UTC.
