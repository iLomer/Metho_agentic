# Meto 2.0 Plan 2 — the plugin, `/meto:cook` and `migrate`

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the `meto` Claude Code plugin (agents, skills, hooks, `/meto:cook`) and `meto-cli migrate`, so hellow can move from 0.x to 2.0 on a separate worktree and run the whole loop.

**Architecture:** The plugin lives in `plugin/` with the marketplace at `.claude-plugin/marketplace.json`; it is markdown (agents, skills), two small Node hook scripts, a `bin/meto` shim that runs the CLI, and one workflow script. Everything that is logic stays in tested TypeScript in the CLI (`status --json` decides what can run; `migrate` converts 0.x); the workflow only launches agents from what `status` says. `migrate` was planned for Plan 3 and is pulled forward because hellow cannot try the plugin without it.

**Tech Stack:** TypeScript (ES2022, Node16, strict), vitest, `@clack/prompts`; plugin files are markdown, `.mjs` and one workflow `.js`. No new runtime dependency.

**Spec:** `docs/superpowers/specs/2026-12-09-meto-2-design.md`. Also read `docs/superpowers/plans/2026-12-10-meto-2-plan-1-followups.md` (Plan 1 decisions, Plan 2 items, hellow preview findings).

## Global Constraints

- Never touch `<0.x checkout>` (the 0.x checkout with uncommitted work). Work only in the `v2` worktree `<v2 worktree>`.
- No hellow content is committed to this repo. The migration fixture is synthetic. hellow (`<hellow checkout>`) is only read, except in Task 13, which works in a separate hellow worktree with the user.
- No push, no npm publish.
- Windows is first-class: parse text with `/\r?\n/`, strip a leading BOM, store paths with `/`, no `:` in file or folder names.
- Plugin name `meto`, marketplace name `meto`, plugin id `meto@meto`, repo `iLomer/Metho_agentic` (constants in `src/cli/plugin-ref.ts`; change them there only).
- Agent names: `meto:developer`, `meto:epic`, `meto:tester`. Commands: `/meto:grill`, `/meto:spec`, `/meto:slices`, `/meto:cook`, `/meto:pr`, `/meto:retro`.
- Every meto agent is a plain subagent with a finite job: it never waits for another agent, a message or a slice to come back. No Agent Teams.
- Vendored skills come from `mattpocock/skills` (MIT) at commit `1fffdf0c54d934d4cde43044cdf7477ec5284dfd` (2026-12-09). Each keeps a credit line naming its upstream path and that commit.
- `migrate` never deletes and never overwrites: retired files move to `ai/archive/meto-0.x/<original path>`; files that exist are skipped and reported.
- The 0.x slice block body is carried over verbatim.
- Plugin version equals `package.json` version (`2.0.0-alpha.0` now).
- Run `npm test` and `npm run typecheck` before each commit; both must pass.

## Rulings this plan makes (the spec leaves them to the builder)

- **How the plugin runs the CLI:** a plugin `bin/meto` shim (plus `bin/meto.cmd` for PowerShell). It runs `node "$METO_CLI"` when the `METO_CLI` env var is set (local testing before publish), else `npx --yes meto-cli@<exact plugin version>`. Plugin and CLI stay in lockstep, and Task 13 can point hellow at the local build through `.claude/settings.local.json`. Cost if wrong: one shim file.
- **`/meto:cook` and `problems`:** cook logs the problems and goes on. Slices with problems already read as `backlog`, so they are never built.
- **Interrupted slices:** slices already `in-progress` when cook starts were left by a run that ended early. Cook lists them with a fix line (set `Status: todo`) and does not build them; it cannot tell them from an agent the user launched by hand.
- **`epics` argument:** cook filters `runTogether` to the named epics. It does not recompute a larger set among them.
- **Epic-less slices:** one `meto:developer` launch per slice, in `ready` order, with the slice's `Model:`.
- **`runTogether`:** the largest set of ready epics that share no path; ties go to more ready slices, then table order.
- **Migration of 0.x group headings** (`## One link per card (D131 …) -- Lom_Slice-0589, then 0590`): they are not copied into slices. They stay in the archived column files, and `migrate` lists the headings that name open slices.
- **0.x `Blocks: X`:** inverted into X's `Blocked by` when X is an open slice. `Depends on` and `Needs` become `Blocked by` as the spec says.
- **Unparsable or duplicate blocks:** reported with file and line. The column file is still archived, so the text stays in the archive.
- **Slice prefix:** the prefix is per person, so two people never take the same ID (hellow has several people, and `Lom_Slice` exists to stop the merge conflicts that shared `slice-NNN` numbering caused). `migrate` never guesses one from the repo, because the most common prefix is someone else's. It lists the prefixes in use with their counts. It then says whether the person running it has `git config meto.slicePrefix` set. If not, it prints the command with `<your prefix>` for them to fill in. The 0.x mod kept `idPrefix` in Claude's plugin config, which `migrate` cannot read.
- **Teammates on 0.x branches:** a branch made before the migration still edits the 0.x column files. When it is merged, those files come back. Running `migrate` again converts only the blocks that have no slice file yet; slice files that exist are kept. If the archive target already exists, the file is archived as `<name>-2.md`, `-3`, and so on. This makes "merge the old branch, run `migrate` again" the way to catch up, so the team does not have to switch on one day.

## Review Focus

1. **Migrating twice, or after a teammate's 0.x branch is merged:** the second run reports nothing to do and changes no byte. After a merge brings column files back, only new blocks are converted and the archive gets `-2` copies. An existing `ai/slices/<ID>.md` is never overwritten. Test: Task 6.
2. **Cook makes no progress:** an agent returns without moving its slice. The next round must not launch the same work forever; cook stops with "no progress". Test: Task 10.
3. **0.x files with CRLF, a BOM, `—` or `--` headings, IDs with spaces or suffixes (`slice-017 follow-up 2`, `Lom_Slice-0301b`):** each converts to a slice whose file name and title ID match. Tests: Tasks 4 and 5.
4. **A user's own hooks in `settings.json` that look like meto's:** only the exact 0.x handoff and PreCompact commands are removed. Test: Task 5.
5. **The CLI cannot run** (offline, `npx` missing, `METO_CLI` wrong): cook stops in round 1 with the error text and launches nothing. The shim prints which command failed. Test: Task 10.

---

## File Structure

```
.claude-plugin/marketplace.json           marketplace "meto", one plugin, source ./plugin
plugin/
  .claude-plugin/plugin.json
  VENDORED.md                             vendored skills, upstream paths, commit, date, next review
  LICENSES/mattpocock-skills-MIT.txt      upstream LICENSE, verbatim
  bin/meto, bin/meto.cmd                  run the CLI (METO_CLI or npx meto-cli@<version>)
  hooks/hooks.json
  hooks/session-start.mjs                 primer + ai/handoff/current.md
  hooks/pre-compact.mjs                   what to keep in the compaction summary
  agents/developer.md, epic.md, tester.md
  skills/grill/ spec/ slices/ pr/ retro/  the loop (user-invoked)
  skills/meto-rubric/ meto-cook-guide/
  skills/grilling/ domain-modeling/ tdd/ code-review/ codebase-design/ diagnosing-bugs/   vendored
  workflows/cook.js
src/cli/
  slices/parse.ts, read.ts, state.ts, types.ts   (modify: Tasks 2-3)
  commands/status.ts                             (modify: Task 2)
  scaffold/claude-settings.ts                    (modify: Task 5, extract addMetoPlugin)
  migrate/columns.ts      parse 0.x column files into blocks
  migrate/convert.ts      block → slice file text
  migrate/settings.ts     settings.json changes
  migrate/claude-md.ts    redundant 0.x headings
  migrate/plan.ts         read a 0.x project into a MigrationPlan
  migrate/apply.ts        write files, move files
  commands/migrate.ts     runMigrate
  index.ts                (modify: route migrate)
tests/
  plugin/structure.test.ts    generic checks over plugin/
  plugin/hooks.test.ts, bin.test.ts
  plugin/cook-harness.ts, cook.test.ts
  cli/migrate/*.test.ts
  fixtures/meto-0x/           synthetic 0.x project
```

---

### Task 1: Plugin skeleton, marketplace, and the facts the docs leave open

**Files:**
- Create: `.claude-plugin/marketplace.json`, `plugin/.claude-plugin/plugin.json`
- Create: `tests/plugin/structure.test.ts`
- Create: `docs/superpowers/plans/2026-12-10-plugin-facts.md`
- Modify (only if a fact differs): `src/cli/plugin-ref.ts`, `src/cli/scaffold/claude-settings.ts`, and this plan's later tasks (note the change in the facts file)

**Interfaces:**
- Produces: `tests/plugin/structure.test.ts`. Later tasks add plugin files, and this test checks them automatically.
- Produces: the facts file, which later tasks read for the workflow `agentType`/`model` names and the Windows shim format.

- [ ] **Step 1: Write the structure test.** These checks run over every file under `plugin/`:
  - `plugin/.claude-plugin/plugin.json` has `name: "meto"`, and its `version` equals `package.json` `version`.
  - `.claude-plugin/marketplace.json` has `name: "meto"`, an `owner.name`, and exactly one plugin `{ name: "meto", source: "./plugin" }`.
  - Every `plugin/skills/<dir>/SKILL.md` has YAML frontmatter with `name: <dir>` and a non-empty `description`.
  - Every `plugin/agents/*.md` has frontmatter `name` (equal to the file stem) and `description`.
  - No file under `plugin/` (except `VENDORED.md` and `LICENSES/`) contains any of these 0.x terms: `tasks-todo.md`, `tasks-in-testing.md`, `tasks-done.md`, `tasks-backlog.md`, `SWARM_AWARENESS`, `meto-pm`, `/meto-swarm`, `/meto-board`, `/meto-slice`, `meto-cli repair`, `meto-cli audit`, `code-guidelines.md`, `Agent Teams`, `Self-validated`, `@meto-developer`, `@meto-tester`.
  - Every backticked path that starts with `ai/` in plugin markdown points at something real. Cut the path at the first `<`, `*` or `{`. What is left must exist under `templates/ai/`, or start with one of `ai/context/glossary.md`, `ai/specs/`, `ai/slices/`, `ai/rubric/`, `ai/archive/`, `ai/handoff/`.
- [ ] **Step 2: Run it and confirm it fails** on the missing manifests: `npx vitest run tests/plugin/structure.test.ts`.
- [ ] **Step 3: Create both manifests.**
  - `plugin.json`: `name`, `version` (`2.0.0-alpha.0`), `description` ("The meto method: grill, spec, slices, cook, pr, retro, with agent memory and a tester on every slice"), `author.name` `Ionut Lomer`, `repository` `https://github.com/iLomer/Metho_agentic`, `license` `MIT`.
  - `marketplace.json`: `name` `meto`, `owner.name` `Ionut Lomer`, `plugins: [{ "name": "meto", "source": "./plugin", "description": … }]`.
  - Run the test again; it passes.
- [ ] **Step 4: Verify the open facts with a real install.**
  - Copy the plugin to a scratch folder and add a probe workflow, a probe agent, a probe `bin/` script and a probe SessionStart hook. None of these are committed.
  - In a scratch git project, run `claude plugin marketplace add <scratch marketplace path>`, then `claude plugin install meto@meto --scope project`, then `claude plugin validate <plugin path>`.
  - Use headless `claude -p` runs to settle each item below, and record the answer and the evidence in the facts file:
    1. In a workflow, is a plugin agent referenced as `agentType: 'meto:<agent>'`, and does `agent(…, { model: 'haiku' })` override the agent's model?
    2. Is `bin/` on PATH for the Bash tool (Git Bash) with an extensionless `#!/bin/sh` script? Is `meto.cmd` found by the PowerShell tool?
    3. Is `SessionStart` stdout seen by Claude with matcher `startup|clear|compact` (one regex)?
    4. What exact JSON does `install --scope project` write to `.claude/settings.json` (the `enabledPlugins` key and value)?
    5. Is `autoUpdate: true` inside an `extraKnownMarketplaces` entry accepted without a warning, and does the entry shape `{ source: { source: "github", repo } }` match the docs?
    6. Does a plugin agent with `memory: project` write to `.claude/agent-memory/meto-<agent>/`? The spec records this as tested on 2026-12-09; confirm it once more.
- [ ] **Step 5: Apply what the facts change.**
  - Install strings or settings shape differ → fix `plugin-ref.ts` or `buildSettings`, with its test.
  - A workflow option name differs → note it in the facts file; Task 10 reads it.
  - `bin/` is not on PATH on Windows → rule that the shim's callers use `npx --yes meto-cli@<version>` directly, and change Tasks 7–9 to match before they run.
- [ ] **Step 6: Commit:** `feat(plugin): plugin and marketplace manifests, structure test, verified plugin facts`.

---

### Task 2: `status` gives cook what it needs

**Files:**
- Modify: `src/cli/slices/state.ts`, `src/cli/slices/types.ts`, `src/cli/commands/status.ts`
- Test: `tests/cli/slices/state.test.ts`, `tests/cli/commands/status.test.ts`

**Interfaces:**
- Produces (`StatusJson`, version stays `2`):
  - `runTogether: string[]`: the largest non-overlapping set (see the rulings).
  - New `models: Record<string, string>`: slice id → `Model:` value, for every ready slice that has one.
  - `inProgress[].agent: string | null`: `null` when there is no `Agent:` line.
  - `epics[].testing: string[]` already exists; Task 10 reads it with `unowned.testing`.

- [ ] **Step 1: Write the failing tests.**
  - `runTogether picks the largest set`: four epics with ready slices; E1's paths overlap E3, E5 and E6; E3, E5 and E6 share nothing. Expect `["E3","E5","E6"]`, in table order.
  - `runTogether tie goes to more ready slices`: E1 (3 ready) and E2 (1 ready) overlap each other; neither overlaps E3 (1 ready). Expect `["E1","E3"]`.
  - `models lists ready slices with a Model line`: an unowned ready slice with `**Model:** haiku` → `models["slice-004"] === "haiku"`. A slice without a `Model:` line is absent from `models`.
  - `inProgress agent is null without an Agent line`: the JSON string contains `"agent": null`.
  - Human output: a `testing` line listing slice ids, and a `run together  E3, E5, E6` line.
- [ ] **Step 2: Run and confirm they fail.** `npx vitest run tests/cli/slices/state.test.ts tests/cli/commands/status.test.ts`
- [ ] **Step 3: Implement.** For `runTogether`, enumerate subsets of the ready epics that own paths. There are at most 2^n subsets; if n > 16, fall back to today's greedy pass. Keep the subsets with no overlapping pair; pick the largest, then the one with the most ready slices, then the earliest in table order (compare index lists lexicographically). Keep the `noPaths` problems as they are.
- [ ] **Step 4: Run the tests; they pass.** Then run `npm test` and `npm run typecheck`.
- [ ] **Step 5: Commit:** `feat(status): largest run-together set, ready-slice models, agent null`.

---

### Task 3: Slice parsing is strict about what it does not understand

**Files:**
- Modify: `src/cli/slices/parse.ts`, `src/cli/slices/read.ts`, `src/cli/slices/state.ts`
- Test: `tests/cli/slices/parse.test.ts`, `read.test.ts`, `state.test.ts`

**Interfaces:**
- Produces: `KNOWN_HEADER_KEYS = ["status","epic","size","model","spec","blocker","agent","blocked by","seams"]`, exported from `parse.ts`. `migrate` (Task 5) writes only these keys.

- [ ] **Step 1: Write the failing tests.**
  - `unknown header key is a problem`: a header with `**Blocked-by:** slice-001` → problem ``slice-002.md: unknown header key "Blocked-by"``, and `blockedBy` is empty.
  - `BOM is ignored`: `"\uFEFF# slice-001 — T\n**Status:** todo"` gives status `todo` and no title problem.
  - `title line is not read as a header`: the title `# slice-001 — Fix **Status:** todo parsing` with a `**Status:** backlog` line below it gives `backlog`.
  - `an unreadable slice file becomes a problem`: in `read.test.ts`, mock `readFile` to reject with `EACCES` for one file. `readSlices` resolves, and the problem names the file.
  - `blocker cycle is reported`: A is blocked by B, and B by A → problem `blocked-by cycle: slice-001 → slice-002 → slice-001`. Neither slice is ready.
  - `epic missing from the domain map is reported`: `**Epic:** E9` with no E9 row → problem `slice-003: epic E9 is not in ai/swarm/domain-map.md`.
- [ ] **Step 2: Run and confirm they fail.**
- [ ] **Step 3: Implement.**
  - Strip a leading `\uFEFF` in `parseSliceFile` and in `parseDomainMap`.
  - The header scan starts after the title line.
  - Unknown keys produce one problem per key. Scope: lines up to the first `## `.
  - `readSlices`: an error other than ENOENT on a file, or on the `done/` folder, becomes a `problems` line.
  - Cycle detection is a DFS over open slices' `blockedBy`. Report each cycle once, starting from its smallest id.
- [ ] **Step 4: Run `npm test` and `npm run typecheck`; both pass.**
- [ ] **Step 5: Commit:** `feat(status): report unknown header keys, cycles, unknown epics; read BOM and unreadable files safely`.

---

### Task 4: Parse 0.x column files

**Files:**
- Create: `src/cli/migrate/columns.ts`
- Create: `tests/fixtures/meto-0x/ai/tasks/tasks-{backlog,todo,in-progress,in-testing,done}.md` (synthetic; Task 5 completes the fixture)
- Test: `tests/cli/migrate/columns.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface OldBlock { id: string; title: string; fields: Map<string, string>; body: string; file: string; line: number }
  export interface ColumnParse { blocks: OldBlock[]; groups: { heading: string; line: number }[]; problems: string[] }
  export function parseColumnFile(md: string, file: string): ColumnParse
  ```
  - `fields` holds every `**Key:** value` pair (split on ` | `) from the block's lines, keyed by the lowercased key; the first occurrence wins.
  - `body` is the block's lines after its heading, verbatim, with leading and trailing blank lines and `---` separator lines trimmed.

- [ ] **Step 1: Write the fixture column files.** They are synthetic and must cover each of these:
  - headings `## [slice-001] — Title` (em dash) and `## [slice-002] -- Title`
  - the IDs `slice-017 follow-up 2` and `Lom_Slice-0301b`
  - `**Depends on:** none`, `**Depends on:** slice-001`, and free text `**Depends on:** the next iOS build`
  - `**Needs:** slice-002, slice-003`, `**Blocks:** slice-005`, `**Model:** haiku`
  - the prose epics `**Epic:** E5 then E3` and `**Epic:** none (shared TextField)`
  - a group heading `## Login polish (D012) -- slice-004, slice-005` with a paragraph under it
  - a malformed heading `## [] -- nothing`
  - a duplicate `slice-002` in two columns
  - a todo block with a `FAILED VALIDATION — 2026-10-01` note
  - done blocks with `Completed:`, `Self-validated: PASS` and `Validated:` lines

  Save `tasks-todo.md` with CRLF line endings and a BOM: write it from the test setup with `\r\n` joins, or commit it through `.gitattributes` with `-text`.
- [ ] **Step 2: Write the failing tests.**
  - Both heading dashes parse.
  - The ID with spaces is kept exactly as written (`slice-017 follow-up 2`).
  - `fields.get("depends on")` returns the raw text.
  - A group heading goes to `groups`, not `blocks`, and ends the block before it.
  - The malformed heading gives the problem `tasks-backlog.md:<line>: cannot read slice heading "## [] -- nothing"`.
  - The CRLF/BOM file parses to the same blocks as an LF copy.
  - `body` keeps the `FAILED VALIDATION` text verbatim.
- [ ] **Step 3: Run and confirm they fail; implement; run until they pass.** Use the heading regex `/^## \[([^\]]*)\]\s*(?:—|--|-)\s*(.+)$/` (an empty id is a problem). Any other line starting with `## ` is a group heading.
- [ ] **Step 4: Commit:** `feat(migrate): parse 0.x column files`.

---

### Task 5: Convert blocks, settings and the rest of a 0.x project into a migration plan

**Files:**
- Create: `src/cli/migrate/convert.ts`, `settings.ts`, `claude-md.ts`, `plan.ts`
- Modify: `src/cli/scaffold/claude-settings.ts` (extract `addMetoPlugin`)
- Complete the fixture `tests/fixtures/meto-0x/`:
  - `CLAUDE.md`: 0.x headings plus a `## Our deploy notes` section
  - `.claude/settings.json`: the 0.x SessionStart and PreCompact commands copied byte for byte from `git show f199e32:templates/.claude/settings.json`, the `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` env entry, a user `PostToolUse` hook, a user SessionStart hook running `echo hi`, and `"model": "sonnet"`
  - `.claude/agents/{pm-agent,developer-agent,tester-agent,community-manager-agent,epic-agent-E1,growth-agent}.md`
  - `.claude/skills/{meto,meto-rubric,meto-swarm-guide,publish-content}/SKILL.md`
  - `.claude/workflows/meto-swarm.js`
  - `.claude/agent-memory/meto-developer/MEMORY.md`, `meto-epic-E1/MEMORY.md`
  - `ai/context/decisions.md`, `ai/handoff/current.md`, `ai/rubric/slice-001-score.md`, `ai/backlog/epics.md`
  - `ai/swarm/SWARM_AWARENESS.md`, `ai/swarm/domain-map.md` (E1 and E5 rows), `ai/workflows/code-guidelines.md`
- Test: `tests/cli/migrate/convert.test.ts`, `settings.test.ts`, `claude-md.test.ts`, `plan.test.ts`

**Interfaces:**
- Consumes: `parseColumnFile` (Task 4), `KNOWN_HEADER_KEYS` (Task 3).
- Produces:
  ```ts
  export function sliceFileId(id: string): string            // every char outside [A-Za-z0-9_.-] → "-", runs collapsed
  export function epicFrom(raw: string | undefined): string | undefined   // first E<n>; undefined if raw starts with "none"
  export function blockedByFrom(text: string, knownIds: Set<string>): { ids: string[]; freeText: boolean }
  export function renderSlice(b: OldBlock, status: SliceStatus, blockedBy: string[]): string
  export function migrateSettings(existing: string): { content: string; changes: string[] }
  export function addMetoPlugin(settings: Record<string, unknown>): string[]   // keys added, for buildSettings and migrateSettings
  export function redundantHeadings(md: string): string[]
  export interface MigrationPlan {
    writes: { path: string; content: string }[]      // relative paths, forward slashes
    moves: { from: string; to: string }[]
    notes: string[]                                  // shown to the user after the change list
    problems: string[]
    nothingToDo: boolean
  }
  export function planMigration(root: string): Promise<MigrationPlan>
  ```

- [ ] **Step 1: Write the failing tests.**
  - `sliceFileId("slice-017 follow-up 2") === "slice-017-follow-up-2"`, and `sliceFileId("Lom_Slice-0301b") === "Lom_Slice-0301b"`.
  - `epicFrom("E5 then E3") === "E5"`, `epicFrom("none (shared TextField is E1's)") === undefined`, `epicFrom(undefined) === undefined`.
  - `blockedByFrom`, with the known ids `slice-001, slice-002, Lom_Slice-0301b`:
    - `"slice-001 and Lom_Slice-0301b"` → ids `["slice-001","Lom_Slice-0301b"]`, freeText false
    - `"none"` → `[]`, false
    - `"the next iOS build"` → `[]`, true
    - `"slice-158"` (unknown, but shaped like an ID: `/[A-Za-z][A-Za-z_]*-\d+[a-z]?/`) → `["slice-158"]`
    - match known ids longest first, so `slice-01` never matches inside `slice-017`
  - `renderSlice` for a todo block produces this, and parsing the output with `parseSliceFile` gives no problems:
    ```
    # slice-003 — Title
    **Status:** todo | **Epic:** E5 | **Size:** S | **Model:** haiku
    **Blocked by:** slice-001, slice-002

    ## From 0.x
    <body verbatim>
    ```
    - When `sliceFileId` changed the id, the line `0.x ID: \`slice-017 follow-up 2\`` comes first under `## From 0.x`.
    - Done slices get no `Status` field.
    - With no blockers, the line is `**Blocked by:** None`.
  - `migrateSettings` on the fixture settings:
    - removes exactly the two 0.x hook commands and the env key; keeps the `PostToolUse` hook, the `echo hi` SessionStart hook and `model`
    - adds `enabledPlugins["meto@meto"] = true` and the marketplace
    - drops `env` and hook-event arrays that end up empty
    - `changes` includes `removed CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS (it kept idle teammates alive)`
    - running it twice gives the same content and no changes the second time
  - `redundantHeadings`: given `## Read First`, `## The Board`, `## Our deploy notes`, `### meto mod (\`.claude/skills/meto/\`)` → the 0.x three only. Match `##`/`###` headings, case-insensitive, by prefix against: `Read First`, `Agents`, `Agent Teams`, `Daily Workflow`, `Quick Reference`, `The Board`, `Board`, `[slice-NNN] -- Title`, `Task Definition Format`, `Task format`, `Model routing`, `meto mod`, `Context Management`, `Workflow Rules`, `Workflow`, `Getting Started`, `NEVER DO — @meto-developer`, `Session Start — Swarm Mode`, `Handoff and memory`, `Buildrack — Project Tracking`.
  - `planMigration(fixtureCopy)`:
    - `writes` has one slice per parsed block: open ones under `ai/slices/`, done ones under `ai/slices/done/`, with statuses backlog/todo/in-progress/testing.
    - The duplicate `slice-002` is reported in `problems` with both locations and converted from its first column only (order: in-testing, in-progress, todo, backlog, done; the most advanced open column wins).
    - `Blocks: slice-005` adds the blocking slice to `slice-005`'s `Blocked by`.
    - `moves` cover exactly these, each to `ai/archive/meto-0.x/<same path>`:
      - the five column files, `ai/backlog/epics.md`, `ai/swarm/SWARM_AWARENESS.md`
      - `.claude/agents/{pm-agent,developer-agent,tester-agent,community-manager-agent}.md` and `.claude/agents/epic-agent*.md`
      - `.claude/skills/{meto,meto-rubric,meto-swarm-guide}`, `.claude/workflows/meto-swarm.js`
    - One more move: `ai/workflows/code-guidelines.md` → `ai/workflows/code-standards.md`.
    - `growth-agent.md` and `publish-content` do not move.
    - `notes` include:
      - `Slice prefixes in use: Lom_Slice (n), slice (n)`, then either `Your prefix: <value> (git config meto.slicePrefix)` or `Set your own prefix: git config meto.slicePrefix <your prefix>`. The fixture's prefix counts come from its blocks, and the test sets and unsets the config in its temp repo.
      - the redundant CLAUDE.md headings
      - the group heading naming open slices
      - the free-text dependency and the prose epics (`slice-00X: epic "E5 then E3" read as E5`)
      - the renames: `@meto-developer → @meto:developer`, `@meto-tester → @meto:tester`, `@meto-epic-<ID> → @meto:epic`, `@meto-pm → /meto:grill, /meto:spec, /meto:slices`, `/meto-swarm → /meto:cook`, `/meto-board → meto-cli status`, `/meto-slice → meto-cli slice`
      - the plugin install commands from `INSTALL_COMMANDS`
    - An `ai/slices/<ID>.md` that already exists is left out of `writes` and noted as `kept (already there)`. (Changed by R29/R30: no kept note; a problem `<ID>: 0.x says done but ai/slices/<file> says <status>; compare with <archive path> and update the slice file` only when the 0.x block is done and the slice file is open; every other difference is silent.)
    - A folder with no 0.x columns and an already migrated `settings.json` gives `nothingToDo: true`.
- [ ] **Step 2: Run and confirm they fail; implement; run `npm test` and `npm run typecheck` until green.** `planMigration` reads only; it never writes.
- [ ] **Step 3: Commit:** `feat(migrate): plan a 0.x migration (slices, settings, archive, notes)`.

---

### Task 6: `meto-cli migrate`

**Files:**
- Create: `src/cli/migrate/apply.ts`, `src/cli/commands/migrate.ts`
- Modify: `src/cli/index.ts` (route `migrate` before the 0.x passthrough; add it to help)
- Test: `tests/cli/migrate/apply.test.ts`, `tests/cli/commands/migrate.test.ts`, `tests/cli/e2e.test.ts`

**Interfaces:**
- Consumes: `planMigration`, `MigrationPlan` (Task 5).
- Produces: `applyMigration(root: string, plan: MigrationPlan): Promise<void>` and `runMigrate(args: string[], cwd: string): Promise<number>`.
  - Flags: `--yes`, `--check`.
  - Exit codes: 0 on success and on nothing to do; 1 on refusal or bad flags. `--check` exits 0 and writes nothing.

- [ ] **Step 1: Write the failing tests.** Each one works on a temp copy of the fixture with `git init` and one commit.
  - `--check prints the change list and writes nothing`: compare a tree hash of the folder before and after.
  - `--yes migrates`:
    - `meto-cli status --json` on the result lists the open ids of the fixture blocks, minus the unparsable one.
    - `decisions.md`, `handoff/current.md`, `rubric/`, `domain-map.md` and both memory folders are byte-identical.
    - `CLAUDE.md` is unchanged.
    - `git status` shows `code-guidelines.md → code-standards.md` as a rename (staged with `git mv`).
    - Every retired file exists under `ai/archive/meto-0.x/`.
  - `second run is a no-op`: prints `Nothing to migrate.` and the tree hash is unchanged.
  - `an old 0.x branch merged after migration`:
    - Set-up: after `--yes`, write `ai/tasks/tasks-todo.md` again, holding one block whose slice file exists (with changed text) and one new block `slice-050`.
    - The second `--yes` writes `ai/slices/slice-050.md` and keeps the existing slice file byte for byte.
    - It notes the kept one as `kept (already there): slice-003; compare with ai/archive/meto-0.x/ai/tasks/tasks-todo-2.md`. (Changed by R29/R30: no kept note; only a 0.x done block whose slice file is open is a problem naming both statuses and the archive.)
    - It archives the file as `ai/archive/meto-0.x/ai/tasks/tasks-todo-2.md`, leaving the first archive copy unchanged.
  - `no TTY and no --yes or --check`: exit 1 with `migrate needs a terminal to confirm; run with --yes to apply or --check to preview`.
  - `existing slice file is kept`: pre-create `ai/slices/slice-003.md` with `x`; after `--yes` it still holds `x`.
  - `a folder that is not a 0.x project and has no settings to change`: `Nothing to migrate.`, exit 0.
  - E2E (built CLI): `meto-cli migrate --check` in the fixture copy exits 0, while `meto-cli status` there still hands over to 0.x. After `migrate --yes`, `meto-cli status` runs the 2.0 status.
- [ ] **Step 2: Run and confirm they fail; implement; run until green.**
  - `applyMigration` creates parent folders and writes with the `wx` flag.
  - It moves with `git mv` when the file is tracked, else `fs.rename`.
  - It writes `settings.json` last, and only when `migrateSettings` reported changes.
  - Output order: the change list grouped as `Slices`, `Moved to ai/archive/meto-0.x/`, `Renamed`, `settings.json`, then `Problems`, then the notes.
  - Confirm with `@clack/prompts` `confirm` when stdin is a TTY.
- [ ] **Step 3: Commit:** `feat(migrate): meto-cli migrate with --check and --yes`.

---

### Task 7: Vendored skills

**Files:**
- Create: `plugin/skills/{grilling,domain-modeling,tdd,code-review,codebase-design,diagnosing-bugs}/` (each `SKILL.md` plus its upstream reference files)
- Create: `plugin/VENDORED.md`, `plugin/LICENSES/mattpocock-skills-MIT.txt`
- Modify: `tests/plugin/structure.test.ts` (vendoring checks)

Fetch upstream files at the pinned commit:
`gh api repos/mattpocock/skills/contents/<path>?ref=1fffdf0c54d934d4cde43044cdf7477ec5284dfd --jq .content | base64 -d`.

| Skill dir | Upstream files (all under `skills/`) | Adaptation |
|---|---|---|
| `grilling` | `productivity/grilling/SKILL.md` | none |
| `domain-modeling` | `engineering/domain-modeling/{SKILL,GLOSSARY-FORMAT}.md` (drop `ADR-FORMAT.md`) | glossary at `ai/context/glossary.md`, created when the first term is written; decisions go to `ai/context/decisions.md` as the next `D<NNN>` entry in that file's format; an amendment is a new entry saying `(amends D<NNN>)` and never edits the old one; no `docs/adr/`. This adaptation was tested (see the spec's Constraints): match its wording to the 2026-12-09 spike copy at `<scratchpad>\spike2\plugin\skills\domain-modeling\SKILL.md` if it is still there |
| `tdd` | `engineering/tdd/{SKILL,tests,mocking}.md` | the seams come from the slice's `**Seams:**` line; if there is none, the agent works them out from the acceptance criteria and writes the line before it starts. Never ask the user |
| `code-review` | `engineering/code-review/SKILL.md` | standards = `ai/workflows/code-standards.md` + `.claude/rules/` + the smell baseline; spec = the slice file plus the spec its `**Spec:**` line points at; when run by a subagent the two axes run one after the other and stay in separate sections |
| `codebase-design` | `engineering/codebase-design/{SKILL,DEEPENING,DESIGN-IT-TWICE}.md` | none |
| `diagnosing-bugs` | `engineering/diagnosing-bugs/SKILL.md` + `scripts/hitl-loop.template.sh` | none |

Skip the `agents/openai.yaml` files. Any reference in a vendored skill to a skill meto does not ship (for example `/to-issues`, `/triage`) is rewritten to the meto equivalent from the loop, or removed. Note each such edit in the skill's adaptation line.

- [ ] **Step 1: Extend the structure test** (it fails until the files exist):
  - Every directory listed in `VENDORED.md` exists.
  - Each of its `SKILL.md` files has, right after the frontmatter, a comment matching `/<!-- Vendored from mattpocock\/skills \(MIT\) skills\/\S+ at 1fffdf0c54d934d4cde43044cdf7477ec5284dfd, taken 2026-12-\d\d\. Adapted: .+ -->/`.
  - `LICENSES/mattpocock-skills-MIT.txt` contains `MIT License` and `Matt Pocock`.
  - `VENDORED.md` names the commit and the next review date `2027-03-10`.
- [ ] **Step 2: Fetch, adapt, write.** For each skill, also list in `VENDORED.md` the skills that were taken into meto's loop skills (Task 8): `grill-with-docs`, `to-spec`, `to-tickets`, `pr` (with its `CREDITS.md` credit to Dex Horthy / HumanLayer `show-me`), `implement`, `retro`, `writing-for-agents`, each with its upstream path.
- [ ] **Step 3: Run `npm test`; it passes. Commit:** `feat(plugin): vendor Matt Pocock's skills, adapted to meto's files`.

---

### Task 8: The loop skills

**Files:**
- Create: `plugin/skills/{grill,spec,slices,pr,retro}/SKILL.md` (user-invoked: frontmatter `disable-model-invocation: true`)
- Modify: `tests/plugin/structure.test.ts`

The content comes from the spec's sections "The loop" and "Skills", and from the upstream skills named per file. Each skill adapted from upstream carries the credit comment from Task 7. Rules that bind each file:

- **`grill`**: runs `grilling` and `domain-modeling` together (as upstream `grill-with-docs`). Keep the round format exactly: numbered questions, each with a recommended answer, worded so "yes" accepts it. Facts are looked up, not asked. Terms are written to the glossary and decisions to `decisions.md` as they settle. It ends when nothing is open and the user confirms. It suggests `/meto:spec` next.
- **`spec`**: no interview. It writes `ai/specs/<YYYY-MM-DD>-<slug>.md` from the conversation, with the sections Problem, Solution, User stories, Decisions taken (with D-numbers), Test seams, Out of scope. A small request gets a few lines. It writes no slices and suggests `/meto:slices <path>`.
- **`slices`**: takes a spec path or any plan in the conversation and applies the `to-tickets` rules (tracer bullets, one fresh context each, prefactor first, expand–contract, `Blocked by` edges).
  - It shows the breakdown (title, blocked by, what it delivers) and iterates until the user approves.
  - Then it runs `meto slice <n>` (the plugin shim) to reserve IDs and writes `ai/slices/<ID>.md` in the spec's slice format, using only the keys in `KNOWN_HEADER_KEYS`: `Status: todo`; `Spec:` when sliced from a spec; `Seams:` from the planning; `Epic:` = the epic whose paths in `ai/swarm/domain-map.md` hold the slice's files, or no `Epic:` line when they cross epics or touch shared files.
  - It ends by running `meto status`.
- **`pr`**: from upstream `pr`, keeping Matt's credit and his credit to Dex Horthy (HumanLayer, `show-me`).
  - Body: the smallest visual that makes the change clear; before/after evidence from the slices' `Verified:` output and `ai/rubric/<ID>-score.md`; merge danger (one-way or two-way door, blast radius); written in glossary terms; references to the spec and slice IDs.
  - Uses `gh pr create`. It never merges.
- **`retro`**: from upstream `retro`, with `writing-for-agents` as its style guide (vendor it as `retro/WRITING-FOR-AGENTS.md`).
  - Scope: a session, a spec's slices or an epic. Inputs: `FAILED VALIDATION` notes, score files, the session's mistakes.
  - Proposes, most severe first: a mechanical mistake → a lint rule, hook or CI check; a judgement call → `ai/workflows/code-standards.md` or a calibration rule in `ai/rubric/tester-calibration-log.md`; a term → the glossary; a missing pointer or a no-op instruction → `CLAUDE.md`, agent memory or `.claude/rules/`.
  - Writes only what the user approves.

- [ ] **Step 1: Extend the structure test:**
  - The five loop skills have `disable-model-invocation: true`.
  - The `slices` skill mentions `meto slice`, and every header key it shows is in `KNOWN_HEADER_KEYS`.
- [ ] **Step 2: Write the files; run `npm test` until green.**
- [ ] **Step 3: Headless smoke** (record it in the task report, not in a test). In a scratch project made by `meto-cli init`, with the plugin installed from the local marketplace (as in Task 1) and `METO_CLI` pointing at the built CLI:
  - Give a two-line request, then run `claude -p "/meto:spec"`. Expect a spec file under `ai/specs/`.
  - Run `/meto:slices` on it and reply "approved" to the breakdown. Expect slice files that `meto-cli status` reads with no problems.
- [ ] **Step 4: Commit:** `feat(plugin): grill, spec, slices, pr and retro skills`.

---

### Task 9: The agents and the rubric

**Files:**
- Create: `plugin/agents/developer.md`, `epic.md`, `tester.md`
- Create: `plugin/skills/meto-rubric/SKILL.md`
- Modify: `tests/plugin/structure.test.ts`

The content comes from the spec's section "The plugin › Agents", the 0.x agents (`git show f199e32:templates/.claude/agents/<name>.md`) and upstream `implement` (folded into the building agents). These rules bind each file:

- **`meto-rubric`**: 0.x's `meto-rubric` (`git show f199e32:templates/.claude/skills/meto-rubric/SKILL.md`) with these changes:
  - It runs for every slice, whatever its size.
  - The score file is `ai/rubric/<ID>-score.md` (a retest writes `<ID>-retest-score.md`).
  - It runs the vendored `code-review` on the slice's commits for every slice, not only L.
  - PASS / CONDITIONAL PASS moves the slice file to `ai/slices/done/` with `Validated: <date> | Result: … | Score: …` appended.
  - FAIL sets `**Status:** todo` and appends a `FAILED VALIDATION — <date>` note listing the failed criteria.
  - A suggested follow-up becomes a line in the cook result, not a message to a PM.
  - Remove `meto-cli audit --rubric`.
- **`developer`** (frontmatter: `model: sonnet`, `memory: project`, `tools: Read, Write, Edit, Bash, Glob, Grep, Skill`, `skills: [tdd]`):
  - Builds the slices named in its launch, one at a time. It never picks others.
  - Per slice:
    1. Write `**Status:** in-progress` and `**Agent:** meto:developer · started <ISO time>`.
    2. Read the slice and the spec its `Spec:` line names; write the `Seams:` line if it is missing.
    3. Follow the adapted `implement` flow: `tdd` at the seams, typecheck and single test files as it goes, the full suite at the end.
    4. Paste the command output as `Verified:`.
    5. Commit per `ai/workflows/commit-conventions.md`.
    6. Set `**Status:** testing`.
  - A slice with `FAILED VALIDATION` notes: fix only the listed criteria.
  - Larger than its size: set `Status: backlog` with `NEEDS RE-SLICING: <reason>`.
  - Its final reply is JSON matching cook's build schema (defined in Task 10): `{ slices: [{ id, status }], filesChanged: string[], blocker: string, followUps: string[] }`, with `blocker` set to `none` when nothing stopped it. The epic agent returns the same.
  - It never waits for anything.
- **`epic`** (no `memory` key; the same tools and skills as `developer`):
  - The launch names the epic id and its owned paths.
  - At start it reads `.claude/agent-memory/meto-epic-<ID>/MEMORY.md` (if present); before returning it appends what it learned there.
  - It builds that epic's ready slices; independent ones may be built in sequence in one launch. It writes `**Agent:** meto:epic (<ID>) · started <ISO time>`.
  - A file outside its paths (except `ai/slices/`, `ai/rubric/`, `.claude/agent-memory/`): set `Status: blocked` with a `Blocker:` line naming the file, and move on to the next slice.
  - When it has no ready slice left, it returns. It never waits for tests or for failed slices.
- **`tester`** (frontmatter: `model: sonnet`, `memory: project`, the same tools, `skills: [meto-rubric, code-review]`):
  - The 0.x tester's checks (fresh commands, criteria against real behaviour, one edge-case pass), for every slice named in its launch, one at a time.
  - It writes only slice files, score files and its memory. It never fixes code.
  - Its final reply is JSON matching cook's test schema (defined in Task 10): `{ passed: string[], failed: string[], followUps: string[] }`.

- [ ] **Step 1: Extend the structure test:**
  - The `developer` and `tester` agents have `memory: project`; `epic` has no `memory` key and mentions `.claude/agent-memory/meto-epic-<ID>/MEMORY.md`.
  - No plugin file contains `wait for the tester`, `until the tester`, `SendMessage` or `teammate`, and each agent file contains the word `never` next to `wait` (each one says it never waits).
- [ ] **Step 2: Write the files; run `npm test` until green.**
- [ ] **Step 3: Commit:** `feat(plugin): developer, epic and tester agents, rubric`.

---

### Task 10: `/meto:cook` and the `meto` shim

**Files:**
- Create: `plugin/bin/meto`, `plugin/bin/meto.cmd`, `plugin/workflows/cook.js`, `plugin/skills/meto-cook-guide/SKILL.md`
- Create: `tests/plugin/bin.test.ts`, `tests/plugin/cook-harness.ts`, `tests/plugin/cook.test.ts`

**Interfaces:**
- Consumes: `StatusJson` (Tasks 2–3), the agent names (Task 9), and the workflow option names from the Task 1 facts.
- Produces: `/meto:cook` with args `{ dryRun?: boolean, epics?: string[], maxRounds?: number }`, default `maxRounds` 6.
- The cook result: `{ rounds, built: [{who, slices, blocker}], tested: [{who, passed, failed}], blocked: [{id, blocker}], interrupted: string[], outsideDomain: [{epic, files}], followUps: string[], problems: string[], stopped: string }`.
- The build schema (both building agents): `{ slices: [{ id, status }], filesChanged: string[], blocker: string, followUps: string[] }`.
- The test schema: `{ passed: string[], failed: string[], followUps: string[] }`.

- [ ] **Step 1: Write the shim test** (`bin.test.ts`):
  - `bin/meto` starts with `#!/bin/sh`.
  - It contains `meto-cli@2.0.0-alpha.0`, equal to the `package.json` version (read both files).
  - With `METO_CLI` set to `dist/cli/index.js`, `sh plugin/bin/meto --version` prints the package version. Skip this case when `sh` is not on PATH.
  - `meto.cmd` contains the same version string and `%METO_CLI%`.
  - With `METO_CLI` pointing at a missing file, the shim exits non-zero and stderr names the path.
- [ ] **Step 2: Write the harness and the cook tests.**
  - `cook-harness.ts` loads `plugin/workflows/cook.js` as text, replaces `export const meta` with `const meta`, and runs it as `new AsyncFunction("args","agent","parallel","log", body)`.
    - The fake `agent(prompt, opts)` answers from a script: the reader returns queued `StatusJson`s; builders and testers return given reports.
    - The fake `parallel` runs thunks with `Promise.all`.
    - Every call is recorded with its `opts`.
  - Tests:
    - `round launches runTogether epics in parallel with the epic's model`: status with `runTogether ["E3","E5"]` and `epics[E3].model "opus"` → two `meto:epic` calls in one parallel batch; E3's opts include `model: "opus"`; both prompts name the epic id and its owned paths.
    - `epic-less ready slices go to the developer one at a time with their model`: `unowned.ready ["slice-7","slice-9"]`, `models {"slice-9":"haiku"}` → two sequential `meto:developer` calls, after the epic batch, the second with `model: "haiku"`.
    - `testing slices go to the tester per epic, then unowned`: one sequential `meto:tester` call per group, with the slice ids in the prompt.
    - `stops when nothing can run`: the result says `stopped: "nothing left to build or test"`.
    - `stops without progress`: two consecutive status reads with the same `ready`, `testing` and `inProgress` after a round that launched agents → `stopped: "no progress: …"`, and no third round.
    - `dryRun launches no builder`: only reader calls; the result lists what would run.
    - `epics filter`: `{ epics: ["E5"] }` with `runTogether ["E3","E5"]` builds only E5 and skips the developer lane.
    - `status failure stops round 1`: the reader returns `{ error: "npx failed" }` → no other calls; `stopped` contains `npx failed`.
    - `interrupted in-progress slices are listed, not built`.
    - `problems are logged and kept in the result`.
    - `outsideDomain`: an epic report with `filesChanged ["src/a/x.ts","ai/slices/slice-1.md","package.json"]` and owns `["src/a/"]` → `outsideDomain [{epic:"E1", files:["package.json"]}]`.
    - `maxRounds` caps the rounds.
- [ ] **Step 3: Run and confirm they fail.**
- [ ] **Step 4: Write the shim and the workflow.**
  - The reader agent runs `meto status --json` with `model: 'haiku'`. It returns the JSON unchanged, or `{ "error": "<text>" }` if the command fails.
  - The path match for `outsideDomain` is copied from `src/cli/slices/domains.ts` (`matchesPath`), with a comment naming the source. The shared writes are `ai/slices`, `ai/rubric`, `.claude/agent-memory`.
  - Round structure:
    ```
    for round in 1..maxRounds:
      s = read status; stop on error
      round 1: record interrupted = s.inProgress ids; log problems
      if dryRun: return what would run (epics from runTogether, developer slices, tester groups)
      build = runTogether ∩ epics-filter; serial = epics-filter ? [] : unowned.ready
      test = epics with testing slices (filtered) + unowned.testing
      nothing to do → stop "nothing left to build or test"
      key = ready|testing|inProgress ids; same key as after the previous round's agents → stop "no progress: <ids>"
      parallel(meto:epic per build epic) ; then meto:developer per serial slice ; then meto:tester per test group
    ```
    The tester runs after the builders in the same round. Slices that a builder just set to `testing` are picked up by the next round's read, so one more round is often needed.
  - `meto-cook-guide`: what cook decides and why; its arguments; how to read its result; and the by-hand route without workflows. That means `meto status` → `@meto:epic` per epic in `run together` (naming the epic) → `@meto:developer` per unowned ready slice → `@meto:tester` per testing group. Include the line: "every agent returns when its slices are done; none waits".
- [ ] **Step 5: Run `npm test` until green. Commit:** `feat(plugin): /meto:cook workflow and the meto CLI shim`.

---

### Task 11: Hooks

**Files:**
- Create: `plugin/hooks/hooks.json`, `plugin/hooks/session-start.mjs`, `plugin/hooks/pre-compact.mjs`
- Test: `tests/plugin/hooks.test.ts`

- [ ] **Step 1: Write the failing tests.** Run each script with `node` and `CLAUDE_PROJECT_DIR` set to a temp folder.
  - `session-start` in a folder with `ai/slices/` and `ai/handoff/current.md`:
    - stdout begins with `meto 2.0 project.`
    - it names `ai/slices/`, `ai/context/decisions.md`, `ai/context/glossary.md`, `.claude/agent-memory/`, the six loop commands and `meto status`
    - it then prints `Handoff from the previous session (ai/handoff/current.md):` and the file's text
  - The primer is at most 25 lines.
  - In a folder without `ai/slices/` (the plugin enabled somewhere that is not a meto 2 project), it prints nothing and exits 0.
  - With no handoff file, it prints the primer only.
  - A handoff file with a BOM and CRLF is printed without the BOM.
  - `pre-compact` prints exactly: `Keep in the summary: the active slice ID and its Status, acceptance criteria not yet met, files changed but not committed, and decisions not yet written to ai/context/decisions.md.`
  - `hooks.json`: `SessionStart` with matcher `startup|clear|compact` (or the form Task 1 verified) runs `node "${CLAUDE_PLUGIN_ROOT}/hooks/session-start.mjs"`; `PreCompact` runs `pre-compact.mjs`.
- [ ] **Step 2: Run and confirm they fail; implement; run until green.** The scripts use only `node:fs` and `node:path`, and never throw: any error means exit 0 with nothing printed.
- [ ] **Step 3: Commit:** `feat(plugin): session-start primer with handoff, pre-compact note`.

---

### Task 12: Close Plan 2 items and update the docs that point at them

**Files:**
- Modify: `src/cli/commands/status.ts` (the empty-project message names `/meto:grill`; check that it still reads right)
- Modify: `src/cli/commands/init.ts` (the "Next:" text gains `meto-cli migrate` for 0.x users only if that fits; otherwise nothing)
- Modify: `docs/superpowers/plans/2026-12-10-meto-2-plan-1-followups.md`: mark each Plan 2 item done with the task that closed it; move the hellow-preview migrate items to done or to Plan 3 with a reason
- Test: whatever changed

- [ ] **Step 1: Mark the follow-ups, and run `npm test` and `npm run typecheck`.**
- [ ] **Step 2: Commit:** `docs: close Plan 2 follow-ups`.

---

### Task 13: Acceptance on hellow (with the user)

This task is run by the controller with the user present. The acceptance run is the owner's alone, on the `meto-v2` worktree. It changes the user's hellow repo, so ask before each step marked **(ask)**.

- [ ] **Step 1: Build and check.** Run `npm run build` in the v2 worktree; `npm test` passes.
- [ ] **Step 2 (ask): Create the hellow worktree.** `git -C <hellow checkout> worktree add <hellow worktree> -b meto-v2`. hellow's `main` and its uncommitted files stay untouched.
- [ ] **Step 3: Preview.**
  - Run `node <v2>/dist/cli/index.js migrate --check` in `<hellow worktree>`.
  - Compare it with the board: every open block id in hellow's four open columns appears, with the same column.
  - Done count: 738 at the 2026-12-10 preview; recount at run time.
  - Show the change list and notes to the user.
- [ ] **Step 4 (ask): Migrate.**
  - Run `migrate --yes`.
  - Check that `meto-cli status` shows the same open slices as the board did.
  - Check byte equality against `main`: `git -C <hellow worktree> diff --stat main -- ai/context .claude/agent-memory ai/rubric ai/handoff` is empty except for the expected moves.
  - **(ask)** `migrate` added `extraKnownMarketplaces.meto` pointing at `iLomer/Metho_agentic`, which has no marketplace on `main` yet and shares the name `meto` with the local one. Before the commit, ask the user: commit that entry on `meto-v2` now, or leave it out of the `meto-v2` commit until release. Do not change `plugin-ref.ts`.
  - Commit the migration on `meto-v2` (the user's repo: confirm the message with the user).
- [ ] **Step 5 (ask): Install the plugin from the local marketplace.**
  - Run `claude plugin marketplace add <v2 worktree>`, then `claude plugin install meto@meto --scope project` in `<hellow worktree>`.
  - Write `<hellow worktree>/.claude/settings.local.json` with `env.METO_CLI` = the v2 `dist/cli/index.js` path, keeping any keys it has.
  - Check that `claude plugin list` shows `meto` loaded from the local path (the v2 worktree), not from GitHub.
  - Check that a new session there shows no marketplace error.
  - **(ask)** The `extraKnownMarketplaces.meto` choice from Step 4 holds here too: if the user left it out, keep it out of every `meto-v2` commit until release (`claude plugin install` may write it back into `settings.json`).
  - Check that a new session there prints the primer and the handoff, and that `@meto:developer` and `@meto:tester` read their existing memory. Ask each one: "what do you remember about this project?"
  - Check notes, answer in the follow-ups file, do not fix here: (a) does Claude Code load skills from the nested `ai/archive/meto-0.x/.claude/skills/` (the archived 0.x skills must not load)? (b) do `.claude/rules/*.md` files reach subagents such as `@meto:developer`?
- [ ] **Step 5b (ask): Retire the 0.x rule files and CLAUDE.md sections.** `migrate` never moves or edits them (R28); it lists them in its notes.
  - With the user's OK, on the `meto-v2` worktree only: `git mv` each `.claude/rules/*.md` that `migrate` noted as written for meto 0.x to `ai/archive/meto-0.x/.claude/rules/`.
  - Update each reference to `code-guidelines.md` that `migrate` noted (CLAUDE.md or a rule file) to `ai/workflows/code-standards.md`.
  - Remove the CLAUDE.md sections `migrate` listed as covered by the plugin.
  - Show the diff, then commit it on `meto-v2` (confirm the message with the user). hellow's `main` is untouched.
- [ ] **Step 6: The user runs the loop on one real small slice.**
  - Check that `meto status` runs from Claude's shell with no permission prompt (the allow list has `Bash(meto *)` and `PowerShell(meto *)`).
  - **(ask)** Confirm with the user that E6's only ready slice, `Lom_Slice-0267` (XS), is the one to build. Recheck with `meto status --json` first: if E6 has other ready slices now, ask again.
  - Run `/meto:cook {"epics":["E6"],"maxRounds":3,"dryRun":true}`, then `/meto:cook {"epics":["E6"],"maxRounds":3}`. A plain `/meto:cook` builds every ready epic (8 slices across 4 epics at the final review), so the acceptance run names E6 (R27).
  - When it finishes, no agent is running, and `meto status` shows the slice in `testing` or done with a score file. No agent ran `meto slice`; slices an agent thought were needed are in `followUps`.
- [ ] **Step 7: Record the result.** Write the findings into the follow-ups file (Plan 3 section): what broke, what felt wrong, what to change before release. After the user is done, remove the local marketplace with `claude plugin marketplace remove meto`, so the GitHub one can take its name later.
- [ ] **Step 8: Commit** the follow-ups update in the v2 worktree: `docs: hellow acceptance findings`.
