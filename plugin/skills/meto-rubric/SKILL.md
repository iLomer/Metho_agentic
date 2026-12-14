---
name: meto-rubric
description: Score a slice against the tester rubric, write its score file and move the slice. Use when the tester validates a slice (every slice, whatever its size), on a retest, or when a past score turns out wrong.
---

# Scoring a slice

Runs for every slice in `testing`, whatever its size. `<ID>` is the slice's ID.

1. Copy `ai/rubric/tester-rubric.md` to `ai/rubric/<ID>-score.md`. A retest writes `ai/rubric/<ID>-retest-score.md` instead, the next one `<ID>-retest-2-score.md`, and so on. Never overwrite a score file.
2. Open the score file with the Result line as its first line (`Result: PASS`, `Result: CONDITIONAL PASS` or `Result: FAIL`), then a `## Summary` of 3 to 5 bullets, then the rubric. Do not re-run the commands from `ai/workflows/definition-of-done.md`: name the round's gate file in the score file's Gate file section and rely on its results.
3. Run `meto:code-review` with fixed point `<first-sha>^`, reviewing only `git diff <first-sha>^ <last-sha>`, using the commits on the slice file's `Commits:` line, so later slices and other epics' edits stay out of it. A slice with no `Commits:` line (one migrated from 0.x, for example): run `git log --oneline --grep "<ID>"` as one simple command and use the commits it lists, leaving out `chore(<ID>)` ones. If that finds nothing, score from the criteria and the current code, and say so in the score file. A finding you can confirm against the acceptance criteria counts toward Code Quality; a finding outside the criteria is a follow-up to report, not a fail.
4. Score the five dimensions 1–3. Apply the Current Calibration Rules in `ai/rubric/tester-calibration-log.md` when it has any.
5. Write one sentence of critique for each score below 3: name the problem, point to `file:line`, state the fix. Leave a dimension that scored 3 without comment.
6. Write the outcome and move the slice.

| Scores | Outcome | Next |
|--------|---------|------|
| All 3 | PASS | Move the slice file to `ai/slices/done/` with `git mv` when it is tracked |
| All 2 or higher | CONDITIONAL PASS | Move the slice file to `ai/slices/done/` with `git mv` when it is tracked; report a follow-up for any 2 worth tracking |
| Any 1, any non-zero exit, or any unmet criterion | FAIL | Set `**Status:** todo` in the slice file and list the failed criteria in a note |

## Slice file notes

On PASS or CONDITIONAL PASS, append this line to the slice file before moving it (a body line, not a header key):

```
Validated: <date> | Result: <PASS|CONDITIONAL PASS> | Score: <the score file written, e.g. ai/rubric/<ID>-score.md>
```

Write the result as it is; do not collapse CONDITIONAL PASS into PASS.

On FAIL, set `**Status:** todo` and append:

```
FAILED VALIDATION — <date> | Score: <the score file written, e.g. ai/rubric/<ID>-retest-score.md>
Failed criteria:
- <criterion text> — <what is wrong, file:line> — <required fix>
Failed commands: <command → exit code, or none>
```

## Shell commands

Run one simple command per shell call: no `;`, `&&`, `|`, subshells, `for` loops or heredocs. Write the score file with the Write tool, and check an exit code by reading the command's own result. The project's allow list matches simple commands only, and a compound command is refused.

## Follow-ups

A follow-up you would suggest (a 2 worth tracking, a finding outside the criteria, an edge case outside scope) is not a fail and not a message to anyone. Put it in the tester's final reply, in `followUps`, as one line each. The cook result reports it.

## Retests and corrections

- A retest writes `ai/rubric/<ID>-retest-score.md` covering only the failed criteria plus a fresh command run.
- Score files are the project's quality history. Keep them, and don't edit one after sign-off.
- When a past score turns out wrong, append a dated correction entry to `ai/rubric/tester-calibration-log.md`. Only append; distilling entries into its Current Calibration Rules is left to `/meto:retro`.
