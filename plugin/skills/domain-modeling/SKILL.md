---
name: domain-modeling
description: Build and sharpen a project's domain model. Use when discussing codebase terminology, editing the glossary, or recording or amending a decision.
---

<!-- Vendored from mattpocock/skills (MIT) skills/engineering/domain-modeling at 1fffdf0c54d934d4cde43044cdf7477ec5284dfd, taken 2026-12-10. Adapted: glossary at `ai/context/glossary.md` (created with the first term), decisions as `D<NNN>` entries in `ai/context/decisions.md` (an amendment is a new entry, the old one is never edited), no `docs/adr/`, no `GLOSSARY-MAP.md` structure section, `ADR-FORMAT.md` dropped -->

# Domain Modeling

Actively build and sharpen the project's domain model as you design: challenge terms, invent edge-case scenarios, and write the glossary and decisions down the moment they crystallise. (Reading the glossary for vocabulary is not this skill: this skill is for when you change the model.)

## Files

- **Glossary:** `ai/context/glossary.md`. Create it lazily, when the first term is resolved. Format: [GLOSSARY-FORMAT.md](./GLOSSARY-FORMAT.md).
- **Decisions:** `ai/context/decisions.md`, one entry per decision, numbered `D001`, `D002`, … in the format given at the top of that file. A decision that changes an earlier one is a new entry whose title says which entry it amends; the earlier entry stays as it was.

## During the session

### Challenge against the glossary
When the user uses a term that conflicts with the glossary, call it out immediately: "The glossary defines 'cancellation' as X, but you seem to mean Y. Which is it?"

### Sharpen fuzzy language
When the user uses vague or overloaded terms, propose a precise canonical term: "You're saying 'account': do you mean the Customer or the User?"

### Discuss concrete scenarios
Stress-test domain relationships with specific scenarios that probe edge cases and force precision about the boundaries between concepts.

### Cross-reference with code
When the user states how something works, check whether the code agrees, and surface any contradiction.

### Update the glossary inline
When a term is resolved, write it to `ai/context/glossary.md` right there; don't batch. The glossary holds no implementation details: it is a glossary and nothing else.

### Record decisions as they settle
When the user settles a decision, append its entry to `ai/context/decisions.md` right there, with the next free number. Record the alternatives and the reason as the user gave them.
