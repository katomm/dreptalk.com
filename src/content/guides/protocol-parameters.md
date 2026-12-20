---
title: "Protocol parameters in posts"
description: "How DRepTalk links protocol parameter names like minPoolCost in posts and rationales to their pages in the parameter archive."
cardLabel: "Protocol parameters in posts"
category: "About DRepTalk"
order: 6
updated: 2026-12-20
faqs:
  - q: "How do I link a protocol parameter in a post?"
    a: "Write its name, for example `minPoolCost`. DRepTalk links it to the parameter's page when the post is shown."
  - q: "Do I need backticks around a parameter name?"
    a: "No. A bare name and the same name in backticks link the same way."
  - q: "Why is only the first mention of a parameter linked?"
    a: "Every mention links to the same page, so DRepTalk keeps the first link per page and shows later mentions as plain code."
  - q: "Which spellings are recognized?"
    a: "The exact names from the ledger, case-sensitive, plus a few older names such as `minFeeA` or `coinsPerUTxOByte`."
  - q: "Where does the link lead?"
    a: "To the parameter's page in the protocol parameter archive, with its current value, what it means, its constitutional limits and every change."
---

Discussions about parameter changes are full of names like `minPoolCost`,
`txFeePerByte` or `govActionDeposit`. Not every reader knows what each one
does. DRepTalk recognizes these names in posts, comments and vote rationales
and links each one to its page in the [protocol parameter
archive](/protocol-parameters/), so a reader is one click away from the
explanation.

## Writing parameter names

Write the parameter name as it appears in the ledger. There is nothing else to
do: the link is added when the post is shown, so it works for posts written
before the archive existed too.

<div data-demo="param-chip"></div>

A bare name and the same name in backticks are treated alike, so readers see
the same linked name either way. Hovering it shows the plain name of the parameter, such as
"Minimum fixed cost of a stake pool".

## What is recognized

- **Ledger names**, written exactly, including upper and lower case.
  `minPoolCost` links, `MinPoolCost` and `minpoolcost` do not.
- **Older names** still found in older documents and tools, such as
  `minFeeA`, `keyDeposit` or `coinsPerUTxOByte`. They link to the page of the
  parameter they were renamed to, and the post keeps the name you wrote.
- **Whole names only.** A longer name that starts with a parameter name, such
  as `costModelsV2`, is left alone.

Names inside a link, a heading or a code block stay as they are, and so does
inline code that holds more than the name, such as `minPoolCost = 170`. A
plain description like "minimum pool cost" is not a parameter name and stays
ordinary text.

## One link per parameter

A long discussion can mention the same parameter dozens of times. DRepTalk
links only its first mention on a page, the way glossary terms work. Later
mentions keep the code style without a link, so the text stays easy to read.

## Where the link leads

Each parameter has its own page in the archive. It shows the current value,
what the parameter means in plain words, the limits the constitution sets for
it and every change since the start of the chain, with how each change was
approved and a link to the governance action where there was one. The [archive overview](/protocol-parameters/) lists all
parameters by group, plus the ones a hard fork retired.

## Related

- [Linking to DReps, governance actions, and votes](/help/linking/)
- [Governance action types](/help/governance-action-types/)
- [Writing a vote rationale](/help/writing-a-vote-rationale/)
