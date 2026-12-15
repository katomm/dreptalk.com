---
title: "Always abstain vs always no confidence on Cardano"
description: "Always abstain and always no confidence explained: what each option means for governance votes, and how much stake sits in them."
cardLabel: "Default options"
category: "Understanding governance"
order: 91
updated: 2026-12-15
faqs:
  - q: "Is always abstain the same as not delegating at all?"
    a: "No. Always abstain is delegated stake that stays out of the yes and no count, and it satisfies the delegation requirement for withdrawing staking rewards."
  - q: "Does always no confidence mean my stake votes no on everything?"
    a: "On everything except a motion of no confidence, where it counts as yes."
  - q: "Can I switch away from a default option later?"
    a: "Yes, at any time, with one on-chain delegation."
  - q: "Can I delegate to a default option on DRepTalk?"
    a: "Yes. The always abstain and always no confidence pages each have a Delegate button. Your wallet signs one vote delegation certificate, which costs only the network fee."
---

When you delegate voting power on Cardano, you do not have to pick a person. The protocol ships two predefined options, and a large amount of stake sits in them. The [analytics page](/analytics/#hub-defaults-title) shows how much, and how it moves per epoch.

## Always abstain

Delegating to always abstain means your stake stands aside. It is removed from the calculation that decides whether a governance action passes: it neither helps an action reach its approval threshold nor blocks it. Your stake still shows up as delegated, it just carries no yes and no weight.

That makes always abstain the honest choice if you do not want to influence outcomes. It is also why DRepTalk never counts this stake in DRep statistics: it represents a decision to sit out, not a representative.

## Always no confidence

Delegating to always no confidence means your stake continuously votes against the current governance arrangement. On regular governance actions it counts as a no. On a motion of no confidence it counts as a yes, since that motion is precisely the position this option expresses.

It is a standing protest vote: choose it if you believe the current constitutional committee should not hold its role.

## Why they matter for the numbers

Both options hold real voting weight, so they change what it takes for governance actions to pass. A treasury withdrawal, for example, needs a share of the participating stake, and stake parked in always abstain shrinks that pool while stake in always no confidence pushes against every action except a motion of
no confidence, which it supports. The [analytics page](/analytics/#hub-defaults-title) keeps both visible next to the DRep statistics, as their own layer, so you can see how much of Cardano's governance weight sits in defaults rather than with representatives.

## Delegating to a default option on DRepTalk

Each option has its own page, [always abstain](/dreps/always-abstain/) and [always no confidence](/dreps/always-no-confidence/), with its current voting power and a Delegate button.

1. Open the page of the option you want and select **Delegate**.
2. Pick your wallet and connect it. DRepTalk checks that the wallet is on the right network and that its stake key is registered on chain, which most wallets do the first time you delegate your ada to a stake pool.
3. Confirm the delegation. Your wallet shows one vote delegation certificate. It costs only the network fee, there is no deposit, and your ada stays in your wallet and with your stake pool.

The change takes effect once the transaction is confirmed. If you sign in with the same wallet afterwards, [My DRep](/help/my-drep/) shows the delegation as being confirmed and then what your stake counted as on each decided action. Switching back to a DRep, or to the other option, is one more delegation of the same kind.

If you would rather have a person represent you, [find a DRep that matches your views](/match/) or read [delegating your voting power](/help/delegate-to-a-drep/).
