# meto 2.0 Plan 3: Rough Edges Before Publishing — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the rough edges the hellow acceptance found (daily use, release hygiene, migrate) so meto 2.0 can be published.

**Architecture:** Each fix is local: the SessionStart hook, the three agent files and the cook guide (plugin prose), `package.json` and the 0.x passthrough, and `migrate`'s plan and settings modules. The README and CHANGELOG are written last, so they describe the final behaviour.

**Tech Stack:** TypeScript (Node ESM), vitest, plain `.mjs` hooks, Markdown agent and skill files.

**Spec:** `docs/superpowers/specs/2026-12-09-meto-2-design.md`. Source list: the "Plan 3" and "Hellow acceptance" sections of `docs/superpowers/plans/2026-12-10-meto-2-plan-1-followups.md`.

## Global Constraints

- Worktree `<v2 worktree>`, branch `v2`. Never touch `<0.x checkout>` (another branch with uncommitted work) or any hellow folder.
- No new dependencies.
- Tests: `npm run build` then `npm test` (vitest; integration tests run against `dist/`). The full suite is green before every commit.
- Windows is the main platform: CRLF input, `npx.cmd`, paths with backslashes.
- User-facing text (notes, README, agent prose) is plain English: short sentences, no jargon, say what happens and what to do.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- The version stays `2.0.0-alpha.0` in this plan. Choosing the published version is a separate step with the user.

## Spec amendments (decided by the user after the hellow acceptance, 2026-12-10)

- Spec line 221 said `.claude/rules/agent-*.md` are the user's and stay, and that `community-manager-agent.md` is retired. hellow showed the opposite: those rule files carry 0.x's `<!-- agent: meto-` marker and taught 2.0 agents the 0.x protocol, and the community agent was in active use with nothing in 2.0 to replace it. Task 5 archives rule files with the marker, keeps the community agent and updates the spec line.

## Review Focus

- A handoff in Romanian (multi-byte letters such as `ț`) cut near the byte budget must not split a character. Test in Task 1.
- A handoff whose first line alone is longer than the budget must still print (cut) with the pointer line. Test in Task 1.
- A re-run where the user turned the plugin off (`"meto@meto": false`) must not turn it back on or re-add the marketplace. Test in Task 4.
- A rule file that mentions 0.x files but has no `<!-- agent: meto-` marker is the user's: it stays, with the old note. Test in Task 5.
- 0.x passthrough on Windows with arguments holding spaces and quotes must still reach meto 0.x intact once it is one command string. Test in Task 3.

---

### Task 1: SessionStart prints a handoff that fits

Claude Code shows about 2 KB of a SessionStart hook's output and moves the rest to a file the session never reads. hellow's 14 KB handoff lost everything after its first lines.

**Files:**
- Modify: `plugin/hooks/session-start.mjs`
- Test: `tests/plugin/hooks.test.ts`

**Interfaces:**
- Produces: the hook's stdout is at most `MAX_OUTPUT_BYTES = 1900` UTF-8 bytes in total (primer, header line, handoff and pointer line).

- [ ] **Step 1: Write the failing tests** (replace "caps the handoff at 200 lines", "does not truncate a handoff of exactly 200 lines" and "caps a huge single line by size")

```ts
it("keeps the whole output within 1900 bytes for a 15 KB handoff", () => {
  // handoff: 300 lines of "- line <n>: " + "x".repeat(40)
  expect(Buffer.byteLength(stdout, "utf8")).toBeLessThanOrEqual(1900);
});
it("cuts the handoff at a line boundary and ends with the pointer line", () => {
  // every printed handoff line is a whole line of the file; last line is POINTER
  expect(stdout.trimEnd().endsWith(POINTER)).toBe(true);
});
it("prints a short handoff whole, with no pointer line", () => { /* 5-line handoff, no POINTER in stdout */ });
it("cuts a first line longer than the budget without splitting a character", () => {
  // handoff: one line of "ț".repeat(3000)
  expect(Buffer.byteLength(stdout, "utf8")).toBeLessThanOrEqual(1900);
  expect(stdout).not.toContain("\uFFFD");
  expect(stdout.trimEnd().endsWith(POINTER)).toBe(true);
});
```

with `const POINTER = "… (cut to fit the session start; the rest is in ai/handoff/current.md: read it before acting on the handoff)";`

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run tests/plugin/hooks.test.ts`
Expected: the 1900-byte and pointer tests FAIL.

- [ ] **Step 3: Implement in `plugin/hooks/session-start.mjs`**

Replace `MAX_HANDOFF_LINES`, `MAX_HANDOFF_CHARS` and `TRUNCATED` with the byte budget: the handoff gets `1900` minus the bytes of everything else printed (primer, blank line, header line, pointer line, newlines). Keep whole lines while they fit. If not even the first line fits, cut it at the budget on a code-point boundary (iterate with `for (const ch of line)`). Add the pointer line only when something was cut. Change the last primer line to: `- Before the session ends, overwrite ai/handoff/current.md for the next session. Only its start is shown here (about 1 KB): put what matters most first.`

- [ ] **Step 4: Run the tests**

Run: `npm run build && npm test`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/hooks/session-start.mjs tests/plugin/hooks.test.ts
git commit -m "fix(plugin): fit the session-start handoff in Claude Code's 2 KB preview"
```

### Task 2: Agents name slices in commits, mark work first, commit their memory; headless cook guide

Found in hellow: the epic agent's blocked commit read `chore(E6): blocked` because `epic.md` uses `<ID>` for both the epic and the slice. A killed run left no trace because the agent edited files before setting `in-progress`. Every run left `.claude/agent-memory/` dirty because agents write memory after their last commit. A headless lead started the workflow in the background and exited.

**Files:**
- Modify: `plugin/agents/epic.md`, `plugin/agents/developer.md`, `plugin/agents/tester.md`, `plugin/skills/meto-cook-guide/SKILL.md`
- Test: `tests/plugin/structure.test.ts`

**Interfaces:**
- Produces: in `epic.md` the epic id placeholder is `<epic ID>` and the slice id placeholder is `<slice ID>`; no bare `<ID>` is left in that file. `developer.md` and `tester.md` keep `<ID>` for the slice.

- [ ] **Step 1: Write the failing tests** in `tests/plugin/structure.test.ts`

```ts
it("epic separates the epic ID from the slice ID", () => {
  const t = agentText("epic");
  expect(t).not.toMatch(/<ID>/);
  expect(t).toContain("chore(<slice ID>): <status>");
  expect(t).toContain("chore(<slice ID>): record commits");
  expect(t).toContain(".claude/agent-memory/meto-epic-<epic ID>/MEMORY.md");
});
it("developer and epic set in-progress before editing any other file", () => {
  for (const n of ["developer", "epic"]) expect(agentText(n), n).toMatch(/1\. Before you edit any other file for this slice, write `\*\*Status:\*\* in-progress`/);
});
it("each agent commits its memory folder alone after writing it", () => {
  expect(agentText("developer")).toContain('git commit -m "chore(meto-developer): memory" -- .claude/agent-memory/meto-developer/');
  expect(agentText("tester")).toContain('git commit -m "chore(meto-tester): memory" -- .claude/agent-memory/meto-tester/');
  expect(agentText("epic")).toContain('git commit -m "chore(meto-epic-<epic ID>): memory" -- .claude/agent-memory/meto-epic-<epic ID>/');
});
it("the cook guide covers headless runs: Workflow allowed and wait for the result", () => {
  const g = skillText("meto-cook-guide");
  expect(g).toContain("--allowedTools");
  expect(g).toMatch(/`Workflow`/);
  expect(g).toContain("--append-system-prompt");
});
```

(Use or add small `agentText` / `skillText` readers; `agentText` already exists in the file.)

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/plugin/structure.test.ts`
Expected: the four new tests FAIL.

- [ ] **Step 3: Edit the agent files**

- `epic.md`: every `<ID>` that means the epic becomes `<epic ID>` (launch, memory path, `meto:epic (<epic ID>)`); every one that means the slice becomes `<slice ID>` (commit messages, `Commits:` notes, examples).
- `developer.md` and `epic.md`, step 1 of "Per slice" starts: `1. Before you edit any other file for this slice, write `**Status:** in-progress` …` (rest of the step unchanged).
- All three memory paragraphs: after "append what you learned … to that file", add: then commit that folder alone, `git add .claude/agent-memory/<folder>/`, then `git commit -m "chore(<folder>): memory" -- .claude/agent-memory/<folder>/` (one simple command each), with `<folder>` written out (`meto-developer`, `meto-tester`, `meto-epic-<epic ID>`). Skip the commit when git has no identity (the identity rule already in each file), and when nothing changed in the folder.

- [ ] **Step 4: Edit `plugin/skills/meto-cook-guide/SKILL.md`**

Extend the existing headless paragraph (line 12) into a short "Headless runs (`claude -p`)" section: `--allowedTools` must include `Workflow` (without it the run stops at "Review dynamic workflow before running") and `Bash(meto *)`, plus the tools the agents use, unless the workspace is trusted; put `--` before the prompt, because `--allowedTools` takes several values and swallows a prompt that follows it; and pass `--append-system-prompt "Run /meto:cook and wait for the workflow's result in this turn; do not reply before it returns."`, because a lead that replies first ends the session and kills the run. Give one example command.

- [ ] **Step 5: Run the tests**

Run: `npm run build && npm test`
Expected: all PASS (the "contains no 0.x terms" and backticked-path tests too).

- [ ] **Step 6: Commit**

```bash
git add plugin/agents plugin/skills/meto-cook-guide/SKILL.md tests/plugin/structure.test.ts
git commit -m "fix(plugin): slice IDs in epic commits, in-progress first, agents commit their memory, headless cook notes"
```

### Task 3: Release hygiene: clean build, package fields, no DEP0190

**Files:**
- Modify: `package.json`, `src/cli/legacy.ts`
- Test: `tests/cli/legacy.test.ts`, Create: `tests/cli/package.test.ts`

**Interfaces:**
- Produces: `legacyInvocation(args, platform)` keeps its signature. On `win32` it returns `{ command: "npx.cmd --yes meto-cli@0 <escaped args joined by single spaces>", args: [], shell: true }`; on other platforms it is unchanged.

- [ ] **Step 1: Write the failing tests**

`tests/cli/package.test.ts`:
```ts
it("cleans dist before every build", () => {
  expect(pkg.scripts.prebuild).toBe(`node -e "require('fs').rmSync('dist',{recursive:true,force:true})"`);
});
it("requires Node 20 or newer", () => expect(pkg.engines.node).toBe(">=20"));
it("describes 2.0, not the 0.x scaffolder", () => {
  expect(pkg.description).toBe("meto: a Claude Code plugin and a small CLI for building software in slices (grill, spec, slices, cook, pr, retro)");
  expect(pkg.keywords).toEqual(["meto", "claude-code", "claude-code-plugin", "agents", "slices", "tdd", "cli"]);
});
```

`tests/cli/legacy.test.ts` (replace "uses npx.cmd with a shell on win32" and "escapes risky args for cmd.exe on win32"):
```ts
it("passes one command string and no args array on win32 (no DEP0190)", () => {
  const inv = legacyInvocation(["status", "--name", 'a "b" c'], "win32");
  expect(inv.args).toEqual([]);
  expect(inv.shell).toBe(true);
  expect(inv.command).toBe('npx.cmd --yes meto-cli@0 status --name ^"a \\^"b\\^" c^"');
});
it("runLegacy spawns exactly the invocation", async () => {
  // with the fake spawnFn: calls[0] equals [inv.command, inv.args, { stdio: "inherit", shell: inv.shell }]
});
```

(Check the expected escaped string against the current `escapeForCmd` output for that arg before fixing it in the test.)

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/cli/package.test.ts tests/cli/legacy.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `package.json`: add `prebuild`, set `engines.node`, `description` and `keywords` to the exact values above.
- `src/cli/legacy.ts`: on win32, join `npx.cmd`, `--yes`, `meto-cli@0` and the escaped args into one string and return `args: []`. Update the comment above `escapeForCmd` (Node now gets one string; cmd.exe still parses it the same way).

- [ ] **Step 4: Run the tests, and check the build cleans**

Run: `node -e "require('fs').writeFileSync('dist/stale.js','')" && npm run build && node -e "process.exit(require('fs').existsSync('dist/stale.js')?1:0)" && npm test`
Expected: exit 0, all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add package.json src/cli/legacy.ts tests/cli/legacy.test.ts tests/cli/package.test.ts
git commit -m "chore: clean dist before build, 2.0 package fields, one command string for the 0.x passthrough"
```

### Task 4: migrate re-runs leave the user's settings and skip the first-run notes

Found in hellow: a re-run put back `extraKnownMarketplaces.meto` the user had removed, and printed "Renamed agents" and "Install the plugin" again.

**Files:**
- Modify: `src/cli/migrate/settings.ts`, `src/cli/migrate/plan.ts`
- Test: `tests/cli/migrate/settings.test.ts`, `tests/cli/migrate/plan.test.ts`

**Interfaces:**
- Consumes: `METO_PLUGIN_ID` from `src/cli/plugin-ref.ts`.
- Produces: `migrateSettings(existing)` adds nothing (no permissions, no plugin, no marketplace) when `enabledPlugins` already has the key `meto@meto`, whatever its value. It still removes 0.x hooks and the agent-teams env entry.

- [ ] **Step 1: Write the failing tests**

```ts
// settings.test.ts
it("adds nothing back when the meto plugin key is already there", () => {
  const { content, changes } = migrateSettings(JSON.stringify({ enabledPlugins: { "meto@meto": true } }));
  expect(changes).toEqual([]);
  expect(JSON.parse(content)).toEqual({ enabledPlugins: { "meto@meto": true } });
});
it("does not turn the plugin back on when the user turned it off", () => {
  const { content } = migrateSettings(JSON.stringify({ enabledPlugins: { "meto@meto": false } }));
  expect(JSON.parse(content).enabledPlugins["meto@meto"]).toBe(false);
  expect(JSON.parse(content).extraKnownMarketplaces).toBeUndefined();
});
it("still removes 0.x hooks when the plugin is already enabled", () => { /* 0.x SessionStart hook + meto@meto → hook gone, one change */ });

// plan.test.ts
it("a re-run with only archive fixes left skips the rename and install notes", async () => {
  // migrated project: ai/slices/ exists, no ai/tasks/ column files, an archived ai/archive/meto-0.x/.claude/workflows/meto-swarm.js
  // plan.moves has the .txt move; notes contain neither "Renamed agents and commands:" nor "Install the plugin:"
});
it("a first migrate still prints the rename and install notes", async () => { /* 0.x project → both notes present */ });
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/cli/migrate`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

- `settings.ts`: if `isObject(settings.enabledPlugins) && METO_PLUGIN_ID in settings.enabledPlugins`, skip `addMetoPermissions` and `addMetoPlugin`.
- `plan.ts`: push the "Renamed agents and commands:" and "Install the plugin:" notes only when the plan writes a slice file or moves a file from `ai/tasks/` (a first migrate), instead of whenever `nothingToDo` is false.

- [ ] **Step 4: Run the tests**

Run: `npm run build && npm test`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add src/cli/migrate tests/cli/migrate
git commit -m "fix(migrate): a re-run keeps the user's plugin settings and skips first-run notes"
```

### Task 5: migrate archives 0.x rule files, keeps the community agent, and says what to check

Found in hellow: 0.x rule files reached 2.0 agents; the community agent in daily use was archived; project rules inside archived agent files and in CLAUDE.md sections were nearly lost; gitleaks reported a known false positive again because its fingerprint holds the old path.

**Files:**
- Modify: `src/cli/migrate/plan.ts`, `docs/superpowers/specs/2026-12-09-meto-2-design.md` (line 221)
- Test: `tests/cli/migrate/plan.test.ts`

**Interfaces:**
- Consumes: `archiveTarget`, `ARCHIVE`, `OLD_RULE_MARKERS` in `plan.ts`.

- [ ] **Step 1: Write the failing tests** in `tests/cli/migrate/plan.test.ts`

```ts
it("archives .claude/rules files that carry the 0.x agent marker", async () => {
  // .claude/rules/agent-developer.md starting "<!-- agent: meto-developer -->"
  // moves contain { from: ".claude/rules/agent-developer.md", to: "ai/archive/meto-0.x/.claude/rules/agent-developer.md" }
  // and no "written for meto 0.x" note for it
});
it("keeps a rule file without the marker and notes its 0.x mentions", async () => {
  // .claude/rules/team.md mentioning tasks-todo.md → not moved; the existing "written for meto 0.x" note
});
it("keeps the community agent and notes its 0.x references", async () => {
  // .claude/agents/community-manager-agent.md mentioning ai/tasks/ and @meto-pm → not moved;
  // note: ".claude/agents/community-manager-agent.md: kept (meto 2.0 has no community agent). It still mentions meto 0.x files or agents (ai/tasks/, @meto-pm): update them."
});
it("says archived agent and rule files may hold project rules", async () => {
  // any archived agent or rule file → note ARCHIVED_RULES_NOTE (below), once
});
it("asks to read CLAUDE.md sections before removing them", async () => {
  // notes contain CLAUDE_MD_NOTE (below) followed by the headings
});
it("warns when a gitleaks ignore file names ai/tasks/ files", async () => {
  // .github/gitleaksignore containing "abc:ai/tasks/tasks-done.md:generic-api-key:46" → GITLEAKS note naming that file
});
```

Exact note texts:
- `ARCHIVED_RULES_NOTE`: `Archived agent and rule files may hold rules you added for this project (build commands, things never to do). meto 2.0 agents read CLAUDE.md and .claude/rules/, not the archive: copy what you still need into a rule file such as .claude/rules/project.md.`
- `CLAUDE_MD_NOTE`: `CLAUDE.md sections meto 0.x wrote. The plugin covers meto's part; read each section before removing it and keep any project rules in it (or move them to .claude/rules/):`
- Gitleaks note: `<file>: names files under ai/tasks/, which migrate moves. gitleaks fingerprints include the path, so findings ignored there will be reported again from ai/slices/. Run gitleaks after migrating and add the new fingerprints.`

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/cli/migrate/plan.test.ts`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement in `src/cli/migrate/plan.ts`**

- Take `.claude/agents/community-manager-agent.md` out of `RETIRED_BEFORE_EPIC_AGENTS`. When it exists and contains `ai/tasks/` or any of `OLD_RULE_MARKERS`, add the community note.
- In `planMoves`, after the retired lists, archive each `.claude/rules/*.md` whose text contains `<!-- agent: meto-` (sorted, through `archiveTarget`). `ruleNotes` skips files being archived.
- Add `ARCHIVED_RULES_NOTE` once when the moves archive any `.claude/agents/` or `.claude/rules/` file.
- Replace the CLAUDE.md heading note with `CLAUDE_MD_NOTE`.
- Check `.gitleaksignore`, `.github/gitleaksignore` and `.github/.gitleaksignore`; for each that exists and contains `ai/tasks/`, add the gitleaks note when the plan moves a file from `ai/tasks/`.

- [ ] **Step 4: Amend the spec**

In spec line 221 ("Retired, moved to …"): remove `community-manager` from the retired agents and add `.claude/rules/*.md` files with the `<!-- agent: meto-` marker; in "Agent and skill files the user wrote themselves …" replace `.claude/rules/agent-*.md` with `the community agent, and rule files without the 0.x marker`. Add one sentence: `(Changed after the hellow acceptance, 2026-12-10.)`

- [ ] **Step 5: Run the tests**

Run: `npm run build && npm test`
Expected: all PASS (existing migrate tests that expected the community agent to move are updated to the new rule, not deleted).

- [ ] **Step 6: Commit**

```bash
git add src/cli/migrate tests/cli/migrate docs/superpowers/specs/2026-12-09-meto-2-design.md
git commit -m "fix(migrate): archive 0.x rule files, keep the community agent, point at project rules and gitleaks"
```

### Task 6: README and CHANGELOG for 2.0

The README still documents 0.x (`init` stacks, `audit`, `repair`, swarm, mods). npm and GitHub show it.

**Files:**
- Modify: `README.md` (rewrite), `CHANGELOG.md` (new top entry), `docs/superpowers/plans/2026-12-10-meto-2-plan-1-followups.md` (mark what this plan fixed)
- Create: `tests/docs.test.ts`

**Interfaces:**
- Consumes: `INSTALL_COMMANDS` (`src/cli/plugin-ref.ts`), the CLI help text (`node dist/cli/index.js --help`), the spec, `plugin/VENDORED.md`, the cook guide.

- [ ] **Step 1: Write the failing tests** in `tests/docs.test.ts`

```ts
it("README shows the plugin install commands", () => { for (const c of INSTALL_COMMANDS) expect(readme).toContain(c); });
it("README names every CLI command", () => { for (const c of ["init", "status", "slice", "migrate"]) expect(readme).toMatch(new RegExp(`meto-cli(@\\S+)? ${c}`)); });
it("README pins npx to the package version", () => {
  for (const m of readme.matchAll(/npx meto-cli@(\S+)/g)) expect(m[1]).toBe(pkg.version);
});
it("README has no 0.x commands", () => {
  for (const t of ["meto-cli audit", "meto-cli repair", "/meto-swarm", "@meto-pm", "tasks-todo.md"]) expect(readme).not.toContain(t);
});
it("CHANGELOG starts with the package version", () => {
  expect(changelog).toMatch(new RegExp(`## \\[${pkg.version.replace(/\./g, "\\.")}\\] - \\d{4}-\\d{2}-\\d{2}`));
  expect(changelog.indexOf(`## [${pkg.version}]`)).toBeLessThan(changelog.indexOf("## [0.25.0]"));
});
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/docs.test.ts`
Expected: FAIL.

- [ ] **Step 3: Write `README.md`**

Sections, in order: what meto is (two short paragraphs: a Claude Code plugin plus a small CLI; plan with grill, spec and slices, build with cook, ship with pr, learn with retro); Requirements (Claude Code, Node 20+, git); Install (the two `INSTALL_COMMANDS`, then `npx meto-cli@<version> init` in the project); The loop (one line per skill: `/meto:grill`, `/meto:spec`, `/meto:slices`, `/meto:cook`, `/meto:pr`, `/meto:retro`); Slices (one file each in `ai/slices/`, done ones in `ai/slices/done/`; the header lines Status, Epic, Size, Model, Blocked by, Agent, Seams, Blocker; the per-person prefix `git config meto.slicePrefix <yours>`); Cook (epics that can run together, the tester on every slice, headless runs: point at the cook guide's section); Agents (`meto:developer`, `meto:epic`, `meto:tester`) and memory (`.claude/agent-memory/`, the handoff and its ~1 KB preview); CLI reference (the four commands from `--help`, with their options); Upgrading from 0.x (`npx meto-cli@<version> migrate --check`, then `migrate`; what moves to `ai/archive/meto-0.x/`, what stays, and to read the notes: rule files, CLAUDE.md sections, gitleaks); Credits (vendored skills from mattpocock/skills, MIT, see `plugin/VENDORED.md`; `/meto:pr` credit as in its skill); License (MIT). Aim for 150 to 220 lines.

- [ ] **Step 4: Write the CHANGELOG entry** at the top, `## [2.0.0-alpha.0] - 2026-12-10`, with Added (the plugin: skills, agents, cook, hooks; `init`, `status`, `slice`, `migrate`), Changed (slices are files; the board is `meto status`), Removed (the 0.x commands `audit`, `repair`, `doctor`, `ready`, `compact`, `daemon`, the stacks, mods and swarm), and an "Upgrading from 0.x" line pointing at the README.

- [ ] **Step 5: Mark the followups doc**

In `2026-12-10-meto-2-plan-1-followups.md`, under "Open, for Plan 3", mark each item fixed by Tasks 1 to 5 with **Fixed in Plan 3**; mark "one block made two commits" as **Not a defect** (two launches with two different blockers); mark the cook final sweep as **Not done: agents commit their own memory; the handoff is the session's file and is not swept**.

- [ ] **Step 6: Run the tests**

Run: `npm run build && npm test`
Expected: all PASS.

- [ ] **Step 7: Commit**

```bash
git add README.md CHANGELOG.md tests/docs.test.ts docs/superpowers/plans/2026-12-10-meto-2-plan-1-followups.md
git commit -m "docs: README and CHANGELOG for meto 2.0"
```
