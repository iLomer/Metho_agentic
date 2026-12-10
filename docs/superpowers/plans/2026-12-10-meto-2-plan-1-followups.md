# Meto 2.0 — what Plan 1 left for Plans 2 and 3

Plan 1 (`2026-12-09-meto-2-core-cli.md`) is built on branch `v2` (b6f7966..21c8435). These items came out of its reviews and were deferred on purpose. Each later plan should read its section before it is written.

## Decisions Plan 1 made that later plans build on

- A slice with a missing or unknown `**Status:**` reads as `backlog` (never built automatically) and is reported in `problems`. `**Status:** done` outside `ai/slices/done/` reads as done, with a problem asking to move the file. `in progress` (with a space) is accepted as `in-progress`. Header keys accept `**Key:**` and `**Key**:`. (The plan said "read as todo"; that was overturned because a typo would have made `/meto:cook` start finished or in-flight work.)
- `parseDomainMap` skips template example rows whose name and owns cells are both placeholders (`*(…)*`).
- Slice ID reservations live in `<git common dir>/meto-slice-reserved.json`, so worktrees of one repo share them.
- `GIT_SSH_COMMAND=ssh -o BatchMode=yes` is set only when the user has no `GIT_SSH_COMMAND`, `GIT_SSH` or `core.sshCommand`.
- An existing `"meto@meto": false` in `enabledPlugins` is kept: `init` never changes a key, only adds missing ones.
- `meto-cli status --json` never echoes `problems` to stderr; they are in the JSON.

## Plan 2 (the plugin, `/meto:cook`)

Each item says which task closed it, or what is left.

- **Partly done:** Task 1 verified a local-path install (facts in `2026-12-10-plugin-facts.md`); the GitHub marketplace entry `init` writes has never run, left to Task 13. Verify `INSTALL_COMMANDS`, the `enabledPlugins` key and the `extraKnownMarketplaces` entry shape against a real install; `src/cli/plugin-ref.ts` is the one place to change them.
- **Done, Task 10.** `/meto:cook` should choose work from `ready` and `runTogether`, not from `epics[].state`.
- **Done, Task 2** (`models` in the status JSON). Unowned ready slices carry no model in `StatusJson`; cook reads the slice file, or `model` is added to the status object.
- **Done, Task 10**: cook reports `problems`; a slice with problems reads as `backlog` and is never built. Decide what cook does when `problems` is non-empty (refuse or warn).
- **Done, Task 2** (`null`). `inProgress[].agent` is dropped from the JSON when the slice has no `Agent:` line (`undefined`); emit `null` or document it.
- **Done, Task 3.** Strip a leading BOM before parsing slice files and `settings.json` (PowerShell 5.1 writes one).
- **Done, Task 3.** `readSlices` should turn an unreadable file or a non-ENOENT folder error into a `problems` line instead of throwing.
- **Done, Task 3** (cycles and unknown epics). The `## Epic Domains` heading match stays case-sensitive: `init` writes that heading. Report blocker cycles and slices whose `Epic:` names an epic missing from the domain map; `## Epic Domains` matching is case-sensitive.
- **Partly done, Task 3:** `status` lists testing slices by id and prints the run together line. Not done: per-epic counts (the epic list shows `e.state`); left to Plan 3, as no flow needs them now.
- **Done, Task 3** (the scan starts after the title line). The header scan includes the title line, so a title containing `**Status**: x` could set the status; skip the title line.

## Plan 3 (migrate, release)

- **Fixed in Plan 3.** `tsc` never cleans `dist/`: clean it in `prepublishOnly` (or `prebuild`) before any publish, or stale 0.x JS ships.
- **Fixed in Plan 3.** Node's DEP0190 warning prints on Windows on every 0.x passthrough (`shell: true` with an args array); build the command string instead.
- **Fixed in Plan 3.** `package.json` description and keywords still describe 0.x; consider raising `engines` to Node >= 20.
- `init` edge cases: `init -y` is rejected (no `-y` alias), `--name ""` is accepted, a second positional says "unknown option", invalid settings are listed under "Skipped (already there)", re-running `init` rewrites `settings.json` even when nothing was added, `init` with git missing exits 1 after writing everything, `status`/0.x checks look only at the current folder (not the git top level), `<command> --help` says "unknown option", `CLAUDE.md` gets two Stack headings.
- A non-array `permissions.allow` or non-object `enabledPlugins` in an existing `settings.json` is silently replaced; treat such files as invalid (alongside `migrate`'s settings work).
- `runLegacy` test should assert the spawned command and args; e2e should cover `slice` in a 0.x project and `repair`/`doctor` removal messages.
- An origin with no `main`/`HEAD` yet is reported as "origin not checked"; thin `--prefix` argument tests.
- On Windows a timed-out git child is killed but its grandchildren may linger.

## Hellow preview (10 Dec 2026)

A throwaway converter (not `migrate`) copied hellow's 0.x columns into v2 slice files in a scratch folder, and v2 `status` was run on the copy. hellow itself was only read. Result: 20 backlog, 8 todo (all ready, their dependencies resolve to done slices), 738 done, 6 epics read from the domain map. What it showed:

Plan 2 (`/meto:cook`, status), both **done, Task 2** (largest run-together set) and **Task 3** (unknown header keys are reported):
- `runTogether` is greedy in epic order. In hellow it returns only `E1`, though E1, E3, E5 and E6 are ready and E3, E5 and E6 do not overlap: one agent runs where three could. Pick the largest non-overlapping set of ready epics (6 epics is 64 subsets, so brute force is fine), and break ties by number of ready slices. The cause in hellow is E1 owning `src/lib/i18n/`, which contains every epic's i18n files; `migrate` or the user may want to narrow that, but cook should not depend on it.
- Unknown header keys are ignored silently: `**Blocked-by:**` (a dash) left a slice ready. Report header keys `status` does not know as a problem.

Plan 3 (`migrate`), from hellow's real data. Done in Tasks 4 to 6 (`parseColumnFile`, `planMigration`, `meto-cli migrate`) except where an item says otherwise:
- Two ID formats live side by side (`Lom_Slice-0573`: 587; `slice-140`: 170) plus suffixed ones (`Lom_Slice-0301b`, `slice-010a`) and IDs with spaces (`slice-017 follow-up 2`). File names must be slugified (spaces become `-`), and the title line must carry the same ID, or `status` reports "no title line". The prefix is per person (hellow has more than one person; `Lom_Slice` was adopted to stop merge conflicts from shared `slice-NNN` numbers), so `migrate` must not suggest the most common prefix: it lists the prefixes in use and asks each person to set their own.
- `Depends on` and `Needs` both become `Blocked by`; take the slice IDs out of them. Two open slices depend on things that are not slices (`the next iOS build (25) on TestFlight`, `` `NAME_BACK_ENABLED` turned on (Lom_Slice-0222) ``): keep the original text in the slice body so nothing is lost, and keep any ID found.
- `Epic:` is often prose: `E5 then E3`, `E5 (+E4 for the /my-data delete path)`, `E3 ... with E1 ... and E2 ...: a joint slice`, `none (the shared TextField is E1's ...)`. Take the first `E<n>` and keep the full text in the body; `none (...)` must become no epic, not the first `E<n>` in the parenthesis.
- The column files hold 20 group headings (`## One link per card (D131 ...) -- Lom_Slice-0589, then 0590`) with paragraphs of context between slices. Most name slices that are already done. For open slices, copy the group paragraph into each slice it names; drop it for done ones. Nothing in hellow's `tasks-in-progress.md` or `tasks-in-testing.md` at preview time.
- Group headings: **not copied, by design (Plan 3 or later)**. `migrate` notes each group heading that names open slices and leaves it in the archived column file; copying paragraphs into slices was judged more risk than value.
- The ID formats, slugified file names, `Depends on`/`Needs` and `Epic:` items above are **done** (Tasks 4 to 6, covered by the convert and plan tests; the per-person prefix is listed, never guessed).
- 738 done slices make about 22,750 lines; splitting them takes well under a second, so there is no reason to keep `tasks-done.md` as an archive instead.

## Plugin smoke (2026-12-10)

A headless run (`claude -p --plugin-dir plugin`, claude 2.1.341) in a scratch app, after Task 10. The plugin loads, `meto:*` skills and agents resolve, the shim works from Bash and PowerShell, spec to slices works, `/meto:cook` dry run and a real run work, and the developer and tester agents moved a slice from todo to done with a score file. It also found small defects. Task 12 fixed:

- F1: init and migrate now allow `Bash(meto *)` and `PowerShell(meto *)`.
- F2: cook's status reader prompt names the Bash tool and the one command `meto status --json`.
- F3: agents never invent a git identity; a missing identity is reported (`blocker` or `followUps`) and the work stays uncommitted.
- F4: agents and `meto-rubric` run one simple command per shell call.
- F6: `meto-cook-guide` says headless cook needs a trusted workspace or `--allowedTools`.

Noted, not defects:

- F5: user-invoked skills (grill, spec, slices, pr, retro) do not appear when you ask Claude which skills exist; they are slash commands.
- F7: `meto slice` prints "origin not checked" in a repo with no origin.
- F8: `meto status` on an empty board prints the 1.x-style prose "No slices yet..." and no counts line until slices exist.
- F9: `init` does not commit what it writes, so a project with no first commit has its init files untracked until someone commits them.
- F10: the orchestrating model's summary after cook can disagree with the workflow result; the Workflow tool result is the source of truth.

## Hellow acceptance (2026-12-10)

hellow migrated on branch `meto-v2` (worktree `<hellow worktree>`). The status matched the 0.x board: 20 backlog, 8 todo, 738 done. The plugin was installed from the local marketplace. Lom_Slice-0267 (E6, XS) went through `/meto:cook` to done with a conditional pass, after 5 runs and about $5 in total. Fixed on v2 along the way:

- **Cook trusted a retyped status** (`633a888`, `a458c56`). A haiku agent relays `meto status --json`, and it dropped every epic's `owns`, so the E6 agent was launched with "(none listed)". `meto status --json` now carries a `digest`. Cook recomputes it, asks again once with sonnet, and stops if the second copy fails too. The schema declares every field.
- **Archived 0.x code broke the project's lint** (`ac22f72`, `72f3907`). `meto.ts`, the tests, the `.d.ts` and `meto-swarm.js` went into `ai/archive/meto-0.x/`, `npm run lint` exited 1, and the tester failed the slice. Archived code files now get `.txt` added. A re-run fixes an existing archive and leaves links alone.

Open, for Plan 3:

- **Fixed in Plan 3.** **SessionStart output is cut to a ~2 KB preview** by Claude Code; the rest goes to a file. The primer survives because it comes first, but most of a 13.7 KB handoff never reaches the context. Cap the printed handoff at about 1.5 KB and point to the file for the rest.
- **Fixed in Plan 3.** **0.x rule files and CLAUDE.md reach subagents.** `meto:developer` saw the 0.x pickup protocol and the rule that XS/S slices self-validate; it followed its agent file, but only by luck. Step 5b, archiving the rules and trimming CLAUDE.md, is required, not optional. Migrate should archive `.claude/rules/agent-*.md` itself, or at least say plainly that agents will follow them.
- **Fixed in Plan 3.** **The migrate note on CLAUDE.md sections judges by heading.** hellow's 0.x sections held project rules the plugin doesn't cover: the Trello test plan, device checks, approvals and model routing. The note should say "read before removing: keep project rules".
- **Blocked commits are named after the epic** (`chore(E6): blocked`) instead of the slice ID: **Fixed in Plan 3.** One block made two commits: **Not a defect** (two launches with two different blockers).
- **Fixed in Plan 3.** **Agents never commit their memory or handoff edits.** Every cook run left a dirty tree: `.claude/agent-memory/**` and `ai/handoff/current.md`. A cook final sweep: **Not done: agents commit their own memory; the handoff is the session's file and is not swept**.
- **Fixed in Plan 3.** **In a headless run (`claude -p`), the cook lead started the workflow in the background and replied at once.** The session ended and killed the run partway through a slice. The cook skill should say: wait for the result in the same turn.
- **Fixed in Plan 3.** **The epic agent edited files before setting the slice to `in-progress`,** so the killed run left no trace on the board. Agents should set the status first.
- **Fixed in Plan 3.** **A headless cook needs `Workflow` in `--allowedTools`.** Otherwise the run stops with "Review dynamic workflow before running". Document it in the cook guide.
- **Fixed in Plan 3.** **A migrate re-run puts back `extraKnownMarketplaces.meto`** after the user removed it on purpose, and repeats the "Renamed agents" and "Install the plugin" notes.
- **Parked review nits from the fixes:**
  - The crash text from the second status call is lost.
  - No test covers a second reply that is valid JSON with the wrong shape.
  - An unreadable `<candidate>.txt` makes the archive skip to `-2` without a problem.
  - The link note reads oddly for a single file.
- **The tester memory still says it validates M/L slices** (0.x wording); `/meto:retro` should refresh it. Old score files cite `code-guidelines.md`, and a new score copied that wording.
- **Confirmed working:**
  - The primer and handoff reach the session.
  - Developer and tester agent memory carries over from 0.x.
  - Archived skills are not loaded.
  - Blocked paths stop cleanly, with a precise reason.
  - The tester runs the definition of done fresh and fails on lint.
  - Cook picked up half-done uncommitted work and finished it.
  - The lead read CLAUDE.md's working rules without being asked.
- **Not checked:** SessionStart on `clear` and `compact`, whether PreCompact stdout reaches the summary, and the PowerShell allow entry, since the runs were headless.
