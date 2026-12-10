---
name: grill
description: Interview me about a plan, feature or request until nothing is open, keeping the glossary and decisions up to date as we go. Step 1 of the meto loop.
disable-model-invocation: true
---

<!-- Vendored from mattpocock/skills (MIT) skills/engineering/grill-with-docs at 1fffdf0c54d934d4cde43044cdf7477ec5284dfd, taken 2026-12-10. Adapted: names meto's files (`ai/context/glossary.md`, `ai/context/decisions.md`), spells out what the two skills do together and when it ends, and points on to `/meto:spec` -->

Call the Skill tool twice, for `meto:grilling` and `meto:domain-modeling`, and run them together on the plan, feature or request the user gave (or the one under discussion).

- `grilling` sets the interview: rounds of numbered questions, each with a recommended answer, worded so "yes" accepts it. Keep that round format exactly. Facts are looked up in the code and the docs, not asked; only decisions go to the user.
- `domain-modeling` sets the files. As terms settle, write them to `ai/context/glossary.md`; as decisions settle, add them to `ai/context/decisions.md` as the next D-number (an amendment is a new entry). Write each the moment it settles, not at the end. Read both files before the first round, so questions use the project's own terms and respect decisions already taken.

This works the same on day one ("plan the product") and for an ad-hoc request.

## Ending

The grill ends when nothing is open and the user confirms. Say what was settled (terms added, decisions recorded) in a few lines, then suggest `/meto:spec` as the next step.
