---
name: meto-cook-guide
description: How /meto:cook decides what runs together, its arguments, how to read its result, and how to launch the meto agents by hand when workflows are not available.
---

# /meto:cook

`/meto:cook` builds the slices that are ready and reviews the slices in testing. It does not plan: planning is `/meto:grill`, `/meto:spec` and `/meto:slices`, with the user. Cook makes no commits and edits no files; the agents commit their own work, and `meto move` commits every status change.

Every agent returns when its slices are done; none waits. When cook finishes, nothing cook launched is left running.

## Headless runs (`claude -p`)

Cook needs a trusted workspace: open Claude Code in the project once and accept the trust prompt, or pass `--allowedTools`. An untrusted workspace ignores the project's `permissions.allow` list, so every `meto` call is refused.

- `--allowedTools` must include `Workflow`. Without it the run stops at "Review dynamic workflow before running". Add the tools the agents use (`Read`, `Write`, `Edit`, `Bash`, `Glob`, `Grep`, `Skill`), unless the workspace is trusted. Agents need bare `Bash` to run tests, so `Bash(meto *)` is not listed too.
- Put the prompt right after `-p`, before `--allowedTools`, because `--allowedTools` takes several values and would swallow a prompt that follows it.
- Pass `--append-system-prompt "Run /meto:cook and wait for the workflow's result in this turn; do not reply before it returns."`. A lead that replies first ends the session, and that kills the run.

```
claude -p "/meto:cook" --allowedTools "Workflow" "Read" "Write" "Edit" "Bash" "Glob" "Grep" "Skill" --append-system-prompt "Run /meto:cook and wait for the workflow's result in this turn; do not reply before it returns."
```

## What it decides, and why

Each round cook reads `meto status --json` and decides in code:

1. **Epics together.** It launches one `meto:epic` per epic in `runTogether`, all at once, each with the epic's model. `runTogether` is the largest set of epics with ready slices whose owned paths in `ai/swarm/domain-map.md` do not overlap, so the epic agents of one round never share a source path. They do all write under `ai/slices/`, `ai/rubric/` and `.claude/agent-memory/`, each to its own slice and memory files.
2. **Epic-less slices.** Then one `meto:developer` per slice in `unowned.ready`, one after another, in `ready` order, each with the slice's `Model:`. These slices have no domain, so they never run beside each other. A slice whose epic is not in the domain map counts as unowned too: the developer builds it, and `meto status` lists the unknown epic under `problems`.
3. **Review.** Then one `meto:tester` per epic that has slices in testing, one after another, and one more for the epic-less slices in testing. The tester starts each slice with `meto gate <ID>`, which runs the Gate commands from the definition of done on the slice's last commit, and scores the slice only when the gate passes.

The tester runs after the builders in the same round, on the slices that were in testing when the round began, so the gate never runs on another epic's half-built work. Slices a builder just moved to `testing` are reviewed in the next round, so a round more than you expect is normal. A slice that fails the gate or the review goes back to `todo` and a fresh agent builds it in a later round, up to the round limit below.

Cook never builds:

- `blocked` and `backlog` slices, and slices whose `Blocked by` is not done (they are not in `ready`).
- **Interrupted slices:** slices already `in-progress` when cook starts. A run that ended early left them, or someone launched an agent by hand; cook cannot tell which. It lists them. If no agent is working one, move it back with `meto move <ID> todo --reason "interrupted"` (it clears the Agent line, records the reason and uses no round), and run cook again.

An epic that has a slice in progress is still launched for its other ready slices. That epic agent can then work in the same paths as whatever agent holds the in-progress slice. So do not run agents by hand while cook runs, and clear interrupted slices before you start cook.

Cook stops when:

| `stopped` | Meaning |
|---|---|
| `nothing left to build or test` | No epic, slice or review left to launch. |
| `no progress: <ids>` | The status read after a round shows the same ready, testing and in-progress slices as the read before it. The agents returned without moving a slice; look at their slices and the `problems`. A tester leaves a slice in testing when `meto gate` cannot run (no Gate section in the definition of done, uncommitted code changes); its `followUps` say which. |
| `status failed: <error>` | `meto status --json` did not run (offline, `npx` or `node` missing, `METO_CLI` pointing at a missing file). Nothing was launched in that round. |
| `max rounds reached (<n>)` | `maxRounds` rounds ran. A failed review costs a slice one of its 3 rounds but costs cook about two (build, then review), so a slice that keeps failing can stop cook here before the round limit blocks it. Read the `## History` of the slices still open, and the gate and score files it names, before running cook again. |
| `dry run` | `dryRun` was set; nothing was launched. |
| `unknown epic: <ids>` | `epics` named an epic that is not in the domain map. Nothing was launched. |
| `arguments not understood: <text>` | The arguments could not be read (see below). Nothing was launched, not even the status read. |

## Round limit

A slice's round is build, then gate, then review. A gate FAIL or a `Result: FAIL` score ends the round and `meto move` sends the slice back to `todo`, adding a line to the slice's `## History` that names the round's gate and score files. After 3 failed rounds `meto move` sets the slice to `blocked` instead, with the tester's open question as its Blocker.

Cook does not build a blocked slice again, so it stops looping there. The slice waits for the owner under Needs you, the column of blocked slices in `meto board`, and in cook's `blocked` result. Answer the question (in the slice file, the spec or the criteria), then run `meto move <ID> todo`: the slice gets 3 new rounds, and its History marks where the new budget starts.

## Arguments

`{ "dryRun": true, "epics": ["E3", "E5"], "maxRounds": 6 }`, all optional. The same as words also works: `/meto:cook dry-run E3 E5 maxRounds=6`.

- `dryRun` (words: `dryRun`, `dry-run`, `--dry-run`): read the status once and return `wouldRun` (the epics with their model and slices, the developer slices with their model, the tester groups) without launching anything.
- `epics` (words: every other word): build only these epics. Cook keeps the ones that are in `runTogether`; it does not work out a larger set among them. The developer lane is skipped, and only these epics' testing slices plus the epic-less ones are reviewed. An id that is not in the domain map stops cook with `unknown epic`.
- `maxRounds` (words: `maxRounds=N`, `--max-rounds N`): the most rounds to run, default 6, at most 20 (a larger value runs 20 and says so). It must be a whole number above 0.

In the JSON form only these three keys are allowed: `dryRun` must be `true` or `false`, `epics` a non-empty list of epic ids, `maxRounds` a number. Anything else, such as malformed JSON, another key (`dry_run`), a mistyped value (`"dryRun": "true"`), an empty `epics` list or an unknown `--flag`, stops cook before it launches anything.

## Reading the result

- `rounds`: rounds in which agents were launched.
- `built`: one entry per building agent: `who` (`meto:epic (E3)` or `meto:developer (<ID>)`), its `slices` with the status each was left in, and its `blocker` (`none` when nothing stopped it). A slice `Model:` other than `haiku`, `sonnet`, `opus` or `fable` is logged and left out, so the agent runs on its own model.
- `tested`: one entry per tester: `who` and the slice ids that `passed` and `failed`.
- `blocked`: blocked slices and their `Blocker:` lines. Answer the blocker, run `meto move <ID> todo`, and run cook again. A slice blocked at the round limit gets 3 new rounds (see Round limit).
- `interrupted`: slices in progress when cook started (see above).
- `outsideDomain`: files an epic agent reported changing outside its owned paths (writes to `ai/slices/`, `ai/rubric/` and `.claude/agent-memory/` are allowed). Check them before merging; the domain map may need a shared path.
- `followUps`: work the agents noticed but did not do. Turn the ones worth doing into slices with `/meto:slices`.
- `problems`: problems from `meto status` and agents that failed or replied with something unreadable, each as `<who>: <message>`. A failed agent does not stop the round. Only a slice file whose status cannot be read (no `Status:` line, or a status meto does not know) reads as `backlog` and is not built. Other problems leave the status as written, so cook still builds the slice: an unknown header key, a title that does not match the file name, or an epic that is not in the domain map (that slice counts as unowned and goes to the developer).

## Long logs

If `meto policy` shows a reader, find what you need in a long gate file or log through `meto read "<what you need>" --file <path> --chore logs` first, then read the lines its answer points to. Its answer is a draft; it never decides a slice's status.

## By hand, without workflows

The same order, launched yourself. You need `meto status --json`: the plain `meto status` shows the `run together` line, but not which ready or testing slices have no epic, nor the epics' models.

`meto` is on PATH only inside Claude's shell tools (the plugin adds it). From your own terminal, run `npx meto-cli@2.2.0 status --json` instead.

1. Run `meto status --json`.
2. For each epic in `runTogether`, launch `@meto:epic`, naming the epic id, its owned paths (`epics[].owns`), and its ready slices (`epics[].ready`), with the epic's model (`epics[].model`, unless it is `none`). These can run at the same time.
3. For each slice in `unowned.ready`, launch `@meto:developer` naming that one slice, with its model from `models` when it has one, one after another.
4. For each epic with slices in testing (`epics[].testing`), and once for the epic-less ones (`unowned.testing`), launch `@meto:tester` naming those slices, one after another.
5. Run `meto status --json` again and repeat while slices are ready or in testing.

Each agent replies with the JSON its agent file describes. Leave slices that are `in-progress` alone unless you know no agent is working them.
