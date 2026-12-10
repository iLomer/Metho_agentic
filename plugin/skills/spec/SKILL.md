---
name: spec
description: Turn the conversation so far into a spec in ai/specs/. No interview, only synthesis. Step 2 of the meto loop. Use right after a grill ends, or when a plan in the conversation is settled and should be written down before it is sliced.
---

<!-- Vendored from mattpocock/skills (MIT) skills/engineering/to-spec at 1fffdf0c54d934d4cde43044cdf7477ec5284dfd, taken 2026-12-10. Adapted: seam check with the user removed (seams are proposed in the spec), Further Notes section dropped, user-stories wording changed; writes a file under `ai/specs/` instead of publishing to an issue tracker; sections are Problem, Solution, User stories, Decisions taken (D-numbers), Test seams, Out of scope; a small request gets a few lines; writes no slices -->

This skill takes the current conversation context and codebase understanding and produces a spec. Do NOT interview the user; just synthesize what you already know.

## Process

1. Explore the repo to understand the current state of the codebase, if you haven't already. Use the vocabulary of `ai/context/glossary.md` throughout the spec, and respect the entries in `ai/context/decisions.md` in the area you're touching.

2. Sketch out the seams at which you're going to test the feature. Existing seams should be preferred to new ones. Use the highest seam possible. If new seams are needed, propose them at the highest point you can. The fewer seams across the codebase, the better - the ideal number is one.

   Seams the conversation has not settled go in the spec as your proposal; the user reviews the spec, and `/meto:slices` carries them into each slice's `**Seams:**` line.

3. Write the spec to `ai/specs/<YYYY-MM-DD>-<slug>.md` (today's date; a short kebab-case slug of the request) using the template below. Create `ai/specs/` if it is missing. If that file already exists, pick a different slug; never overwrite a spec.

   Size the spec to the request. A small request gets a few lines: a sentence or two for Problem and Solution, a handful of stories, and only the sections that have content. A large one earns the long form.

4. Write no slices. Tell the user where the spec is, then go on to `meto:slices` with that path yourself (call the Skill tool). It shows the breakdown for approval before it writes anything.

<spec-template>

# <Title>

## Problem

The problem that the user is facing, from the user's perspective.

## Solution

The solution to the problem, from the user's perspective.

## User stories

A numbered list of user stories, as many as the request needs to cover its behaviour. Each user story is in the format:

1. As an <actor>, I want a <feature>, so that <benefit>

<user-story-example>
1. As a mobile bank customer, I want to see balance on my accounts, so that I can make better informed decisions about my spending
</user-story-example>

## Decisions taken

A list of the decisions made, each with its D-number from `ai/context/decisions.md` when it was recorded there during the grill. This can include:

- The modules that will be built/modified
- The interfaces of those modules that will be modified
- Technical clarifications from the developer
- Architectural decisions
- Schema changes
- API contracts
- Specific interactions

Do NOT include specific file paths or code snippets. They may end up being outdated very quickly.

Exception: if a prototype produced a snippet that encodes a decision more precisely than prose can (state machine, reducer, schema, type shape), inline it within the relevant decision and note briefly that it came from a prototype. Trim to the decision-rich parts, not a working demo, just the important bits.

## Test seams

The seams at which the feature is tested, and:

- A description of what makes a good test (only test external behavior, not implementation details)
- Which modules will be tested
- Prior art for the tests (i.e. similar types of tests in the codebase)

## Out of scope

A description of the things that are out of scope for this spec.

</spec-template>
