# Domain Map — {{PROJECT_NAME}}

Which files each epic owns. /meto:cook runs epics together only when their paths don't overlap.

---

## Ownership Rules

1. Each epic agent owns its declared domain exclusively
2. Before touching any file, check it is within your domain
3. If a slice requires a file outside your domain, do not edit it: mark the slice blocked with a `**Blocker:**` line and return. The user resolves it and the next /meto:cook round picks the slice up
4. Shared config files (e.g. `package.json`, `tsconfig.json`) are edited only with the user's approval: mark the slice blocked with a `**Blocker:**` line and return

---

## Epic Domains

/meto:slices fills this table in with the user the first time the work needs epics. Until then every slice has no epic, and the developer agent builds them one at a time. The E1 and E2 rows below are placeholders, not epics.

| Epic ID | Epic Name | Owns | Shared With |
|---|---|---|---|
| E1 | *(name)* | *(paths)* | none |
| E2 | *(name)* | *(paths)* | none |

---

## Shared Files (requires coordination)

Files that multiple epics may need to touch. Epic agents mark the slice blocked instead of editing them.

| File | Reason shared | Protocol |
|---|---|---|
| `package.json` | All epics may add deps | Mark the slice blocked with a `**Blocker:**` line and return; the user approves |
| `tsconfig.json` | Compiler config affects all | Mark the slice blocked with a `**Blocker:**` line and return; the user approves |
| `CLAUDE.md` | Project-wide context | Edited with the user |

---

## Conflict Resolution Protocol

1. Epic agent detects a file outside its domain is needed
2. Agent marks the slice blocked with a `**Blocker:**` line naming the file, and returns (it does not edit the file)
3. User resolves it: assigns ownership or approves the shared edit
4. The next /meto:cook round picks the slice up
