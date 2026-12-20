---
ledgerKey: dRepActivity
plainName: DRep activity period
description: "dRepActivity sets how long a Cardano DRep can go without voting or updating their registration before the stake delegated to them stops counting."
related:
  glossary: [drep, voting-power]
  guides: [managing-your-drep, become-a-drep, my-drep]
updated: 2026-12-20
---

## What it does

A DRep who does not vote or update their registration for this many epochs becomes inactive. Only epochs with an open governance action count toward the period, epochs with nothing to vote on are skipped. The stake delegated to an inactive DRep no longer counts when votes are tallied, so it cannot block or carry an action. As soon as the DRep votes or updates their registration again, they are active once more.

For example, at 20 epochs, a DRep becomes inactive after 20 epochs with open actions and no vote from them. That takes at least 100 days, and longer when some epochs had nothing to vote on. Delegators of an inactive DRep keep their delegation but have no say until their DRep is active again. It is worth checking on your DRep now and then.

## The limits in plain words

The constitution keeps it between 13 epochs (65 days) and 37 epochs (185 days), and it must not be negative. It must be longer than the [voting window of a governance action](/protocol-parameters/gov-action-lifetime/). It should correspond to a familiar period, such as 60 days.
