# Pebble Notes

A note-taking app for small teams.

## Read First
- `ai/handoff/current.md` — where the last session stopped

## Context
- `ai/context/decisions.md` — settled decisions; flag a conflict instead of reopening one

## Agents

| Agent | Role |
|---|---|
| `@meto-pm` | plans the work |
| `@meto-developer` | builds slices |
| `@meto-tester` | validates M/L slices |

## Workflow

Plan with `@meto-pm`, build with `@meto-developer`, test with `@meto-tester`.

## The Board

```
tasks-backlog → tasks-todo → tasks-in-progress → tasks-in-testing → tasks-done
```

### Task format

```
## [slice-NNN] -- Title
**Epic:** ENN | **Size:** XS/S/M/L | **Depends on:** slice-NNN or none
```

### Model routing

| Work | Model |
|---|---|
| Feature code | `sonnet` |

### meto mod (`.claude/skills/meto/`)

`/meto-board` shows the board; `/meto-slice [count]` reserves the next free slice IDs.

## Handoff and memory

- `ai/handoff/current.md` is loaded into every new session.

## Our deploy notes

- Deploy from `main` only, after the smoke test on staging passes.
- The staging database is reset every Sunday night.

## Commit Format

```
feat(scope): description [dev-agent]
```
