---
title: "Understanding the treasury recipients page"
description: "Where Cardano treasury withdrawals were paid, how DRepTalk names recipient addresses, and what the runway calculator assumes."
cardLabel: "Treasury recipients"
category: "Understanding governance"
order: 94
updated: 2026-12-30
faqs:
  - q: "Does paid mean the money was spent?"
    a: "No. Paid means the treasury sent the ada to the recipient address. Many recipients are treasury contracts that hold the funds and pay vendors later, so the money can still sit there. Where project data is public, the address page shows how much has been withdrawn since."
  - q: "Why do ratified withdrawals not count as paid?"
    a: "A withdrawal moves ada only when it is enacted. A ratified action waits for the next epoch boundary, and the page counts it once the chain has carried it out."
  - q: "Who decides the names of the addresses?"
    a: "Nobody at DRepTalk invents them. A name comes from the text of a governance action that cited the address, or from the contract's own on-chain registration. When a known proposer both submitted and received every withdrawal, the page adds that as a note."
  - q: "Why does an address I know have no name?"
    a: "Every name needs proof that ties it to this exact address. Without that proof the page shows the shortened address rather than a guess."
  - q: "Is the runway a forecast?"
    a: "No. It is a what-if for a spending level you choose, based on how the treasury inflow behaved recently. It does not predict future governance decisions."
---

The [treasury recipients page](/treasury/recipients/) follows the ada that left the Cardano treasury. Every treasury withdrawal names one or more stake addresses that receive the ada, and the page groups all withdrawals by those addresses: how much each received, when it was paid, and which governance actions paid it. Each address has its own page with a yearly breakdown, a timeline of its withdrawals and the full list of actions that named it. The full table is also available as a CSV file.

## What counts as paid

Paid counts enacted withdrawals only. A treasury withdrawal moves ada once the chain enacts it, at the epoch boundary after ratification. Actions that are still open, ratified but not yet enacted, expired or dropped never moved any ada, so they appear in an address's history with their status but add nothing to its paid total. The table marks requests that can still be paid as "still open", separate from the ones that ended without a payout.

Paid also describes the treasury side only. Several recipients are treasury contracts, smart contracts that receive a budget in one withdrawal and pay vendors and milestones from it over time. The paid figures show what the treasury sent to such a contract. For contracts with public project data, the address page also shows where the money went next: withdrawn by projects, still committed, paid directly, returned to the treasury or still held. Withdrawn means a project took the payment out of its contract. It does not say whether the work was accepted. A large share for a contract address means a large budget was entrusted to it, the spending behind it happens later and further down the line.

## How addresses get their names

A stake address carries no name on chain, so every name on the page comes with a source, shown under the heading of the address page. DRepTalk only uses sources that tie a name to one exact address.

**Named in proposal.** The proposer of a governance action wrote this exact address into the action's text and said what it is, for example the budget address of a named project. DRepTalk keeps a curated list of these, each entry with the quoted passage from the action, and the source links to that action's discussion.

**Named by its contract.** Treasury contracts built on the open TOM metadata standard publish a name for themselves on chain when they are registered. DRepTalk only accepts that name when the contract has proven it controls the address: one of its own transactions withdrew from this stake account, which only the contract itself can authorize, and its registry names the same script. The source links to the transaction that published the name. When an address already has a name from a proposal, the contract's own name appears as a second line, "On chain", under the heading of the address page.

**Same address as the proposer.** When every withdrawal naming an address was submitted by that same address, and the address belongs to a [known proposer](/help/proposers/), the address page notes the proposer's name under the shortened address. That is a weaker statement than the other two: it says who asked for the money and received it, not what the budget is for.

Anything else is shown as a shortened address. A name that someone attached to an address elsewhere, in a forum post, a website or a transaction that the contract did not sign, is not enough. That is why an address can stay unnamed here even if an explorer shows a name for it.

Names from proposal texts and known proposers only exist on mainnet. Contract names are read on both networks.

## Finding an address

The table "Recipient addresses" shows the first ten addresses, the rest open with the line below it. The search field above the table looks through names, addresses and proposers, including the addresses that are still folded away. **Sort by** offers four orders: most paid, most requested but not paid, most withdrawals, and latest payout. Search and order apply to the table only, the charts and the CSV file always cover all recipients.

## Reading the charts

The bar under "Where the paid ada went" shows each recipient's share of everything paid so far. The two largest recipients always get their own segment, and so does every recipient with at least 5 percent. All others are folded into one segment, and its label says how many addresses it holds.

The quarterly chart spreads the same payouts over calendar quarters by enactment date, with the same colors as the bar. A payout without a known enactment epoch cannot be placed in time, and a note under the chart says how many such payouts were left out.

## How long the treasury lasts

The runway calculator asks one question: if the treasury paid out a chosen amount every year from now on, when would it run dry? The presets offer the spending of the last 12 months, the pace of 2025, and, during a Net Change Limit period, the full limit used up. The slider sets any other amount.

The projection starts at the treasury balance of the last closed epoch. The treasury keeps receiving ada every epoch, mostly from the reserves through [monetary expansion](/protocol-parameters/monetary-expansion/), plus a share of transaction fees. The calculator takes that inflow at the rate of the last 12 months, measured as a share of the reserves, and lets the reserves keep shrinking at the pace of the last two years. Inflow therefore declines slowly, the way monetary expansion does, and spending stays flat at the chosen amount.

The runway is a what-if for comparing spending levels. It does not model growing fees, changes to protocol parameters, donations or funds returned to the treasury beyond last year's level, and it cannot know what future governance actions will ask for.
