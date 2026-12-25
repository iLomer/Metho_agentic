# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [2.3.0] - 2026-12-24

### Added

- A local reader, off unless `METO_POLICY` names a policy file with a `reader` in its `## meto` section. `meto read` hands a reading chore to that reader and prints its answer, a draft, so Claude reads the answer instead of a long log or file. It starts the reader with no shell, passes input only with `--stdin`, and says to do the chore yourself when it can't help.
- `## Claude-only paths` in the definition of done: files `meto read` never hands to the reader, in that project or any project nested in it, matched without regard to case on Windows and macOS.
- A read guard: Claude's first read of a long log in a session is stopped with a pointer to `meto read`; the same read again goes through. Long reads are counted in the policy's `read-log`, never their content.
- `meto usage`: a month of reader calls, tokens, Claude's own long reads and weekly Claude use, by project and chore.
- `meto policy`: shows the settings meto read from the policy file.
- With a reader set, the session start, the agents and the cook guide tell Claude when to use `meto read`.

## [2.2.0] - 2026-12-19

### Added

- `meto doctor`: says in plain words what keeps a project's work from being tested, and how to fix it. It reports a missing Gate, a Gate that runs no tests, calls a script that does not exist, cannot fail or passes with zero tests, a missing tester rubric, handoff files no slice names, code committed for slices that still wait to be built, and broad permissions (also the mode that never asks). When it can't tell whether the Gate runs tests it says so in a note, which is not a problem. It writes nothing and exits 1 when it finds a problem. In a 0.x project it says to migrate; it no longer hands over to meto 0.x.
- `/meto:slices` takes a handoff file (`ai/HANDOFF-*.md`) and names it on each slice's `Spec` line. With the owner away it sends them the list and goes on; they can answer "stop".
- `meto move <slice> in-progress` warns when no meto agent is named: the slice is probably built by hand and still needs the tester.
- README: how to add meto to an existing project that has no tests.

### Changed

- `/meto:retro` brings at most 3 proposals in plain words, each with what happened, what it means for the owner and one concept. The exact edits are kept in `ai/retros/`. Claude starts it once per finished spec or epic, and the answer can come by message. Only a reply from the owner applies anything.
- `init` adds narrow permissions: named git commands and the stack's test, lint, type check and build commands. It no longer allows every git, npm script, `npx`, `node`, `python` or `rm` command. Rules a project already has stay; `meto doctor` lists the broad ones.
- `init` and `migrate` say to restart Claude Code after the plugin install: the plugin loads only in a new session.
- `init` and `migrate` print the Gate section to paste when the definition of done has none. The suggestion uses the project's package manager (npm, pnpm, yarn or bun; in a monorepo, the one at the top) and has the test command. The Gate `init` writes uses the same one. A Gate in a code fence, a numbered list or a checklist is read too, and `meto gate` skips lines that start with `#`.

## [2.1.1] - 2026-12-15

### Fixed

- `meto board --open` outside Herdr said to run `meto board`, which only works inside Claude Code. It now says no pane was opened and prints `npx meto-cli@<version> board` and the project folder, which work in any terminal.

## [2.1.0] - 2026-12-14

### Added

- `meto gate <slice>`: runs the Gate commands from the Definition of Done on the slice's last commit and writes `ai/rubric/<ID>-gate-<round>.md`. An existing project adds its `## Gate` section once; the command prints it when missing.
- `meto move <slice> <status>`: the only way agents change a slice's status. It commits the slice file, writes the History and moves finished slices to `ai/slices/done/`. `in-progress` back to `todo` takes `--reason`.
- A round limit: a slice gets 3 rounds, then `move` sends it to `blocked`. Round numbers never restart, so gate and score files (`<ID>-score-<round>.md`) keep their names.
- `meto board`: a live terminal board of the slices with columns, scrolling card details and a backlog toggle. Inside Herdr it opens in its own pane and labels the session. Quitting a board that `--open` started closes its pane and clears the label; the label shows once `$meto` is in Herdr's `[ui.sidebar.agents] rows`. The card view's key hint lists the scroll keys. Cards are rounded boxes with a status line and one row of gate and review badges per round (read from History, the round files and the 2.0 score file names); done cards are faded and the selected card has a violet border. It uses 24-bit colour when `COLORTERM` says so, the basic 16 colours otherwise, and `o` on the board opens the selected card's slice file. An opened card lists its files in a sidebar grouped by round with their verdicts (2.0 score files too), opens a gate or score file on a verdict badge and its Summary in a box, shows a slice file's What to build in a box (and its Blocker in a red Needs you box), its header as a key list with the real state, draws markdown without its marks, and shows a scrollbar on long files.
- `status` reports slices whose status and History disagree.

### Changed

- The tester, developer, epic agents, cook guide, `/meto:pr` and `/meto:retro` use `gate` and `move` and read the per-round files.
- Source and test files over 300 lines were split.

## [2.0.2] - 2026-12-10

### Changed

- `init` now tells a new user to describe the work to Claude, instead of pointing at `/meto:grill`.
- The `CLAUDE.md` that `init` writes has one `## Stack` heading, not two.
- `init` and `migrate` accept `-y` as a short form of `--yes` (the help lists it). `init` reports an empty project name and extra folder arguments as errors, and every command answers `--help`.
- `init` rewrites `.claude/settings.json` only when it has something to add. A `settings.json` with the wrong shape is reported and left alone.
- `init` in a folder without git (or where `git init` fails) still writes everything, warns, and exits 0.
- `status`, `slice` and the 0.x check find the project from a subfolder.
- The domain map that `init` writes says `/meto:slices` fills in the epics.

## [2.0.1] - 2026-12-10

### Changed

- Claude now picks the path for new work and says which in one line: a small, clear fix it does at once; work with open questions starts `meto:grill`; clear work in several pieces goes to `meto:slices`. It offers `/meto:cook` rather than starting it.
- `grill`, `spec` and `slices` can be started by Claude, not only typed. A grill goes on to the spec, and the spec goes on to slicing; slicing still asks you to approve the breakdown. `/meto:pr` and `/meto:retro` still run only when you ask.
- The session-start primer carries that rule, so about 800 bytes of the handoff are shown at session start (was about 1 KB).

## [2.0.0] - 2026-12-10

meto is now a Claude Code plugin plus a small CLI. The method lives in the plugin; your project keeps only its own state in `ai/`.

### Added

- The `meto` plugin, installed with `claude plugin marketplace add iLomer/Metho_agentic` and `claude plugin install meto@meto --scope project`
- Skills for the loop: `/meto:grill`, `/meto:spec`, `/meto:slices`, `/meto:pr` and `/meto:retro`, plus skills vendored from mattpocock/skills (MIT) and adapted to meto's files (see `plugin/VENDORED.md`)
- Agents: `meto:developer`, `meto:epic` and `meto:tester`. None of them waits for another; each commits its own work and its own memory folder
- `/meto:cook`: a workflow that builds the ready slices and runs the tester on every slice, round after round
- Hooks: at session start a short primer and the start of `ai/handoff/current.md`; before compaction, what to keep in the summary
- `meto-cli status`: the slice board (`--json` for scripts and for cook)
- `meto-cli slice`: reserves the next slice IDs, with a per-person prefix kept in `git config meto.slicePrefix`
- `meto-cli migrate`: moves a 0.x project to 2.0 (`--check` to preview, `--yes` to skip the question)

### Changed

- `meto-cli init` sets meto up in a new or existing folder, never overwrites files, and writes no AI-generated files. A stack now sets only permissions, the definition of done, code guidelines and stack rules
- Slices are files: one per slice in `ai/slices/`, finished ones in `ai/slices/done/`. Moving a slice is a one-word edit of its `Status:` line
- The board is `meto-cli status`
- Node.js 20 or newer is required

### Removed

- The 0.x commands `audit`, `repair`, `doctor`, `ready`, `compact` and `daemon`. In a 0.x project they still run meto 0.x until you migrate; otherwise each prints what to use instead
- The AI-generated project files that 0.x `init` wrote
- The meto mod (board pane, swarm band and guards) and the swarm, with its PM agent. `/meto:cook` replaces the swarm

### Upgrading from 0.x

Run `npx meto-cli@2.0.0 migrate --check`, then `migrate`, and read its notes. The README's "Upgrading from 0.x" section says what moves and what stays.

## [0.25.0] - 2026-11-26

### Added

- `meto-cli repair`: checks a project's meto files and repairs them. It includes what `audit --upgrade` did (now an alias) and adds swarm repairs: an agent and a `SWARM_AWARENESS.md` row for every epic in `epics.md`, a `complete` epic with open slices set back to `on-track`, agent domains taken from `domain-map.md`, missing board columns. `--check` writes nothing and exits 1 when something needs repair; `--swarm` does only the swarm part
- `/meto-swarm <request>`: `@meto-pm` slices the request into the board and assigns each slice to an epic before the agents build
- `/meto-swarm` serial lane: slices with `Epic: none`, or an epic outside the swarm table, are built by `@meto-developer` after the epic agents and tested separately
- `meto-cli status --json` lists those slices under `unowned`
- meto mod 0.5.0: in a swarm project it refuses a main-session edit inside an epic's domain; the `leadEdits` option relaxes this to `warn` or `allow`

### Changed

- `/meto-swarm` runs `meto-cli repair --swarm` before every round, so the swarm keeps working after the first backlog: new epics and new slices for finished epics are picked up without manual setup. With an older meto-cli that has no `repair`, the round says so and continues
- `meto-cli status` prints one line when `repair` has something to fix; `doctor` points to `repair` when checks fail
- Epic headings in `epics.md` may use a dash or a colon (`## E1 — Name`, `## E1: Name`) besides `--`
- `@meto-pm` instructions and the Swarm Mode section of `CLAUDE.md` describe the request-first flow

## [0.24.0] - 2026-11-14

### Added

- `/meto-swarm` workflow (`.claude/workflows/meto-swarm.js`, swarm mode): a script reads the swarm state, launches the epic agents that share no files, runs the tester per epic, and repeats; supports a dry run, an epic filter and a round limit
- `meto-cli status --json`: the swarm state as JSON, read by the workflow
- Model routing: an optional `Model` line per slice, a routing table in `CLAUDE.md`, and the mod (0.4.0) launches the developer or epic agent on that model
- `.claude/rules/stack.md`: stack rules scoped with `paths:`, loaded when an agent touches a matching file
- Skills: `meto-rubric` (tester scoring, with `code-review` on L slices) and `meto-swarm-guide` (swarm mode)
- `audit --upgrade` adds the skills, the workflow and the stack rules to existing projects; `audit` checks for the rubric skill and offers the stack rules

### Changed

- Developer, tester, epic and community agents default to `model: sonnet`; tester and PM can invoke skills
- `code-guidelines.md` points at the stack rules instead of repeating them

### Fixed

- `meto-cli status` now recognises the `testing-ready` epic status instead of showing it as `not-started`

### Removed

- `ai/workflows/swarm-workflow.md` and `ai/rubric/README.md`, replaced by the two skills

## [0.23.0] - 2026-11-13

### Added

- `meto-cli audit --upgrade`: brings an older scaffold's agents, `CLAUDE.md` sections, hooks, rubric and mod up to the current templates while keeping the project's own content (`--yes` skips the prompts)
- meto mod 0.3.0: role guard refuses a PM, tester or community agent's edit outside its own files

### Changed

- Templates rewritten for current Claude Code: about half the words, no context-budget rules, no repeated session checklists, no `NEVER DO` blocks
- Agents use `memory: project` (was the invalid `memory: false`), so Claude Code loads each agent's `MEMORY.md` by itself
- `.claude/settings.json` keeps its hooks in both modes and swarm mode now gets the permission allowlist
- `SessionStart` hook loads `ai/handoff/current.md` into new sessions; `PreCompact` hook steers the compaction summary
- Tester and community agents can write their own files (score files, board, drafts)
- Checks point at the stack's definition of done instead of hardcoded TypeScript commands
- `meto-cli audit` checks agents for `memory: project` and fixes older scaffolds in place
- `meto-cli compact` uses `claude-haiku-5-5`
- Context7 is an optional project MCP integration in `.mcp.json`

### Removed

- Writing MCP servers to `~/.claude/settings.json` (Claude Code never loaded them from there) and the Sequential Thinking MCP
- `ai/workflows/session-checkpoint.md`, `ai/handoff/README.md`, `ai/context/test-log.md`, and the audit check for the session checkpoint
- The undocumented `agents` key in swarm settings

## [0.7.0] - 2026-03-05

### Added

- Doctor command (`meto-cli doctor`) that checks methodology health of a Meto-scaffolded project
- 7 health checks: required files, context content, board format, epics content, agent definitions, WIP limit, orphan tasks
- Project root detection by walking up from current directory looking for `ai/tasks/`
- Scannable report with pass/warn/fail per check and summary line
- Exit code 1 when any check fails (0 for pass or warnings only)

## [0.6.0] - 2026-03-05

### Added

- 4 new stack presets: Python (FastAPI), Go, Vite + React, Flutter
- Each preset includes tailored tech-stack description, definition of done, and starter epics

## [0.4.0] - 2026-03-05

### Added

- AI-powered init: when Claude Code is detected, generates product vision, epics, and sliced backlog automatically
- User answers 5 questions instead of 10 when AI is available
- `--no-ai` flag to force static prompts even when Claude Code is installed
- AI generation with 90-second timeout and progress spinner
- Fallback to static prompts when AI generation fails (timeout, parse error, subprocess crash)
- Section-delimited AI output parsing with validation
- AI generation summary note showing what was generated
- Agent memory files scaffolded for PM, developer, and tester agents
- Agent Teams support with `.claude/settings.json` and file ownership boundaries

## [0.1.0] - 2026-03-04

### Added

- CLI scaffold command (`meto-cli init`) that bootstraps a structured project with methodology built in
- 10 interactive prompts collecting project brief (name, description, target users, tech stack, problem statement, success criteria, value proposition, out of scope, code conventions, output directory)
- 3 stack presets: Next.js + Supabase, React Native, Node.js CLI
- Custom stack option with free-text input
- Stack-aware Definition of Done generated per project
- Dry-run mode (`meto-cli init --dry-run`) to preview scaffold output without writing files
- Pre-flight checks: Node.js version validation (>= 18), git availability detection, write permission verification
- Git repository initialization with initial commit after scaffold
- SIGINT cleanup handler that removes partial scaffold on interruption
- Post-scaffold next steps guidance with conditional git init reminder
- Template rendering engine with token replacement (`{{TOKEN}}` format)
- File tree visualization for dry-run output
- `--help` and `--version` flags
