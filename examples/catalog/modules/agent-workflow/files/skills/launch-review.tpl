---
name: launch-review
description: Checks an app against its launch checklist (compliance, trust, security, accessibility) in docs/launch-review.md and fills it with evidence. Use it before a release or a production deploy, or when asked whether the app is ready to launch, compliant or secure enough to publish.
---

# Launch review

`docs/launch-review.md` lists what has to be true before real people use the app. This skill turns each row into a checked
fact or an open item. It is slow on purpose: run it for a release, not for every change.

## Steps

1. Read `docs/launch-review.md` and `AGENTS.md`. Note which sections the project has: the rows already follow its stack.
2. Take the rows one at a time. For each, **look**: search the code, run the command, open the page or the config. Then set:
   - `done`, with the evidence: a file and line, a command and what it printed, or a URL.
   - `n.a.`, with the reason (for example "no user accounts").
   - nothing, if you could not check it: the row stays `pending` and the evidence says what is missing.
3. Never mark `done` from what the code is supposed to do, from the README, or from a past session. If a check needs a
   browser, a deployed URL, a second account or a tool you do not have, say so and leave the row `pending`.
4. Rows the project uses but the list lacks: add them in the right section and say so in the report.
5. Report to the owner: counts by status, then every `pending` row with what is needed to close it, most serious first.

## What to look for

- **Secrets.** Scan the whole git history with the project's secret scanner (`gitleaks git`), not only the working tree.
  Check what reaches the client bundle: only public keys.
- **Access.** Test with two real accounts and with no credentials, not by reading the code. A route that checks "logged in" but not
  "owns this record" fails.
- **Third parties.** List every script, SDK, embed, font host and analytics tag from the built output, not from memory, and compare
  with the privacy policy.
- **Claims and reviews.** Read the visible text. Anything that sounds like a measurable claim needs a source; placeholder
  testimonials, logos and counts are removed.
- **Accessibility.** Contrast with a tool, keyboard with the keyboard, alt text by reading the markup.

## Limits

- Which laws apply depends on where the users live. Ask the owner; do not assume one jurisdiction.
- Do not write legal text unless asked. If asked, label it a draft, fill only facts you were given, and mark every gap
  `[TO CONFIRM]` instead of inventing a name, an address or a date.
- Do not fix a failing row by disabling a check or editing the row. Propose the fix as its own change.
- This list is a floor, not a certification. Say that in the report.

## Precedence

`AGENTS.md` wins over this skill, in particular for checkpoints and for the reply format.
