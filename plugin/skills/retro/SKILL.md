---
name: retro
description: Look back at a session, a spec's slices or an epic and propose improvements to the files that steer the agents. Step 6 of the meto loop.
disable-model-invocation: true
---

<!-- Vendored from mattpocock/skills (MIT) skills/engineering/retro at 1fffdf0c54d934d4cde43044cdf7477ec5284dfd, taken 2026-12-10. Adapted: reviewer agent becomes the tester agent, `AGENTS.md` becomes `CLAUDE.md`, `CODING_STANDARDS.md` becomes `ai/workflows/code-standards.md`; the Skill call for `writing-for-agents` becomes reading a file; a Glossary category is added; scope is a session, a spec's slices or an epic; inputs are each slice's `## History` and its per-round gate and score files (older slices: `FAILED VALIDATION` notes and `<ID>-score.md`) and the session's mistakes; proposals target meto's supporting files (glossary, code standards, tester calibration, CLAUDE.md, agent memory, rules) in order of severity; writes only what the user approves; `writing-for-agents` is vendored as WRITING-FOR-AGENTS.md next to this file; the skill ends by overwriting `ai/handoff/current.md` -->

The user has asked for a **retrospective**. You are suggesting improvements to the coding agent's **environment** to improve future runs.

## Steps

1. Read [WRITING-FOR-AGENTS.md](WRITING-FOR-AGENTS.md), the style guide for steering files. Every proposal below that edits a steering file follows it.

2. Read the primary sources for the scope the user names:

   - **A session**: the current one by default. For an earlier one, search the session logs on this machine.
   - **A spec's slices**: the spec in `ai/specs/`, every slice in `ai/slices/` and `ai/slices/done/` whose `**Spec:**` line names this spec (grep for the spec path), their `## History` (its rounds are the rounds the slice took; a slice with no `## History` keeps its `FAILED VALIDATION` notes, and the count of them is the rounds), and each `ai/rubric/<ID>-gate-<round>.md` and `ai/rubric/<ID>-score-<round>.md` (slices finished before 2.1.0 have `ai/rubric/<ID>-score.md`).
   - **An epic**: the same, for every slice carrying that `Epic:` line, plus the epic's agent memory in `.claude/agent-memory/meto-epic-<ID>/`.

   Add the session's own mistakes: what you got wrong, what the user corrected, where work was redone.

3. Look for candidates for improvement in these categories.

- **Navigation**: how easy was it for the agent to find the right files? Are there hidden dependencies between files? Would a **navigation pointer** make it easier? _Use when_ the session took a long time to find a piece of information.
- **Automated checks**: are there automated checks that could catch errors the agent made? Linting, typing, tests, filesystem linters? Read the repo's own check command first (its `package.json`/build-tool `lint`/`check` scripts, its CI workflow), so a check that already exists but sits unwired or silently broken is the finding, not a reinvention. A repo with no **guardrail** (no pre-commit hook and no CI job running its lint/typecheck/test command) is itself a finding: an un-linted repo is a standing missed opportunity, not a neutral default. _Use when_ the agent made a mistake an automated check could have caught, or the repo has no guardrail at all.
- **Coding standards**: should the **tester agent** be given a new rule to enforce? Should an existing rule be removed or clarified? Classify the violation first: a **mechanical** one (a fixed syntactic pattern, a banned API, an import shape, a file-location rule) gets a deterministic check, full stop: a custom rule in the repo's own linter, a new pre-commit hook, or a new CI job, whichever the repo's language and existing guardrail make cheapest. Default to building the check over writing the rule. Reserve `ai/workflows/code-standards.md` for genuine **judgement calls** (cross-file consistency, "matches the surrounding style," anything no guardrail could ever substitute for). A judgement call about how strictly the tester scores goes into `ai/rubric/tester-calibration-log.md` as a calibration rule. _Use when_ the tester failed to catch a mistake, or scored one too hard or too soft.
- **Glossary**: was a term missing, fuzzy or used two ways? Add or sharpen it in `ai/context/glossary.md`. _Use when_ agents or slices named the same thing differently.
- **Global CLAUDE.md**: are there any steering instructions that should be moved to code standards (or automated checks) instead? Is a pointer missing, or an instruction a no-op? Fix it in `CLAUDE.md`, an agent's memory in `.claude/agent-memory/`, or a scoped file in `.claude/rules/`. _Use when_ the CLAUDE.md file is particularly large - in the repo OR the user's global scope.
- **Tool economy**: did the agent make expensive tool calls that could be streamlined? Is there any custom tooling (CLI's, MCP's) that is particularly token-inefficient? _Use when_ the agent made an expensive tool call.
- **No-ops**: look for instructions in steering files that don't modify the agent's behavior. _Use when_ the steering files are large and unwieldy.
- **Information access**: look for opportunities to increase the agent's access to information. Teeing dev server logs, readonly access to third-party services. _Use when_ a crucial piece of information was not available to the agent.

4. Present these candidates to the user, in order of severity:

   1. A mechanical mistake becomes a lint rule, hook or CI check.
   2. A judgement call becomes a line in `ai/workflows/code-standards.md` or a calibration rule in `ai/rubric/tester-calibration-log.md`.
   3. A missing or fuzzy term goes to the glossary.
   4. A missing pointer or a no-op instruction is fixed in `CLAUDE.md`, an agent's memory or `.claude/rules/`.
   5. The rest (tool economy, information access).

   For each, show the evidence (the note, score or mistake it came from) and the exact edit proposed.

5. Write only what the user approves. Apply each approved edit, and report what changed.

## Reference

### Implementation vs Review

Remember that all work goes through two stages: implementation and review. The implementation agent has the most **context pressure**. They are responsible for exploration, writing code, and debugging failures.

The review agent (the tester) has the least context pressure - it receives a diff, so no exploration needed. It often does not need to write code or debug.

This means that the review agent should be responsible for imposing coding standards, not the implementation agent.

### Files

You have access to several files in the repo:

- `CLAUDE.md`: this file is pushed to the context window of any agent working in this repo. It should be used incredibly sparingly, usually only for **navigation pointers** to other files.
- `ai/workflows/code-standards.md`: this file is read during review, not implementation. Add **navigation pointers** to docs folders if the standards file gets more than 1,000 lines long.
- Docs: use docs as references files, pointed to by other files. Look for existing docs before writing new ones.
- Skills: use skills for docs (since their description goes into the agent's context window), or for user-invoked commands. Follow the advice in [WRITING-FOR-AGENTS.md](WRITING-FOR-AGENTS.md).

## Handoff

End by overwriting `ai/handoff/current.md` with a short handoff with these fields: `**Written:**` (date and time; true then, so check branches, slices and PRs before acting on it), `**Active slice:**`, `**Finished:**` (what was done), `**Blockers:**` (what is open, or None), `**Next action:**` (the single next step) and `**Decisions:**`. Point to specs, slices and commits by path or hash.
