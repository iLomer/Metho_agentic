# Meto 2.0 — design

Date: 2026-12-09. Status: draft for approval.

## Why

Meto 0.x has grown by addition. Every feature lives four times: in the template, in the audit blueprint, in the audit fixer, and in the repair upgrade. That is why `src/` is 9.6k lines, `audit/` alone 3.4k, with ten commands, four of them overlapping health checks (`audit`, `doctor`, `repair --check`, `audit --rubric`). The maintainer (the owner of this repo) carries most of that cost. Users carry the rest: many commands, files and concepts.

A month of a real meto project (hellow, 1,017 commits) shows what lasts past the first backlog:

- **Used heavily:** slices (712 commits name one), the epic agents (379 commits) and developer (62), the tester (103 commits, 50 rubric scores), the decisions file (D001–D131), agent memory (epic and tester agents keep real notes).
- **Valued most by the owner:** agent memory and the decisions file.
- **Dead:** the PM agent (1 commit: the main session plans with the user directly, 360 `[lead]` commits), the vision/epics/contracts/community/growth files, the board pane.
- **Overgrown:** `tasks-done.md` (22,715 lines), `CLAUDE.md` (305 lines, with stale template sections), about 97 commits a month that only cut a slice block out of one column file and paste it into another.

Separately, Matt Pocock's skills (github.com/mattpocock/skills, MIT) do the per-change discipline better than meto: the grilling interview, domain modelling with a glossary, tracer-bullet slicing, TDD, a two-axis code review with a code-smell baseline, implement, bug diagnosis. Meto should stop competing on that and be the project layer around it.

## Goals

- Meto 2.0 is a **Claude Code plugin** (the method) plus a **small npm CLI** (`init`, `migrate`, `status`, `slice`).
- A project holds only its own state, in `ai/`, which the user owns and meto never upgrades.
- Every change, from day one to an ad-hoc fix, runs through one loop: plan (grill with docs) → spec + slices → build → code review → retro, with the retro improving the supporting files (glossary, decisions, code standards, instructions, tester calibration) so the next round goes better.
- Keep what lasts: agent memory, the decisions file, slices, the building agents, the tester gate with its score history, `/meto:cook`, the handoff and compaction hooks.
- Remove the meto mod entirely (board pane, swarm band and every guard). `/meto:cook` already does its own overlap check, model routing and out-of-domain report; agents launched by hand rely on their instructions. Slice ID reservation moves to the CLI.
- Take Matt's per-change skills as they are today, adapted to meto's files, and replace meto's weaker versions with them.
- Every 0.x project, hellow included, migrates without losing memory, decisions, slices, handoff or rubric scores.

## Non-goals

- New capabilities beyond the loop and what replaces something in 0.x. A git guardrails hook and a rethink of the code-standards size limits are for 2.1 or later.
- Issue trackers (GitHub/GitLab/Linear), Matt's triage, wayfinder, teach and similar skills.
- Generating a product vision or epics at `init`.
- Listing in the official Claude plugin marketplace (where Matt's plugin is, which is why it updates automatically) and an editable-files install like `npx skills add`. 2.0 ships from its own marketplace with `autoUpdate` set by `init`; an official listing can follow once 2.0 is stable. An editable-files install would bring back the copy-and-upgrade cost.

## Anti-goals

- 2.0 ends up with as many moving parts as 0.x, only rearranged.
- A migration that silently loses or rewrites anything the user wrote: memory notes, decisions, slices, `CLAUDE.md` content.
- Meto behaviour that changes because someone else's repo changed (no runtime dependency on Matt's plugin).
- Agents the user has to babysit: an agent sitting idle until someone tells Claude to stop it, or the user having to ask Claude what an agent is doing. (This is the owner's biggest day-to-day complaint with 0.x, caused by the Agent Teams flag, whose teammates stay alive waiting for messages, and by the 0.x epic agent's "wait for failed slices to come back" instruction.)

## Constraints (verified)

- **Plugins can ship** agents, skills, hooks, workflows, `bin/` executables. **They cannot ship** rules files (`.claude/rules/*.md`) or settings (permissions, env). Those stay files the CLI writes.
- **Plugin agent memory** with `memory: project` lives at `.claude/agent-memory/<plugin>-<agent>/MEMORY.md` (tested with a throwaway plugin on 2026-12-09). Plugin `meto` + agent `developer` → `.claude/agent-memory/meto-developer/`, the same folder 0.x uses. Developer and tester memory carry over untouched.
- **Names are namespaced:** `@meto:developer`, `/meto:grill`. 0.x names (`@meto-developer`, `/meto-board`) change.
- **Third-party marketplaces do not auto-update** unless `autoUpdate` is set on the `extraKnownMarketplaces` entry. Committed `enabledPlugins` turns the plugin on for a project but does not install it: each person runs `claude plugin install` once per clone.
- **Subagents cannot ask the user questions or start subagents of their own.** Anything that needs the user (grilling, agreeing test seams) runs in the main session; anything that fans out (the two review axes) runs sequentially inside a subagent or is fanned out by the main session or the workflow.
- **Adapted copies of Matt's skills work with meto's files:** a copy of `domain-modeling` edited to use `ai/context/glossary.md` and `ai/context/decisions.md` wrote the glossary term and a correctly numbered `D003 … (amends D002)` in the project's format, leaving D002 untouched and creating no `docs/adr/`, on two out of two headless runs.
- 6,400+ npm downloads: real users on 0.x. Windows is a first-class platform (paths, no `:` in folder names).

## Approaches

| | What | Trade-off |
|---|---|---|
| **A. Plugin + small CLI (chosen)** | Method in a plugin; CLI keeps `init`, `migrate`, `status` | A CLI to maintain, but small and without upgrade logic. Migration of 6,400 installs is deterministic, testable code |
| B. Plugin only | `init` and `migrate` become skills Claude runs | Least code, but migration is LLM-driven: variable, hard to test |
| C. 0.x, pruned | Delete features, keep copying templates | Keeps the copy-and-upgrade cost, the main reason for 2.0 |

For Matt's skills:

| | What | Trade-off |
|---|---|---|
| Depend on his plugin, pinned | `init` installs both plugins | Free improvements, but he changes fast (46 commits last month, renames) and his skills point at his file layout |
| **Copy and adapt (chosen)** | Vendor the skills meto needs into meto's plugin, with attribution, edited to meto's files | Stable and fitted to meto; improvements arrive through a review every three months |

## Design

### The loop

```
 /meto:grill → /meto:spec → /meto:slices → /meto:cook        → /meto:pr       → /meto:retro
 interview,    spec in      slice files    build test-first,    PR with summary,   what would make
 glossary,     ai/specs/    in ai/slices/  then the tester      evidence and       next time better
 decisions                                 reviews each slice   merge danger             │
                                           (spec + standards)                            │
      ▲                                                                                  │
      └────────────────────────────── better next time ◄─────────────────────────────────┘

 Supporting files: read by every step, improved by retro
   glossary · decisions · code standards (code-standards.md, .claude/rules/, lint) ·
   instructions (CLAUDE.md, agent memory) · tester calibration
```

One command per step, mirroring Matt's main flow (`grill-with-docs` → `to-spec` → `to-tickets` → `implement` → `code-review` → `retro`, plus `pr`). Each can run alone: `/meto:spec` works after any conversation, `/meto:slices` slices a spec or any plan (a tester's bug list, a pasted list of changes), `/meto:cook` builds whatever slices are ready, `/meto:pr` and `/meto:retro` work on any finished spec or session. Code review is not a separate command: every slice must be reviewed, so `/meto:cook` always runs the tester after building.

Each step reads the supporting files: the grill challenges terms against the glossary and records decisions; building agents name code with glossary terms and follow the code standards; the review checks against the spec and the code standards; the retro turns what went wrong into a rule, a check, a term or a calibration.

### Repository

This repo (`iLomer/Metho_agentic`) holds both:

- `plugin/` — the Claude Code plugin `meto`
- `.claude-plugin/marketplace.json` at the root — the marketplace, so `claude plugin marketplace add iLomer/Metho_agentic` works
- `src/` — the CLI, published to npm as `meto-cli@2`

2.0 is built on a `v2` branch. A `0.x` branch takes fixes for 0.x users.

### The project (`ai/`, owned by the user)

```
ai/
  specs/<date>-<slug>.md  one spec per planned request, written by /meto:spec
  slices/<ID>.md          one file per open slice
  slices/done/<ID>.md     finished slices
  context/decisions.md    unchanged format: D-numbered entries, amendments are new entries
  context/glossary.md     created lazily by domain-modeling
  context/...             anything else the user keeps (vision, security, ...)
  handoff/current.md      overwritten by the main session at the end of a session
  rubric/                 tester-rubric.md, calibration log, <ID>-score.md files
  swarm/domain-map.md     epics: id, name, owned paths, shared paths
  workflows/              definition-of-done.md, code-standards.md, commit-conventions.md
.claude/
  settings.json           permissions for the stack, enabledPlugins, marketplace with autoUpdate
  rules/stack.md          stack rules, scoped by paths
  agent-memory/meto-*/    agent memory, unchanged location
```

**Slice file.** One slice per file, named by its ID (`Lom_Slice-0593.md`). The top lines carry the state:

```markdown
# Lom_Slice-0593 — A contact page opened over a card link loads its own lists
**Status:** backlog | todo | in-progress | testing | blocked
**Epic:** E5 | **Size:** S | **Model:** sonnet
**Spec:** ai/specs/2026-12-09-one-link-per-card.md   (absent on migrated slices and on slices cut from a plan without a spec)
**Blocker:** what stops it   (only with Status: blocked)
**Agent:** meto:epic (E5) · started 2026-12-09T14:02   (written by the building agent)
**Blocked by:** Lom_Slice-0589, Lom_Slice-0590   (or None)
**Seams:** the contact page's data hook; the card-link route   (agreed in planning)

## What to build
The end-to-end behaviour, from the user's side.

## Acceptance criteria
- [ ] Observable outcome
  Verify: `command or test name`

## Out of scope
```

Moving a slice is a one-word edit of `Status:`. `backlog` is parked work, not ready to build; `todo` is ready. A finished slice moves to `slices/done/` with its completion notes, so agents that list open work never read the history. `Blocked by` replaces 0.x's `Depends on`, `Needs` and `Blocks`. `Seams` exists because a building subagent cannot agree test seams with the user: planning settles them. A slice without a `Seams:` line (every migrated one) is not sent back: the building agent works out the seams from the acceptance criteria and writes the line before it starts.

A building agent that needs a file outside its epic's domain sets the slice to `Status: blocked` with a `Blocker:` line and stops; `/meto:cook` skips blocked slices and lists them in its result. Each failed test round appends a `FAILED VALIDATION` note to the slice, so the number of rounds (0.x's `cycles`) is the count of those notes.

**Epics** survive only as domains: `ai/swarm/domain-map.md` lists each epic's id, name and paths. `epics.md` and `SWARM_AWARENESS.md` are gone; an epic's state is derived from its slices (all done → complete; any blocked → blocked; none todo and some testing → testing-ready).

### The plugin (`meto`)

**Agents**

| Agent | Role | Memory |
|---|---|---|
| `meto:developer` | Builds slices with no epic, one at a time | `.claude/agent-memory/meto-developer/` (automatic) |
| `meto:epic` | Builds one epic's slices inside its domain; the launch names the epic | Reads and writes `.claude/agent-memory/meto-epic-<ID>/` by instruction, at start and end |
| `meto:tester` | Reviews every slice, whatever its size: commands, criteria, the two review axes, the rubric score | `.claude/agent-memory/meto-tester/` (automatic) |

**Agents never wait.** Every meto agent is a plain subagent with a finite job: it takes its slices, works them, writes its memory, returns its report and ends. No agent waits for another agent, for a slice to come back, or for a message; there is no Agent Teams mode. When a slice fails review, the next `/meto:cook` round launches a fresh agent for it. When an agent cannot go on, it marks the slice `blocked` and returns. A building agent that takes a slice writes `**Agent:** <agent> (<epic>) · started <ISO time>` into the slice file, so "what is this agent doing" is answered by `meto-cli status` (in progress: slice, agent, since when), not by asking Claude.

No PM, community or growth agent. The developer and epic agents follow the adapted `implement` flow: `tdd` at the slice's seams, typecheck and single test files as they go, the full suite at the end, commit, then set the slice to `testing`. Every slice goes through the tester; 0.x's self-validation of XS/S slices is gone, and `Size` only guides slicing (break down anything larger than L).

**Skills**

Meto's own:

`/meto:grill`, `/meto:spec` and `/meto:slices` together replace the PM agent. They work the same for day one ("plan the product") and for an ad-hoc request.

- `/meto:grill` (main session; Claude may start it, see below) — step 1. Runs `grilling` and `domain-modeling` together (Matt's `grill-with-docs`): the interview in rounds, in his format unchanged (numbered questions, a recommended answer each, worded so "yes" accepts it; facts looked up, decisions put to the user), while terms go into the glossary and settled decisions into `decisions.md` as they happen. Ends when nothing is left open and the user confirms.
- `/meto:spec` (main session; Claude may start it, see below) — step 2. No interview: synthesises the conversation so far into a spec (from `to-spec`) at `ai/specs/<YYYY-MM-DD>-<slug>.md`: problem, solution, user stories, decisions taken, test seams, out of scope; a few lines for a small request. It writes no slices; it ends by suggesting `/meto:slices` on the new spec.
- `/meto:slices` (main session; Claude may start it, see below) — step 3, from `to-tickets`. Takes a spec path, or any plan in the conversation, and breaks it into slices with the `to-tickets` rules (tracer bullets through every layer, each fits one fresh context, prefactor first, expand–contract for wide refactors, `Blocked by` edges). Shows the breakdown (title, blocked by, what it delivers) for the user to approve and iterates until they do, then reserves IDs with `meto-cli slice`, writes the slice files (with a `**Spec:**` line when sliced from a spec) and tags each slice with the epic whose domain holds its files.
- `/meto:pr` (user-invoked, main session) — step 5. Opens the pull request for a spec's reviewed slices (or the current branch), with the body in Matt's `pr` shape: a summary as the smallest visual that makes the change clear, before/after evidence (taken from the slices' `Verified:` output and score files), and the merge danger (one-way or two-way door, blast radius), in glossary terms, closing with references to the spec and slice IDs.
- `/meto:retro` (user-invoked, main session) — step 6 of the loop, from Matt's `retro`. Looks back at a session, a spec's slices or an epic (failed validation notes, score files, the session's own mistakes) and proposes improvements to the supporting files, most severe first: a mechanical mistake becomes a lint rule, hook or CI check; a judgement call becomes a line in `code-standards.md` or a tester calibration rule; a missing or fuzzy term goes to the glossary; a missing pointer or a no-op instruction is fixed in `CLAUDE.md`, an agent's memory or `.claude/rules/`. It writes only what the user approves.
- **Who starts the loop** (changed in 2.0.1, 2026-12-10, after the user found that a loop that starts only when typed is broken): Claude picks the path for new work and says which in one line. A small, clear fix it does at once; work with open questions starts `grill`, which goes on to `spec` and `slices`; clear work in several pieces goes to `slices`. It offers `/meto:cook` and never starts it unasked; `/meto:pr` and `/meto:retro` stay user-invoked. The rule is in the SessionStart primer; the three skills carry "Use when" descriptions.
- `meto-rubric` — as in 0.x; it runs the adapted `code-review` for every slice.
- `meto-cook-guide` — how `/meto:cook` decides what runs together, and how to launch the agents by hand without workflows (0.x's `meto-swarm-guide`, trimmed).

Vendored from Matt Pocock's skills, adapted to meto's files (each keeps a credit line and the upstream commit it was taken from):

| Skill | Adaptation |
|---|---|
| `grilling` | none: the round format is kept exactly; used by `/meto:grill` |
| `domain-modeling` | glossary at `ai/context/glossary.md`; decisions in `ai/context/decisions.md`, D-numbered, amendments as new entries (tested) |
| `tdd` (+ tests, mocking) | seams come from the slice's `Seams:` line instead of asking the user |
| `code-review` | standards = `ai/workflows/code-standards.md` + `.claude/rules/` + the smell baseline; spec = the slice file and the spec it points at; the two axes run one after the other when the reviewer is a subagent, and stay in separate sections |
| `codebase-design` | none |
| `diagnosing-bugs` | none |
| `grill-with-docs` | becomes `/meto:grill` |
| `to-spec` | folded into `/meto:spec`, writing `ai/specs/` |
| `to-tickets` | becomes `/meto:slices`, writing meto slice files instead of tracker issues |
| `pr` | becomes `/meto:pr`; evidence comes from the slice and score files. Keeps Matt's credit and his credit to Dex Horthy (HumanLayer, `show-me`), whose skill it derives from |
| `implement` | folded into the developer and epic agents |
| `retro` (+ `writing-for-agents` as its style guide) | becomes `/meto:retro`, targeting meto's supporting files |

`VENDORED.md` in the plugin lists each skill, its upstream commit and the date taken. A review every three months compares upstream changes since those commits and takes what helps.

**Hooks**

- `SessionStart` — prints a short meto primer (where slices, decisions, glossary and memory live; which skills and agents exist) and then `ai/handoff/current.md`. This replaces the meto sections 0.x wrote into `CLAUDE.md`.
- `PreCompact` — as in 0.x.
- The handoff template (written by `init`, kept by `migrate`) gains two lines from Matt's `handoff`: the date and time it was written with a note that everything in it was true then and must be checked before acting on, and pointers to specs, slices, decisions and commits instead of copies of them.

There is no mod. The 0.x mod (`.claude/skills/meto/`: board pane, swarm band, overlap, domain, role, model-routing, one-report and lead-edit guards, `/meto-slice`) is not carried over. What it enforced lives in the agents' instructions and in `/meto:cook`; slice IDs move to `meto-cli slice`.

**Workflow** — `/meto:cook` builds; it does not plan (planning is `/meto:grill`, `/meto:spec` and `/meto:slices`, with the user). It reads `meto-cli status --json`, decides in code which epics share no files (from the domain map) and can run together, launches `meto:epic` per epic with the epic id and the model its slices ask for, then `meto:developer` for epic-less slices one at a time, then `meto:tester` for slices in testing. It skips `blocked` and `backlog` slices, repeats rounds until nothing more can run (or `maxRounds`), and reports what was built and tested, what is blocked and why, and any file an agent changed outside its domain. Every agent it launches returns before the round ends, so when `/meto:cook` finishes nothing of meto's is left running. Each round's phase and the agents in it show in the workflow's progress view (`/workflows`). `dryRun`, `epics` and `maxRounds` stay as in 0.x; the `request` argument is dropped.

### The CLI (`meto-cli@2`)

- `init` — in a new or existing folder: asks project name and stack; writes the `ai/` skeleton and `.claude/settings.json` (stack permissions, `enabledPlugins`, the marketplace with `autoUpdate`) and `.claude/rules/stack.md`; never overwrites an existing file; prints the one-time `claude plugin install` command and "start Claude and run /meto:grill". No AI generation, no MCP picker, no ccstatusline.
- `migrate` — converts a 0.x project (below).
- `status` / `status --json` — slice counts per status and per epic, slices in progress with the agent working them and since when, blocked slices and their blockers, slices ready to start (all `Blocked by` done), epics that can run together; read by `/meto:cook`.
- `slice [count] [--prefix P]` — reserves the next free slice IDs, checked against `ai/slices/`, `ai/slices/done/` and `origin` (as 0.x's `/meto-slice` did), e.g. `meto-cli slice 2 --prefix Lom_Slice` → `Lom_Slice-0594, Lom_Slice-0595`. The prefix is per person, so it is remembered in `git config meto.slicePrefix`, not in the project. `/meto:slices` calls it when it writes slices.

Removed: `audit`, `repair`, `doctor`, `compact`, `ready` (folded into `status`), `daemon`, the static and AI question paths, `stacks.ts` content beyond permissions, DoD and stack rules.

**Projects not yet migrated.** The package is at 0.25.0; 2.0 becomes npm `latest`. 0.x projects run unpinned `npx meto-cli repair --swarm` and `npx meto-cli status --json` from their `meto-swarm.js`. When the 2.0 CLI finds a 0.x project (column files in `ai/tasks/`, no `ai/slices/`), every command except `migrate` hands over to `npx meto-cli@0 <same arguments>` and prints one line suggesting `meto-cli migrate`. Unmigrated projects keep working; 0.x fixes go to a `0.x` branch and are published as 0.25.x with `npm publish --tag legacy`, so `latest` stays on 2.x (a plain publish would move `latest` back to 0.25.x). Before 2.0.0 becomes `latest`, release candidates go out under the `next` tag (`npx meto-cli@next`) for trying on real projects. No 0.x version is deprecated: the passthrough installs `meto-cli@0` on every run and would print the deprecation warning each time.

### Migration (`meto-cli migrate`)

Lists every change, then asks (`--yes` to skip, `--check` to only report). Idempotent.

- **Slices:** every block in `tasks-backlog/todo/in-progress/in-testing.md` becomes `ai/slices/<ID>.md` with the matching status (backlog → `backlog`, todo → `todo`, in progress → `in-progress`, in testing → `testing`); every block in `tasks-done.md` becomes `ai/slices/done/<ID>.md`. `Depends on` + `Needs` become `Blocked by`. Content is carried over verbatim below the header lines. Duplicate IDs and unparsable blocks are reported and left in place.
- **Kept untouched:** `decisions.md`, all of `.claude/agent-memory/`, `handoff/current.md`, `rubric/`, `domain-map.md`, `workflows/`, every other `ai/` file, `CLAUDE.md`.
- **Retired, moved to `ai/archive/meto-0.x/`** (never deleted): the column files, `epics.md`, `SWARM_AWARENESS.md`, and everything the plugin now provides: meto's agents (`.claude/agents/{pm,developer,tester,epic}-agent*.md`), the `.claude/rules/*.md` files that carry the `<!-- agent: meto-` marker, `.claude/skills/{meto,meto-rubric,meto-swarm-guide}`, `.claude/workflows/meto-swarm.js`. Moving them out of `.claude/` stops them loading next to the plugin's agents; keeping them in the archive keeps any edits the user made to them. Agent and skill files the user wrote themselves (hellow's `growth-agent.md`, `publish-content`, `text-review`, `trello-test-plan`, the community agent, and rule files without the 0.x marker) stay where they are. (Changed after the hellow acceptance, 2026-12-10.)
- **Code standards:** `ai/workflows/code-guidelines.md` is renamed (`git mv`) to `code-standards.md`, content unchanged.
- **Slice prefix:** if the 0.x mod had an `idPrefix` set, `migrate` prints the `git config meto.slicePrefix` command for it.
- **`settings.json`:** adds `enabledPlugins` and the marketplace; removes 0.x's handoff and compaction hooks (the plugin has them); keeps permissions, env and the user's own hooks. Removes the `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` env entry that 0.x `init` added (the source of idle teammates) and says so in the change list.
- **`CLAUDE.md`:** not edited. `migrate` prints the headings of meto sections that are now redundant (they are known from the 0.x templates) so the user can remove them.
- Prints the plugin install command and the renamed agents and commands.

Acceptance: migrating a copy of hellow keeps every slice, decision, memory file and score, `meto-cli status` shows the same open slices as hellow's board does today, and the developer and tester agents start with their existing memory.

**Testing.** The migration parser is written against the block formats meto produced across 0.x versions. The repo gets a small synthetic 0.x project as a test fixture covering those formats. The acceptance run uses a local copy of `<hellow checkout>` (the owner's private project) and is never committed: no hellow content goes into this repo.

## Left to the builder

- The exact primer text, `status` output layout, and the CLI's prompts.
- Whether `/meto:cook` calls `meto-cli status --json` via `npx` or a plugin `bin/` executable.
- README and CHANGELOG rewrite; a 0.x → 2.0 upgrade note.
