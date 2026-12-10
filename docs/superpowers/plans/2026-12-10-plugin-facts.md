# Plugin facts verified by a real local install (2026-12-10)

Claude Code v2.1.341, Windows 11, Git Bash. A probe copy of `plugin/` (plus a probe agent with
`model: sonnet` and `memory: project`, a probe workflow, `bin/` scripts and a SessionStart hook) was
added through a local marketplace and installed with `--scope project`. Headless runs used
`claude -p --model haiku`. Nothing from the probes is committed; the marketplace and probe plugin were removed afterwards.

| # | Question | Answer | Evidence |
|---|----------|--------|----------|
| 1a | Plugin agent in a workflow | `agentType: 'meto:<agent>'` works. | Workflow `/meto:probe` ran `agent(..., { agentType: 'meto:probe' })` and completed. A bogus `meto:nonexistent` errored and the error listed `meto:probe` among the available types. |
| 1b | `model` override | `agent(..., { model: 'haiku' })` overrides the agent's frontmatter model. | Same prompt "State your exact model id": with `model: 'haiku'` it returned `claude-haiku-5-5`; without, the agent (frontmatter `model: sonnet`) returned `claude-sonnet-5-5`. |
| 1c | Workflow script format | Plain script: `export const meta = { name, description }`, then top-level `await agent(...)` and `return`. `agent`/`parallel`/`pipeline`/`phase`/`log` are globals, not arguments. A first attempt with `export default async function (args, { agent })` was wrong. `/meto:probe` was run headless as the bare slash command; asking Claude to "run /meto:probe" via the Skill tool was denied. | Run output `{"a":"claude-haiku-5-5","c":"claude-sonnet-5-5"}`. |
| 2a | `bin/` on PATH for Bash tool | Yes, an extensionless `#!/bin/sh` file is found and runs in Git Bash. | Bash tool ran `probe-tool` and printed `PROBE-BIN-SH-OK`. |
| 2b | `.cmd` found by PowerShell tool | Yes. | PowerShell tool ran `probe-cmd` (file `bin/probe-cmd.cmd`) and printed `PROBE-BIN-CMD-OK`. |
| 2c | Not settled | A sh file and a `.cmd` file with the same stem (`meto` and `meto.cmd`) side by side; extensionless script from PowerShell; `.cmd` from Bash. Not tried (run budget). The shim format to use is `bin/meto` (sh) plus `bin/meto.cmd`; Task 7 should confirm both on first use. | |
| 3 | SessionStart stdout | Seen by Claude with matcher `startup\|clear\|compact` as one regex. | Hook `echo PROBE-SESSIONSTART-TOKEN-7731`; the model quoted the token at session start. Not exercised: the `clear` and `compact` matches themselves (only `startup`). |
| 4 | JSON written by `install --scope project` | `.claude/settings.json` = `{ "enabledPlugins": { "meto@meto": true } }`. Uninstall leaves `{ "enabledPlugins": {} }`. | File content after install. Matches `buildSettings`. |
| 5 | `autoUpdate: true` in `extraKnownMarketplaces` | Accepted, no warning. It is a boolean field (a string is rejected). Shape `{ source: { source: "github", repo } }` is accepted. Unknown keys inside an entry are tolerated silently. | `claude doctor` on a project with `{"enabledPlugins":{"meto@meto":true},"extraKnownMarketplaces":{"meto":{"source":{"source":"github","repo":"iLomer/Metho_agentic"},"autoUpdate":true}}}` listed no settings error for the file. With `"autoUpdate":"yes-string"` it reported `autoUpdate: Invalid input: expected boolean, received string`. Docs page for this key was not read in full. |
| 6 | Plugin agent `memory: project` | Folder is `.claude/agent-memory/meto-<agent>/` (project root). The directory is created on first use. | Agent told to save `MEM.md` to its persistent memory dir reported `...\proj\.claude\agent-memory\meto-probe\`; the file existed there. Note: when only asked to "save a memory note" the agent wrote to the session auto-memory instead (`~/.claude/projects/<proj>/memory/`), so agent prompts must tell the agent to use its agent-memory directory explicitly. |

Other observations
- A local-path marketplace with relative `source` is read in place ("read from its folder"); edits apply at the next session start with no version bump.
- `claude plugin validate` on `plugin/` and on the marketplace passes. Warnings only: no plugin `icon`, no marketplace `description`.
- `claude plugin marketplace add <dir>` writes to user settings.

Effect on code: none. `plugin-ref.ts` and `buildSettings` match every verified fact. Later tasks: Task 10 uses `agentType: 'meto:<agent>'` and `model` as above, and writes workflows as top-level-await scripts with `meta`.
