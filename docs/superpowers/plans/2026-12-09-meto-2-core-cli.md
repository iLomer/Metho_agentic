# Meto 2.0 — Plan 1: slice files and the small CLI

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 0.x CLI with the 2.0 CLI — `init`, `status`, `slice` and the 0.x passthrough — built on one-file-per-slice project state, and delete the 0.x code it replaces.

**Architecture:** A `src/cli/slices/` module owns the project state: it parses slice files, the domain map, and computes the status object that both `meto-cli status` and (in Plan 2) the `/meto:cook` workflow read. Commands live in `src/cli/commands/`, one file each, with a pure core function (tested directly) and a thin `run*` wrapper for argv and printing. `index.ts` becomes a small dispatcher.

**Tech Stack:** TypeScript (ES2022, Node16 modules, strict), Node >= 18, vitest, `@clack/prompts`.

**Spec:** `docs/superpowers/specs/2026-12-09-meto-2-design.md`

**Plans that follow:** Plan 2 (the plugin: agents, skills, hooks, `/meto:cook`) consumes `StatusJson` from Task 3. Plan 3 (`migrate`, hellow acceptance, release) consumes the slice types from Task 1 and the legacy detection from Task 8.

## Global Constraints

- Work in the worktree `<v2 worktree>`, branch `v2`. Never touch `<0.x checkout>` (another branch with uncommitted work).
- Node `>=18.0.0`; no new runtime dependencies. Runtime deps after this plan: `@clack/prompts` only.
- `package.json` version `2.0.0-alpha.0` until the release in Plan 3. Nothing is published in this plan.
- Windows is first-class: working copies are CRLF (`core.autocrlf=true`); every parser splits on `/\r?\n/`; every path stored in data uses forward slashes; no `:` in file or folder names.
- Slice statuses, exactly: `backlog | todo | in-progress | testing | blocked`; a file under `ai/slices/done/` is `done` whatever its Status line says.
- Plugin reference, exactly: marketplace `meto`, plugin `meto`, GitHub repo `iLomer/Metho_agentic`; enabled as `meto@meto`.
- `init` never overwrites an existing file. The one exception is `.claude/settings.json`, which is merged: keys are added, never removed or changed.
- `init` never writes the `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` env entry (spec: no Agent Teams, agents never wait).
- `meto-cli status --json` prints only JSON on stdout, always; every notice goes to stderr.
- Integration tests spawn `dist/cli/index.js`: run `npm run build` before them. Use non-interactive flags in tests, never prompt timers.
- Commits: `<type>(<scope>): <description>`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A hand-edited slice file** (missing `Status:` line, unknown status like `Status: wip`, lower-case keys, `--` or `-` instead of `—` in the title, no title line) is reported in `problems` and never crashes `status`. Pinned in Task 1 and Task 3.
2. **CRLF slice and domain-map files** parse exactly like LF ones. Pinned in Task 1 and Task 2.
3. **`init` in an existing project** keeps the user's `settings.json` permissions, hooks and env, and refuses to touch a `settings.json` that is not valid JSON (reports it, writes everything else). Pinned in Task 6 and Task 7.
4. **`slice` offline, without `origin`, or outside a git repo** returns local-only IDs with a notice and never hangs (git calls time out at 20 s). Pinned in Task 5.
5. **`status --json` in a 0.x project** (passthrough) still emits clean JSON on stdout, with the migrate suggestion on stderr. Pinned in Task 8.

---

## File structure

```
src/cli/
  index.ts                 dispatcher (rewritten in Task 9)
  legacy.ts                0.x project detection, passthrough, removed-command messages
  plugin-ref.ts            marketplace/plugin constants and install commands
  git.ts                   runGit(args, cwd, timeoutMs) (exported, reused)
  stacks.ts                trimmed: descriptions, DoD, code standards lines, stack rule lines
  types.ts                 TechStack only
  scaffold/claude-settings.ts   buildSettings (rewritten)
  scaffold/stack-rules.ts       unchanged
  slices/
    types.ts               Slice, SliceStatus, Domain, StatusJson, EpicStatus
    parse.ts               parseSliceFile
    read.ts                readSlices
    domains.ts             parseDomainMap, pathsOverlap
    state.ts               buildStatus
  commands/
    status.ts              runStatus, formatStatus
    slice.ts               reserveSliceIds, runSlice
    init.ts                initProject, runInit
templates/                 2.0 project skeleton only (rewritten in Task 7)
tests/cli/slices/*.test.ts, tests/cli/commands/*.test.ts, tests/cli/legacy.test.ts,
tests/cli/settings.test.ts, tests/cli/e2e.test.ts
```

---

### Task 1: Slice file model and parser

**Files:**
- Create: `src/cli/slices/types.ts`, `src/cli/slices/parse.ts`
- Test: `tests/cli/slices/parse.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type SliceStatus = "backlog" | "todo" | "in-progress" | "testing" | "blocked" | "done";
  export const OPEN_STATUSES: readonly SliceStatus[]; // all but "done"
  export interface Slice {
    id: string; title: string; status: SliceStatus;
    epic: string | undefined; size: string | undefined; model: string | undefined;
    blockedBy: string[]; blocker: string | undefined; spec: string | undefined;
    agent: string | undefined;   // raw value of the **Agent:** line
    file: string;                // project-relative, forward slashes
  }
  export interface ParsedSlice { slice: Slice; problems: string[] }
  export function parseSliceFile(md: string, file: string, inDone: boolean): ParsedSlice;
  ```

- [ ] **Step 1: Write the failing tests** in `tests/cli/slices/parse.test.ts`:

```ts
const FULL = [
  "# Lom_Slice-0593 — A contact page opened over a card link loads its own lists",
  "**Status:** todo",
  "**Epic:** E5 | **Size:** S | **Model:** sonnet",
  "**Spec:** ai/specs/2026-12-09-one-link-per-card.md",
  "**Blocked by:** Lom_Slice-0589, Lom_Slice-0590",
  "**Agent:** meto:epic (E5) · started 2026-12-09T14:02",
  "", "## What to build", "Text.",
].join("\n");

it("reads every header field", () => {
  const { slice, problems } = parseSliceFile(FULL, "ai/slices/Lom_Slice-0593.md", false);
  expect(problems).toEqual([]);
  expect(slice).toEqual({
    id: "Lom_Slice-0593", title: "A contact page opened over a card link loads its own lists",
    status: "todo", epic: "E5", size: "S", model: "sonnet",
    spec: "ai/specs/2026-12-09-one-link-per-card.md",
    blockedBy: ["Lom_Slice-0589", "Lom_Slice-0590"], blocker: undefined,
    agent: "meto:epic (E5) · started 2026-12-09T14:02",
    file: "ai/slices/Lom_Slice-0593.md",
  });
});
it("parses CRLF like LF", () => { /* FULL with \r\n → same slice as above */ });
it("treats 'Blocked by: None' as no blockers", () => { /* blockedBy: [] */ });
it("accepts lower-case keys and -- or - in the title", () => { /* "# slice-001 -- T", "**status:** testing" → status testing, title "T" */ });
it("forces done for files in done/", () => { /* "**Status:** todo", inDone true → status "done", no problem */ });
it("reports a missing Status line and defaults to todo", () => {
  // problems: ["ai/slices/slice-002.md: no Status line, read as todo"]
});
it("reports an unknown status and defaults to todo", () => {
  // "**Status:** wip" → problems: ["ai/slices/slice-003.md: unknown status \"wip\", read as todo"]
});
it("takes the id from the file name and reports a header that disagrees", () => {
  // file ai/slices/slice-010.md, header "# slice-011 — X" → id "slice-010",
  // problems: ["ai/slices/slice-010.md: header says slice-011, file name says slice-010"]
});
it("reports a missing title line and uses the id as title", () => { /* title === id */ });
it("keeps Blocker only for blocked slices", () => { /* "**Status:** blocked", "**Blocker:** needs src/x.ts (E2)" → blocker set */ });
```

- [ ] **Step 2: Run** `npx vitest run tests/cli/slices/parse.test.ts` — expected: FAIL, module not found.

- [ ] **Step 3: Implement** `types.ts` as in Interfaces, and `parseSliceFile` in `parse.ts`. Header fields are `**Key:** value` pairs, several per line separated by ` | `; keys case-insensitive; only lines before the first `## ` heading are header lines. The id is the file name without `.md`. Title line: first line matching `/^#\s+(\S+)\s+(?:—|--|-)\s+(.+)$/`. `Blocked by` splits on `,`, trims, drops empties and `none` (any case).

- [ ] **Step 4: Run** the test file — expected: PASS.

- [ ] **Step 5: Commit** — `feat(slices): slice file model and parser`.

---

### Task 2: Reading slices from disk; the domain map

**Files:**
- Create: `src/cli/slices/read.ts`, `src/cli/slices/domains.ts`
- Test: `tests/cli/slices/read.test.ts`, `tests/cli/slices/domains.test.ts`

**Interfaces:**
- Consumes: `parseSliceFile`, `Slice` (Task 1).
- Produces:
  ```ts
  // read.ts
  export interface SliceSet { open: Slice[]; done: Slice[]; problems: string[] }
  export async function readSlices(root: string): Promise<SliceSet>;
  // domains.ts
  export interface Domain { id: string; name: string; owns: string[]; shared: string[] }
  export function parseDomainMap(md: string): Domain[];   // table order kept
  export function pathsOverlap(a: string, b: string): boolean;
  export function domainsOverlap(a: string[], b: string[]): boolean;
  ```

- [ ] **Step 1: Write the failing tests.**

`read.test.ts` (temp dir via `mkdtemp`):
- open slices come from `ai/slices/*.md`, done from `ai/slices/done/*.md`; files not ending in `.md` and `.gitkeep` are ignored; results sorted by id.
- a missing `ai/slices/` gives `{ open: [], done: [], problems: [] }`.
- the same id in `ai/slices/` and `ai/slices/done/` → `problems` contains `"slice-004 is in ai/slices/ and ai/slices/done/"`, and the open copy wins.
- `file` is `ai/slices/slice-001.md` (forward slashes) on every platform.

`domains.test.ts` — input is the 0.x table under `## Epic Domains`, columns `Epic ID | Epic Name | Owns | Shared With`:
- `| E3 | Share Engine | \`modules/hce-share/\`, \`src/features/share/\` | none |` → `{ id: "E3", name: "Share Engine", owns: ["modules/hce-share/", "src/features/share/"], shared: [] }`.
- un-backticked comma list in Owns is split on commas; template placeholder rows (`*(name)*`, `*(paths)*`) are skipped; the header and `|---|` rows are skipped; CRLF parses the same.
- Shared With keeps only backticked entries (`\`package.json\`` → `["package.json"]`; `E2` → `[]`).
- `pathsOverlap("src/a/", "src/a/b.ts") === true`, `pathsOverlap("src/a/", "src/ab/") === false`, `pathsOverlap("supabase/migrations/*_e3_*.sql", "supabase/migrations/20261008_e3_x.sql") === true`, `pathsOverlap("supabase/migrations/*_e3_*.sql", "supabase/migrations/*_e4_*.sql") === false`.

- [ ] **Step 2: Run** both test files — expected: FAIL.

- [ ] **Step 3: Implement.** `readSlices` reads both folders with `readdir` (missing folder → empty). `parseDomainMap` reads the `## Epic Domains` section up to the next `## ` heading. Port `normalize`, `globRegex`, `matchesPath`, `pathsOverlap` and `domainOverlap` (as `domainsOverlap`, returning a boolean) from `templates/.claude/skills/meto/hooks/meto.ts:122-177` unchanged in behaviour; that file is deleted in Task 9.

- [ ] **Step 4: Run** both test files — expected: PASS.

- [ ] **Step 5: Commit** — `feat(slices): read slice folders and the domain map`.

---

### Task 3: The status object

**Files:**
- Create: `src/cli/slices/state.ts`
- Modify: `src/cli/slices/types.ts` (add the types below)
- Test: `tests/cli/slices/state.test.ts`

**Interfaces:**
- Consumes: `SliceSet` (Task 2), `Domain`, `domainsOverlap` (Task 2).
- Produces (Plan 2's `/meto:cook` reads this exact shape from `meto-cli status --json`):
  ```ts
  export type EpicState = "complete" | "blocked" | "testing-ready" | "ready" | "idle" | "waiting";
  export interface EpicStatus {
    id: string; name: string; owns: string[]; state: EpicState;
    ready: string[]; inProgress: string[]; testing: string[]; blocked: string[]; waiting: string[];
    model: string;   // strongest of haiku < sonnet < opus < fable among its ready slices, else "none"
  }
  export interface StatusJson {
    version: 2;
    counts: Record<SliceStatus, number>;
    ready: string[];                                   // todo slices whose blockers are all done
    inProgress: { id: string; agent: string | undefined }[];
    blocked: { id: string; blocker: string }[];        // blocker "" when the line is missing
    epics: EpicStatus[];                               // domain-map order
    unowned: { ready: string[]; testing: string[] };   // no Epic line, or an epic not in the domain map
    runTogether: string[];                             // epic ids, see Step 3
    problems: string[];
  }
  export function buildStatus(set: SliceSet, domains: Domain[]): StatusJson;
  ```

- [ ] **Step 1: Write the failing tests** (build `SliceSet` and `Domain[]` literals inline):
  - `ready` holds a todo slice with no blockers and one whose blockers are all in `done`; a todo slice blocked by an open slice goes to its epic's `waiting`, not `ready`.
  - a `Blocked by` id that exists nowhere → `problems` contains `"slice-007 is blocked by slice-999, which does not exist"`, and slice-007 is not ready.
  - epic state precedence, one test per row: no open slices → `complete`; any `blocked` → `blocked`; no todo, no in-progress, some testing → `testing-ready`; some ready → `ready`; only backlog → `idle` (added in the Plan 2 final review); otherwise → `waiting`.
  - `model`: ready slices with `sonnet` and `opus` → `"opus"`; none with a Model line → `"none"`.
  - `unowned.ready` holds a ready slice with `epic: undefined` and one with `epic: "E9"` when E9 is not in the domain map.
  - `runTogether`: domains E1 owns `src/a/`, E2 owns `src/a/b.ts`, E3 owns `src/c/`, all with ready slices → `["E1", "E3"]`; an epic with ready slices and no owned paths is left out and `problems` contains `"E4 has ready slices but owns no paths in ai/swarm/domain-map.md"`.
  - `counts` counts every status including `done`; `blocked` lists `{ id, blocker }`; `inProgress` lists `{ id, agent }`.
  - Problems from the `SliceSet` are carried into `problems` first.

- [ ] **Step 2: Run** `npx vitest run tests/cli/slices/state.test.ts` — expected: FAIL.

- [ ] **Step 3: Implement `buildStatus`.** `runTogether`: walk epics in domain-map order, consider those with `ready.length > 0` and `owns.length > 0`, add each whose `owns` does not overlap (via `domainsOverlap`) any epic already added.

- [ ] **Step 4: Run** — expected: PASS.

- [ ] **Step 5: Commit** — `feat(slices): status object for the CLI and /meto:cook`.

---

### Task 4: `meto-cli status`

**Files:**
- Create: `src/cli/commands/status.ts`
- Test: `tests/cli/commands/status.test.ts`

**Interfaces:**
- Consumes: `readSlices`, `parseDomainMap`, `buildStatus`.
- Produces:
  ```ts
  export async function readStatus(root: string): Promise<StatusJson>;   // reads ai/slices and ai/swarm/domain-map.md (missing → no domains)
  export function formatStatus(status: StatusJson): string;              // human output, no colours
  export async function runStatus(args: string[], root: string): Promise<number>; // exit code
  ```

- [ ] **Step 1: Write the failing tests** against a temp project:
  - `runStatus(["--json"], root)` writes `JSON.stringify(status, null, 2)` to stdout and nothing else (spy on `process.stdout.write`); returns 0.
  - `formatStatus` output contains, for a project with one in-progress slice: `in progress  slice-003  meto:epic (E5) · started 2026-12-09T14:02`; for a blocked slice: `blocked      slice-004  needs src/x.ts (E2)`; a `counts` line like `backlog 1 · todo 2 · in progress 1 · testing 0 · blocked 1 · done 5`; one line per epic with its state; a `Problems:` section only when `problems` is non-empty.
  - with no `ai/slices/` at all, `runStatus([], root)` prints `No slices yet. Plan work with /meto:grill, /meto:spec and /meto:slices in Claude Code.` and returns 0.

- [ ] **Step 2: Run** — expected: FAIL.
- [ ] **Step 3: Implement** the three functions. `runStatus` returns 0 even when there are problems (status is a report, not a check).
- [ ] **Step 4: Run** — expected: PASS.
- [ ] **Step 5: Commit** — `feat(cli): status command reads slice files`.

---

### Task 5: `meto-cli slice` — reserving slice IDs

**Files:**
- Modify: `src/cli/git.ts` (export `runGit`, add a timeout)
- Create: `src/cli/commands/slice.ts`
- Test: `tests/cli/commands/slice.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // git.ts
  export function runGit(args: string[], cwd: string, timeoutMs?: number): Promise<string>; // default 20_000; rejects on non-zero exit or timeout
  // slice.ts
  export function highestSliceNumber(names: string[], prefix: string): { max: number; width: number };
  export function formatSliceId(n: number, width: number, prefix: string): string;
  export interface SliceSources {
    localNames(root: string): Promise<string[]>;            // ids from ai/slices/ and ai/slices/done/ file names
    remoteNames(root: string): Promise<string[] | undefined>; // undefined when origin can't be reached
    reserved(root: string, prefix: string): Promise<number>;   // last number reserved on this machine, 0 if none
    saveReserved(root: string, prefix: string, n: number): Promise<void>;
  }
  export async function reserveSliceIds(root: string, count: number, prefix: string, sources?: SliceSources):
    Promise<{ ids: string[]; checkedOrigin: boolean }>;
  export async function runSlice(args: string[], root: string): Promise<number>;
  ```

- [ ] **Step 1: Write the failing tests:**
  - `highestSliceNumber(["Lom_Slice-0589", "Lom_Slice-0593", "slice-120", "XLom_Slice-0999"], "Lom_Slice")` → `{ max: 593, width: 4 }` (a longer prefix that only ends in the prefix does not count).
  - `highestSliceNumber([], "slice")` → `{ max: 0, width: 3 }`; `highestSliceNumber([], "T")` → `{ max: 0, width: 4 }`.
  - `formatSliceId(594, 4, "Lom_Slice")` → `"Lom_Slice-0594"`.
  - `reserveSliceIds(root, 2, "Lom_Slice", fake)` with local max 593, remote max 595, reserved 0 → `ids: ["Lom_Slice-0596", "Lom_Slice-0597"]`, `checkedOrigin: true`, and `saveReserved` called with 597.
  - same with `remoteNames` returning `undefined` → local-only ids, `checkedOrigin: false`.
  - reserved 600 beats local and remote → next is 601.
  - `runSlice(["2", "--prefix", "T"], root)` in a fresh `git init` temp repo with no origin: stdout is exactly `T-0001, T-0002\n`; stderr says origin was not checked; `git config --get meto.slicePrefix` in that repo is now `T`; a second `runSlice(["1"], root)` prints `T-0003\n` (prefix and reservation remembered).
  - `runSlice(["1"], dirOutsideGit)` prints `slice-001\n` and returns 0.
  - `runSlice(["0"], root)` and `runSlice(["abc"], root)` return 1 with `count must be a whole number from 1 to 50` on stderr.

- [ ] **Step 2: Run** — expected: FAIL.
- [ ] **Step 3: Implement.** Default sources: `remoteNames` runs `git fetch --quiet origin`, then `git rev-parse --abbrev-ref origin/HEAD` (fallback `origin/main`), then `git ls-tree -r --name-only <ref> -- ai/slices`, taking file base names without `.md`; any failure → `undefined`. Reservations live in `<git dir>/meto-slice-reserved.json` as `{ "<prefix>": <n> }` (git dir from `git rev-parse --git-dir`; outside git, no reservation file). Prefix: `--prefix` (also saved with `git config meto.slicePrefix <P>`), else `git config --get meto.slicePrefix`, else `slice`. Count defaults to 1. IDs go to stdout as one comma-separated line; every notice goes to stderr.
- [ ] **Step 4: Run** — expected: PASS.
- [ ] **Step 5: Commit** — `feat(cli): slice command reserves IDs against local files and origin`.

---

### Task 6: Settings merge and the plugin reference

**Files:**
- Create: `src/cli/plugin-ref.ts`
- Modify: `src/cli/scaffold/claude-settings.ts` (replace `generateClaudeSettings` with `buildSettings`; keep `UNIVERSAL_ALLOWS` and `getStackSpecificAllows`)
- Test: `tests/cli/settings.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // plugin-ref.ts
  export const METO_MARKETPLACE = "meto";
  export const METO_PLUGIN = "meto";
  export const METO_REPO = "iLomer/Metho_agentic";
  export const METO_PLUGIN_ID = "meto@meto";
  export const INSTALL_COMMANDS: readonly string[] = [
    "claude plugin marketplace add iLomer/Metho_agentic",
    "claude plugin install meto@meto --scope project",
  ];
  // claude-settings.ts
  export class SettingsParseError extends Error {}
  export function buildSettings(stack: TechStack, existing?: string): string; // throws SettingsParseError on invalid JSON
  ```

- [ ] **Step 1: Write the failing tests:**
  - `JSON.parse(buildSettings("nodejs-cli"))` has `permissions.allow` containing `"Bash(npm run *)"`, `enabledPlugins` equal to `{ "meto@meto": true }`, `extraKnownMarketplaces.meto` equal to `{ source: { source: "github", repo: "iLomer/Metho_agentic" }, autoUpdate: true }`, and no `env` key.
  - merging into `{"permissions":{"allow":["Bash(make *)"]},"hooks":{"Stop":[]},"env":{"FOO":"1"},"enabledPlugins":{"other@x":true}}` keeps `Bash(make *)` first, adds the stack allows after it without duplicates, keeps `hooks` and `env` unchanged, and gives `enabledPlugins` `{ "other@x": true, "meto@meto": true }`.
  - an existing `extraKnownMarketplaces.meto` entry is kept as it is.
  - an existing `env.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` is kept (removal belongs to `migrate`, Plan 3); a fresh build never adds it.
  - `buildSettings("go", "{ not json")` throws `SettingsParseError`.
- [ ] **Step 2: Run** — expected: FAIL.
- [ ] **Step 3: Implement** both files. Output is `JSON.stringify(settings, null, 2) + "\n"`.
- [ ] **Step 4: Run** — expected: PASS.
- [ ] **Step 5: Commit** — `feat(cli): settings merge enables the meto plugin`.

---

### Task 7: `meto-cli init` and the 2.0 templates

**Files:**
- Create: `src/cli/commands/init.ts`
- Replace `templates/` contents with exactly:
  ```
  templates/CLAUDE.md                          # "# {{PROJECT_NAME}}\n\n## Stack\n{{TECH_STACK}}\n"
  templates/gitignore                          # unchanged 0.x content, written as .gitignore
  templates/ai/slices/done/.gitkeep
  templates/ai/specs/.gitkeep
  templates/ai/context/decisions.md            # 0.x file, "Never re-debate these." → "Settled decisions. A decision that changes one is a new entry that says which entry it amends."
  templates/ai/context/tech-stack.md           # unchanged
  templates/ai/handoff/current.md              # 0.x file plus the two lines below
  templates/ai/rubric/tester-rubric.md         # code-guidelines.md → code-standards.md; drop the "`meto-cli audit --rubric` re-runs them" sentence
  templates/ai/rubric/tester-calibration-log.md # "@meto-tester" → "meto:tester"
  templates/ai/swarm/domain-map.md             # header: "Which files each epic owns. /meto:cook runs epics together only when their paths don't overlap."; SWARM_AWARENESS mentions → "mark the slice blocked with a Blocker: line"; "Only @meto-pm writes" → "Edited with the user"
  templates/ai/workflows/definition-of-done.md # unchanged
  templates/ai/workflows/code-standards.md     # 0.x code-guidelines.md, "@meto-developer follows these while implementing. @meto-tester verifies them" → "Building agents follow these; the tester's code review checks against them"
  templates/ai/workflows/commit-conventions.md # tags: [dev-agent] [epic-agent] [tester-agent] [lead]
  ```
  Handoff template additions inside its comment block: `**Written:** <date and time> — true then; check branches, slices and PRs before acting on it.` and `Point to specs, slices, decisions and commits by path or hash instead of copying them.`
- Test: `tests/cli/commands/init.test.ts`

**Interfaces:**
- Consumes: `buildSettings`, `SettingsParseError`, `INSTALL_COMMANDS` (Task 6); `generateStackRules`, `STACK_RULES_PATH`; `getStackDescription`, `getDefinitionOfDone`, `getCodeGuidelines` from `stacks.ts`; `runGit` (Task 5).
- Produces:
  ```ts
  export interface InitOptions { name: string; stack: TechStack; customStack?: string }
  export interface InitResult { written: string[]; skipped: string[]; settings: "created" | "merged" | "invalid" }
  export async function initProject(dir: string, opts: InitOptions, templatesDir?: string): Promise<InitResult>;
  export async function runInit(args: string[], cwd: string): Promise<number>;
  // args: [dir] --name <n> --stack <preset|custom> --yes ; --yes takes defaults: name = folder name, stack = custom
  ```

- [ ] **Step 1: Write the failing tests:**
  - into an empty temp dir with `{ name: "demo", stack: "nodejs-cli" }`: `written` includes `CLAUDE.md`, `.gitignore`, `ai/context/decisions.md`, `ai/workflows/code-standards.md`, `ai/slices/done/.gitkeep`, `ai/specs/.gitkeep`, `.claude/settings.json`, `.claude/rules/stack.md`; `CLAUDE.md` starts with `# demo`; no file contains `{{PROJECT_NAME}}`; `ai/rubric/tester-rubric.md` still contains `{{SLICE_ID}}` (the tester fills it); `settings === "created"`; the dir is now a git repo with no commits.
  - into a dir with an existing `CLAUDE.md` and `ai/context/decisions.md`: both are byte-for-byte unchanged and listed in `skipped`.
  - an existing valid `.claude/settings.json` → `settings === "merged"` and its own keys survive (Task 6 covers the merge itself).
  - an existing `.claude/settings.json` of `{ not json` → file unchanged, `settings === "invalid"`, every other file still written.
  - `stack: "custom"` → no `.claude/rules/stack.md`.
  - no written file anywhere contains `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS`, `tasks-todo`, `@meto-` or `SWARM_AWARENESS` (grep the written tree).
  - `runInit(["--name", "demo", "--stack", "nodejs-cli", "--yes"], dir)` returns 0 and its stdout contains both `INSTALL_COMMANDS` lines and `/meto:grill`.
  - `runInit(["--stack", "cobol", "--yes"], dir)` returns 1 with the list of valid stacks on stderr.
- [ ] **Step 2: Run** — expected: FAIL.
- [ ] **Step 3: Implement.** Tokens: `PROJECT_NAME`, `TECH_STACK` (stack description), `DEFINITION_OF_DONE`, `CODE_GUIDELINES_STACK`; unknown tokens stay as they are. Templates are read from `templates/` at the package root (`new URL("../../../templates/", import.meta.url)` from `dist/cli/commands/init.js`), or `templatesDir` when given (tests pass the repo's `templates/`). Without `--yes`, missing name and stack are asked with `@clack/prompts` (`text`, `select` over the stack presets); cancelling returns 1. `git init` only when `dir` is not inside a work tree (`git rev-parse --is-inside-work-tree` fails); no commit.
- [ ] **Step 4: Run** — expected: PASS.
- [ ] **Step 5: Commit** — `feat(cli): init writes the 2.0 project skeleton`.

---

### Task 8: 0.x projects and removed commands

**Files:**
- Create: `src/cli/legacy.ts`
- Test: `tests/cli/legacy.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export async function isLegacyProject(root: string): Promise<boolean>; // ai/tasks/tasks-todo.md exists and ai/slices/ does not
  export const LEGACY_COMMANDS: readonly string[]; // ["status", "repair", "audit", "doctor", "ready", "compact", "daemon"]
  export const REMOVED_COMMANDS: Record<string, string>; // command → one-line replacement message
  export function legacyInvocation(args: string[], platform: NodeJS.Platform):
    { command: string; args: string[]; shell: boolean };
  export async function runLegacy(args: string[], spawnFn?: typeof import("node:child_process").spawn): Promise<number>;
  export const MIGRATE_HINT: string; // "meto: this is a meto 0.x project. Run `npx meto-cli migrate` to move it to 2.0."
  ```

- [ ] **Step 1: Write the failing tests:**
  - `isLegacyProject`: true with `ai/tasks/tasks-todo.md` and no `ai/slices/`; false when `ai/slices/` exists too; false in an empty dir.
  - `legacyInvocation(["status", "--json"], "linux")` → `{ command: "npx", args: ["--yes", "meto-cli@0", "status", "--json"], shell: false }`; on `"win32"` → `command: "npx.cmd"`, `shell: true`.
  - `runLegacy(["status", "--json"], fakeSpawn)` writes `MIGRATE_HINT` + `\n` to stderr only, calls the spawn with `stdio: "inherit"`, and resolves to the child's exit code (fake child emits `exit` 3 → 3).
  - `REMOVED_COMMANDS` has entries for `audit`, `repair`, `doctor`, `compact`, `ready`, `daemon`; `REMOVED_COMMANDS.ready` mentions `meto-cli status`; `REMOVED_COMMANDS.audit` mentions `meto-cli init`.
- [ ] **Step 2: Run** — expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — expected: PASS.
- [ ] **Step 5: Commit** — `feat(cli): hand 0.x projects to meto-cli@0`.

---

### Task 9: The dispatcher, removing 0.x code, end-to-end test

**Files:**
- Rewrite: `src/cli/index.ts`
- Modify: `src/cli/types.ts` (keep only `TechStack`), `src/cli/stacks.ts` (remove `getStarterEpics` and anything only it uses), `package.json`
- Delete: `src/daemon/`, `src/cli/{audit,repair,compact,board,init}/`, `src/cli/scaffold/mcp-config.ts`, `src/cli/{ai-generator,ai-parser,doctor,doctor-checks,github,supabase,interruption,preflight,prompts,renderer,scaffold,status,swarm,swarm-parser,swarm-state,tree}.ts`; `tests/mod/`, every `tests/cli/*.test.ts` and `tests/cli/{board,compact,scaffold}/` except `tests/cli/stacks.test.ts`, `tests/fixtures/`, `tests/helpers/`
- Test: `tests/cli/e2e.test.ts`, `tests/cli/stacks.test.ts` (trim to the kept functions)

**Interfaces:**
- Consumes: `runInit`, `runStatus`, `runSlice` (Tasks 4, 5, 7); `isLegacyProject`, `LEGACY_COMMANDS`, `REMOVED_COMMANDS`, `runLegacy`, `MIGRATE_HINT` (Task 8).
- Produces: the `meto-cli` binary. Dispatch order: `--help`/`-h`/no args → help; `--version`/`-v` → version; in a 0.x project, a command in `LEGACY_COMMANDS` → `runLegacy`, and `init` or `slice` → `MIGRATE_HINT` on stderr, exit 1; otherwise `init`/`status`/`slice`; a command in `REMOVED_COMMANDS` → its message on stderr, exit 1; anything else → `unknown command: <x>` and the help, exit 1. Help lists exactly `init`, `status [--json]`, `slice [count] [--prefix P]`. (`migrate` is added in Plan 3.)

- [ ] **Step 1: Write the failing e2e test** `tests/cli/e2e.test.ts` (spawns `node dist/cli/index.js`, temp dirs, no prompts):
  - `init --name demo --stack nodejs-cli --yes` in an empty dir exits 0 and creates `ai/slices/done/.gitkeep`.
  - after writing `ai/slices/slice-001.md` (status todo, no blockers), `status --json` exits 0, stdout parses as JSON with `version: 2` and `ready: ["slice-001"]`.
  - `slice 2 --prefix T` prints `T-0001, T-0002`.
  - `audit` exits 1 with `REMOVED_COMMANDS.audit` on stderr.
  - in a dir with only `ai/tasks/tasks-todo.md`, `init --yes` exits 1 with `MIGRATE_HINT` on stderr (the passthrough itself is not spawned in tests).
  - `--version` prints `2.0.0-alpha.0`.
- [ ] **Step 2: Run** `npm run build; npx vitest run tests/cli/e2e.test.ts` — expected: FAIL (old dispatcher).
- [ ] **Step 3: Rewrite `index.ts`, delete the listed files, trim `types.ts` and `stacks.ts`.** In `package.json`: version `2.0.0-alpha.0`; remove `@anthropic-ai/sdk`, `ws`, `@types/ws`; run `npm install` to update the lockfile.
- [ ] **Step 4: Verify the whole tree.** Run `npm run typecheck` — expected: exit 0. Run `npm run build; npx vitest run` — expected: all test files pass, and none of the deleted test files remain. Run `git grep -n -E "SWARM_AWARENESS|tasks-todo|AGENT_TEAMS" -- src templates` — expected: only `src/cli/legacy.ts` (the `tasks-todo` detection).
- [ ] **Step 5: Commit** — `feat(cli)!: meto-cli 2.0 dispatcher; remove the 0.x commands`, with a body listing the removed commands.

---

## Self-review notes

- Spec coverage (CLI part): `init` → Task 7; `status`/`--json` incl. agent and since-when, blockers, ready, run-together → Tasks 3–4; `slice` with origin and git-config prefix → Task 5; 0.x passthrough → Task 8; removed commands → Tasks 8–9; settings with `enabledPlugins` and `autoUpdate`, no Agent Teams → Tasks 6–7; slice format incl. `Spec`, `Blocker`, `Agent`, `Seams` (Seams is read by agents, not the CLI) → Task 1; domain map kept → Task 2; handoff template lines → Task 7. Out of this plan by design: the plugin (Plan 2), `migrate` and the hellow run (Plan 3).
- The plugin's real install strings (`INSTALL_COMMANDS`, `enabledPlugins` key, marketplace entry shape) are fixed here and must be verified against a real install in Plan 2 before release; `plugin-ref.ts` is the single place to change them.
