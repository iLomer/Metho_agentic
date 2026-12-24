# meto

meto is a Claude Code plugin plus a small command-line tool. The plugin holds the method: skills, agents, a build workflow and two hooks. The CLI (`meto-cli`) sets a project up, shows its slices, runs the gate, checks the setup, moves slices and draws a live board, and moves meto 0.x projects to 2.x.

You plan with `/meto:grill`, `/meto:spec` and `/meto:slices`. You build with `/meto:cook`, which runs a tester on every slice. You ship with `/meto:pr` and learn with `/meto:retro`, which improves the files the agents read next time. Your project keeps only its own state, in `ai/`. meto never upgrades those files.

This is meto 2.2. The commands below name the version, so `npx` runs 2.2 and not an older copy it has cached. Coming from meto 0.x? See [Upgrading from 0.x](#upgrading-from-0x).

## Requirements

- [Claude Code](https://claude.com/claude-code)
- Node.js 20 or newer
- git
- The GitHub CLI (`gh`), only for `/meto:pr`

## Install

Run these two commands in your project folder, once per clone. Every person on the team runs them:

```bash
claude plugin marketplace add iLomer/Metho_agentic
claude plugin install meto@meto --scope project
```

Restart Claude Code after this if it is open: the plugin loads only in a new session.

Then set meto up in the project, once:

```bash
npx meto-cli@2.2.0 init
```

`init` asks for the project name and the stack. It writes `CLAUDE.md`, the `ai/` folder, `.gitignore`, `.claude/settings.json` (permissions, the plugin and its marketplace with auto-update) and, for a known stack, `.claude/rules/stack.md`. It never overwrites a file you have; `settings.json` is merged. It runs `git init` when the folder is not a repository yet, and it never commits. Commit what it wrote yourself.

The permissions `init` adds are narrow: git commands that only read, add or commit, and the stack's own test, lint, type check and build commands. None of them is a push, a delete or a free choice of package. They are not a sandbox: tests and builds run the code the agents write. Agents ask for the rest, or stop and say what they need when nobody can answer. Add an exact command to `.claude/settings.json` when your project needs it. File edits are allowed, because the agents write the code.

Then open Claude Code in the folder and describe the work you want done.

## Adding meto to an existing project

This works for a project with no tests too.

1. Make a branch. If the project has meto 0.x (an `ai/tasks/` folder), run `migrate` first: see [Upgrading from 0.x](#upgrading-from-0x).
2. Run `npx meto-cli@2.2.0 init`. It adds what is missing and keeps every file you have.
3. Run `npx meto-cli@2.2.0 doctor`. It lists what still keeps the work from being tested, and how to fix each point.
4. If it says there is no `## Gate` section, paste the one it prints into `ai/workflows/definition-of-done.md`. Keep the test command in it even when the project has no tests yet. Leave out a command that already fails today, and make fixing it its own slice.
5. Commit this on its own. A slice that edits the definition of done fails its gate, so the Gate has to be there first.
6. Install the plugin (above), then restart Claude Code. The plugin loads only in a new session: in the old one `/meto:cook` fails, and building slices by hand instead skips the tester.
7. Make this the first slice: "Add a test runner and a first test". Pick a function that only calculates something, and take the expected result from the rule it follows, not from what the code returns today.

## The loop

- `/meto:grill`: an interview about your plan, in rounds of numbered questions, each with a recommended answer. Terms go to `ai/context/glossary.md` and decisions to `ai/context/decisions.md` as they settle.
- `/meto:spec`: turns the conversation into a spec in `ai/specs/`. No more questions.
- `/meto:slices`: breaks a spec, a handoff file, or any plan, into slices. You approve the breakdown before any file is written. See [Handoffs](#handoffs) for the one exception.
- `/meto:cook`: builds the ready slices test-first, then the tester reviews each one.
- `/meto:pr`: opens a pull request with a summary, the evidence and the merge risk. It shows you the title and body first and never merges.
- `/meto:retro`: looks back at a spec's slices, an epic or a session, and brings you at most 3 improvements in plain words: what happened, what it means for you, and one concept worth knowing. You answer, for example, "yes 1, no 2" and it applies only what you said yes to. The exact edits wait in `ai/retros/`.

You do not have to type these. When you bring work, Claude picks the path and says which in one line, so you can redirect it: a small, clear fix it does at once, test-first; work with open questions starts `meto:grill`, which goes on to `meto:spec` and `meto:slices`; clear work in several pieces goes straight to `meto:slices`. It offers `/meto:cook` rather than starting it, because cook launches agents. Claude starts `meto:retro` once per finished spec or epic. `/meto:pr` runs only when you ask.

Each step also works alone. `/meto:slices` can slice a bug list, and `/meto:cook` builds whatever is ready.

## Handoffs

A handoff is work someone else wrote down for this project, in `ai/HANDOFF-<name>.md`. Run `/meto:slices ai/HANDOFF-<name>.md`, so the work becomes slices and the tester checks it. `meto-cli doctor` lists handoffs that no slice names.

When a handoff is being sliced and nobody is in the session, Claude does not wait for your approval, as long as the work is your own request. It sends you the list of slices, you can answer "stop", and it goes on. This and the retro's answer by message need a way to reach you: name the command or channel in your `CLAUDE.md`, and say how it marks a message as really yours. Without one, Claude asks in the session and waits. Merging, deploying and publishing always need your yes.

## Slices

A slice is one small piece of work that runs through every layer. Each slice is one file in `ai/slices/`, named by its ID. Finished slices move to `ai/slices/done/`.

The top of each file holds its state:

```markdown
# slice-012 — Signup form shows field errors inline
**Status:** todo
**Epic:** E2 | **Size:** S | **Model:** sonnet
**Spec:** ai/specs/2026-12-01-signup.md
**Blocked by:** slice-010, slice-011
**Seams:** the signup form component; the signup API route
```

- **Status:** `backlog` (parked), `todo` (ready to build), `in-progress`, `testing`, `blocked` or `done`. Nobody edits it by hand: `meto-cli move <slice> <status>` changes it and commits the file.
- **Epic:** the epic whose paths hold the slice's files. A slice without one goes to the developer agent.
- **Size:** XS, S, M or L. Anything larger is split.
- **Model:** the model the work needs, such as `sonnet`.
- **Spec:** the spec the slice came from, if any.
- **Blocked by:** the slices that must be done first, or `None`.
- **Seams:** where the work is tested, agreed while planning, because a building agent cannot ask you.
- **Agent:** written by the agent that builds the slice, with its start time.
- **Blocker:** what stops the slice, only when its status is `blocked`.

Slice IDs come from `meto-cli slice`. The prefix is per person, so teammates do not collide. It is saved in git config, not in the project:

```bash
git config meto.slicePrefix <yours>
```

`/meto:slices` asks for your prefix the first time if it is not set.

## Cook

`/meto:cook` works in rounds. Each round it reads `meto-cli status --json` and then:

1. Starts one `meto:epic` agent per epic that has ready slices. Epics run at the same time only when their paths in `ai/swarm/domain-map.md` do not overlap.
2. Builds the ready slices that have no epic with `meto:developer`, one at a time.
3. Runs `meto:tester` on the slices in testing. The tester first runs `meto-cli gate <slice>`, which runs the Gate commands from the Definition of Done on the slice's last commit and writes `ai/rubric/<ID>-gate-<round>.md`. A pass moves the slice to `ai/slices/done/` with `meto-cli move` and writes `ai/rubric/<ID>-score-<round>.md`. A fail moves it back to `todo`, records the round in the slice's `## History`, and a fresh agent builds it in a later round.

A slice gets 3 rounds. After a third failure `meto-cli move` sends it to `blocked` for you to decide; a `New budget` entry in its History gives it 3 more.

An existing project adds its `## Gate` section to `ai/workflows/definition-of-done.md` once. If it is missing, `init`, `migrate`, `doctor` and `gate` print the section to paste. Lines in it that start with `#` are not run.

Cook skips `blocked` and `backlog` slices. It stops when nothing is left to build or test, or after 6 rounds by default. The agents commit their own work; cook commits nothing. Every agent returns before cook ends, so nothing is left running.

An agent sets its slice to `in-progress` before it edits anything. If a run stops halfway, cook lists the slices still in progress the next time. When no agent is working one, run `meto-cli move <slice> todo --reason "<why>"` and run cook again.

Arguments are optional: `/meto:cook dry-run E3 E5 maxRounds=6`. A dry run shows what would run and starts nothing.

Running cook headless with `claude -p` needs a few extra flags. See "Headless runs" in [the cook guide](https://github.com/iLomer/Metho_agentic/blob/main/plugin/skills/meto-cook-guide/SKILL.md). The same guide says how to launch the agents by hand.

## Agents and memory

- `meto:developer` builds slices that have no epic, one at a time, test-first.
- `meto:epic` builds one epic's slices and edits only that epic's paths. If a slice needs a file outside them, it marks the slice `blocked` and moves on.
- `meto:tester` reviews every slice, whatever its size. It runs the checks fresh, tests the acceptance criteria and scores the slice. It never fixes code.

No agent waits for another. Each takes its slices, does the work and returns.

Each agent keeps notes in `.claude/agent-memory/` (`meto-developer/`, `meto-tester/`, `meto-epic-<ID>/`). It reads its folder when it starts, adds what it learned before it returns, and commits that folder.

The handoff is `ai/handoff/current.md`. The main session overwrites it before a session ends, and `/meto:pr` and `/meto:retro` write it too. When a session starts, the plugin prints a short primer and the start of the handoff. Claude Code shows only about 2 KB of that, so about 600 bytes of the handoff fit (about 500 when a local reader is set). Put what matters most first; the session is told to read the file for the rest.

## Local reader

meto can hand reading chores (a long log, a test run, a file Claude only needs to understand) to a local model or any other program you choose, so Claude reads the short answer instead of the whole file. It is off unless you turn it on, and nothing in a project changes.

Set `METO_POLICY` to a Markdown file of your own, outside the repository, with a `## meto` section:

```markdown
## meto
- reader: my-reader --task {task} [--files {files}] --chore {chore} --project {project}
- reader-min-lines: 300
- reader-log: /path/to/reader-usage.jsonl
- read-log: /path/to/claude-reads.jsonl
- claude-weekly: /path/to/claude-weekly.txt
```

- `reader` is the command meto runs, with `{task}`, `{files}` (absolute paths, comma-separated), `{chore}` and `{project}` filled in. A part in `[ ]` is dropped when a placeholder in it is empty. meto starts it with no shell, so each filled-in value stays one argument: name a program, not a shell line (for a script, the interpreter and the script, for example `pwsh -NoProfile -File /path/to/reader.ps1`). Use absolute paths: the reader runs in the folder `meto read` runs from. Put double quotes around a path with spaces, or it becomes two arguments.
- `reader-min-lines` is what counts as long (300 by default).
- `reader-log` is where your reader logs its calls, one JSON line each: `ts`, `project`, `chore`, `in_tokens`, `out_tokens`. `read-log` is where meto's read guard counts Claude's own long reads (counts only, never content). `claude-weekly` is a text file of your own where each line that starts with a date and holds a percentage is one week of Claude use. All three are optional; they feed `meto-cli usage`.

With a reader set:
- `meto-cli read "<what you need>" --file a,b --chore logs` runs the reader and prints what it prints: that is the answer. Input is passed on only with `--stdin`. When it can't help it says to do the chore yourself: with exit 2 when there is no reader, a file is missing or the reader can't start, and with the reader's own exit code when the reader exits with an error.
- The session start, the agents and the cook guide tell Claude to use it for facts from long input, then read only the lines the answer points to. The answer is a draft: never the tester's verdict, never for a file about to be edited.
- The read guard stops Claude's first read of a long log in a session with a pointer to `meto read`; the same read again goes through.
- `meto-cli usage [--month yyyy-mm]` reports the month by project and chore: reader calls and tokens, Claude's own long reads, and your weekly Claude use.
- `meto-cli policy` shows what meto read from the policy file.

A project can keep files away from the reader. List them in `ai/workflows/definition-of-done.md` under `## Claude-only paths`, one pattern a line (`*`, `**` and `?` work, as under `## Protected paths`). `meto read` refuses them, and files in a project nested inside one that lists them, however the path is spelled.

## CLI reference

Run any command with `npx meto-cli@2.2.0 <command>`. Inside Claude Code the plugin also puts a `meto` command on the path for its skills and agents.

| Command | What it does |
|---|---|
| `meto-cli init [dir] [--name N] [--stack S] [--yes]` | Sets meto up in the folder. Never overwrites files. Stacks: `nextjs-supabase`, `react-native`, `nodejs-cli`, `python-fastapi`, `go`, `vite-react`, `flutter`, `custom`. `--yes` uses the folder name and `custom` without asking. |
| `meto-cli status [--json]` | Shows the slices: counts, ready, in progress, blocked, testing, the epics that can run together, and problems. `--json` is for scripts and for cook. |
| `meto-cli slice [count] [--prefix P]` | Reserves the next slice IDs (1 to 50, default 1). It checks `ai/slices/`, `ai/slices/done/` and `origin`. `--prefix` saves your prefix to git config. Without one it uses `slice`. |
| `meto-cli migrate [--check] [--yes]` | Moves a meto 0.x project to 2.0. `--check` only lists the changes. `--yes` applies them without asking. |
| `meto-cli gate <slice> [--timeout S]` | Runs the Gate commands from `ai/workflows/definition-of-done.md` on the slice's last commit and writes the round's gate file in `ai/rubric/`. `--timeout` is in seconds. |
| `meto-cli move <slice> <status> [--agent L] [--reason R] [--blocker B] [--question Q]` | Moves a slice to a status and commits its file. It keeps the History, the 3-round limit and the `done/` folder. `in-progress` back to `todo` needs `--reason`. `in-progress` without a meto agent in `--agent` works, but warns that the slice still needs the tester. |
| `meto-cli board` | A live board of the slices in the terminal: each card is a rounded box with the slice's number, title, where it is, and one row of gate and review badges per round (green pass, red fail, yellow conditional pass, grey not run yet). Arrows move and `enter` opens a card: a sidebar lists the slice file, its spec and each round's gate and score files with their verdicts (`↑`/`↓` choose one), and the chosen file is drawn readable, a gate or score file with its verdict and Summary first. PgUp/PgDn, `j`/`k` and Home/End scroll it, Esc goes back to the board. `o` opens the selected card's slice file, or in an open card the chosen file, in `$VISUAL`, `$EDITOR` or the system's default app, `b` shows the backlog, `q` quits. It uses 24-bit colour when `COLORTERM` is `truecolor` or `24bit`, and the basic 16 colours otherwise. Inside Herdr `meto-cli board --open` opens it in its own pane, which closes when you quit; anywhere else it opens nothing and prints the folder and the `npx` command that starts the board in another terminal. To see the session's count in Herdr, add `$meto` to `[ui.sidebar.agents] rows` in Herdr's `config.toml`. |
| `meto-cli doctor` | Says in plain words what keeps the project's work from being tested, and how to fix it: no Gate, a Gate that surely runs no tests, hides a failure or passes without any, a missing tester rubric, handoffs nobody sliced, code committed for slices that still wait to be built, and permissions that let agents push, delete or run anything. It reports only what it is sure of, and prints a note when it can't tell whether a command runs the tests: no finding is not a proof. It writes nothing. It exits 1 when it finds a problem. |
| `meto-cli policy` | Shows the `## meto` settings read from the file `METO_POLICY` names, or says none is set. |
| `meto-cli read "<task>" [--file a,b] [--chore C] [--stdin]` | Hands a reading chore to the policy's reader and prints its answer, a draft. Refuses the project's Claude-only paths. Says to do the chore yourself when it can't help: exit 2 when there is no reader, a file is missing or the reader can't start, or the reader's own exit code when it fails. See Local reader. |
| `meto-cli usage [--month yyyy-mm]` | Reports a month (the current one by default) of reader calls, Claude's own long reads and weekly Claude use, from the logs the policy names. |
| `meto-cli --help`, `--version` | Shows help, or the installed version. |

## Upgrading from 0.x

Run `migrate` before or after the plugin install commands; the order does not matter. `migrate` adds meto's permissions and the plugin settings on its first run even when the plugin is already installed.

First look at what would change. This writes nothing:

```bash
npx meto-cli@2.2.0 migrate --check
```

Then run it. It lists the changes again and asks before it applies them:

```bash
npx meto-cli@2.2.0 migrate
```

What happens:

- Every task on the 0.x board becomes a slice file with the same status. Open ones go to `ai/slices/`, done ones to `ai/slices/done/`. `Depends on` and `Needs` become `Blocked by`. The original text is kept below the header.
- These move to `ai/archive/meto-0.x/`, never deleted: the column files from `ai/tasks/`, `epics.md`, `SWARM_AWARENESS.md`, the 0.x meto agents, the `.claude/rules/` files that carry the `<!-- agent: meto-` marker, the 0.x meto skills and the swarm workflow. Archived code files get `.txt` added, so lint, tests and type checks skip them.
- `ai/workflows/code-guidelines.md` is renamed to `code-standards.md`.
- `.claude/settings.json` gets the plugin, its marketplace and meto's permissions. The 0.x handoff and compaction hooks and the Agent Teams setting are removed. Your permissions, env and own hooks stay. A second run keeps the plugin settings you changed.
- Nothing else changes: decisions, agent memory, the handoff, rubric scores, the domain map, workflows, `CLAUDE.md`, your own agents and skills, and the community agent stay where they are.

Read the notes `migrate` prints. They tell you what to do by hand:

- **Rule files.** Archived agent and rule files may hold your own project rules, such as build commands or things never to do. 2.0 agents do not read the archive. Copy what you still need into a rule file such as `.claude/rules/project.md`.
- **CLAUDE.md.** `migrate` never edits it. It lists the sections 0.x wrote. Read each one before you remove it, and keep any project rules in it.
- **gitleaks.** If a gitleaks ignore file names files under `ai/tasks/`, those findings come back from the new paths. Run gitleaks after migrating and add the new fingerprints.
- **Slice prefix.** It lists the prefixes in use. Each person sets their own with `git config meto.slicePrefix`.

Agent and command names change: `@meto-developer` becomes `@meto:developer`, `@meto-tester` becomes `@meto:tester`, and the epic agents become `@meto:epic`. Planning moves to `/meto:grill`, `/meto:spec` and `/meto:slices`, and building to `/meto:cook`. `migrate` prints the full list and the plugin install commands.

`migrate` does not commit: check `git status` and commit the result. Until you migrate, the 2.0 CLI hands `status` and the other 0.x commands to meto 0.x and prints a line suggesting `migrate`.

## Credits

Several skills are vendored from Matt Pocock's [mattpocock/skills](https://github.com/mattpocock/skills) (MIT) and adapted to meto's files. [plugin/VENDORED.md](https://github.com/iLomer/Metho_agentic/blob/main/plugin/VENDORED.md) lists each one, its upstream commit and what changed.

`/meto:pr` comes from Matt Pocock's `pr` skill. Its menu of visuals for the summary comes from [Dex Horthy](https://github.com/dexhorthy)'s `show-me` skill (HumanLayer). See [plugin/skills/pr/CREDITS.md](https://github.com/iLomer/Metho_agentic/blob/main/plugin/skills/pr/CREDITS.md).

## License

MIT. See [LICENSE](https://github.com/iLomer/Metho_agentic/blob/main/LICENSE).
