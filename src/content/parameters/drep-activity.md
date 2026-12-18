---
ledgerKey: dRepActivity
plainName: DRep inactivity period
description: "dRepActivity sets after how many epochs without a vote a Cardano DRep becomes inactive and stops counting. What it means for DReps, limits and history."
related:
  glossary: [drep, voting-power]
  guides: [managing-your-drep, become-a-drep, my-drep]
updated: 2026-12-19
---

## What it does

A DRep who does not vote or update their registration for this many epochs becomes inactive. The stake delegated to an inactive DRep no longer counts when votes are tallied, so it cannot block or carry an action. As soon as the DRep votes or updates their registration again, they are active once more. Epochs in which there was nothing to vote on do not count toward the period.

At 20 epochs, a DRep becomes inactive after about 100 days without voting. Delegators of an inactive DRep keep their delegation but have no say until their DRep is active again, so it is worth checking now and then.

## History

On mainnet it was set to 20 epochs at the Chang hard fork by Conway genesis and has not changed since.

## Limits

The constitution keeps it between 13 epochs (65 days) and 37 epochs (185 days), and it must not be negative. It must be longer than the [voting window of a governance action](/protocol-parameters/gov-action-lifetime/), and it should be set in human terms, such as 60 days.
