---
name: meto-rubric
description: Score a slice against the tester rubric, write the round's score file and move the slice with `meto move`. Use when the tester validates a slice whose gate passed (every slice, whatever its size), on a later round, or when a past score turns out wrong.
---

# Scoring a slice

Runs for every slice in `testing` whose gate passed this round, whatever its size. `<ID>` is the slice's ID; `<round>` is its round, the number in the gate file `meto gate` printed (`ai/rubric/<ID>-gate-<round>.md`).

1. Copy `ai/rubric/tester-rubric.md` to `ai/rubric/<ID>-score-<round>.md`, the round's score file. `meto move` reads the score file by that name.
2. Open the score file with the Result line as its first line (`Result: PASS`, `Result: CONDITIONAL PASS` or `Result: FAIL`), then a `## Summary` of 3 to 5 bullets, then the rubric. Do not re-run the commands from `ai/workflows/definition-of-done.md`: name the round's gate file in the score file's Gate file section and rely on its results.
3. Run `meto:code-review` with fixed point `<first-sha>^`, reviewing only `git diff <first-sha>^ <last-sha>`, using the commits on the slice file's `Commits:` line, so later slices and other epics' edits stay out of it. A slice with no `Commits:` line (one migrated from 0.x, for example): run `git log --oneline --grep "<ID>"` as one simple command and use the commits it lists, leaving out `chore(<ID>)` ones. If that finds nothing, score from the criteria and the current code, and say so in the score file. A finding you can confirm against the acceptance criteria counts toward Code Quality; a finding outside the criteria is a follow-up to report, not a fail.
4. Score the five dimensions 1–3. Apply the Current Calibration Rules in `ai/rubric/tester-calibration-log.md` when it has any.
5. Write one sentence of critique for each score below 3: name the problem, point to `file:line`, state the fix. Leave a dimension that scored 3 without comment.
6. Write the outcome and move the slice with `meto move`, one simple command.

| Scores | Outcome | Next |
|--------|---------|------|
| All 3 | PASS | `meto move <ID> done` |
| All 2 or higher | CONDITIONAL PASS | `meto move <ID> done`; report a follow-up for any 2 worth tracking |
| Any 1, or any unmet criterion | FAIL | List the failed criteria in the score file, then `meto move <ID> todo --question "<the one question that would unblock the slice>"` |

Write the Result line as the outcome is; do not collapse CONDITIONAL PASS into PASS.

## What `meto move` does

`meto move` writes the slice file and commits it with the round's gate and score files as `chore(<ID>): <status>`. Leave the slice's status, its `Validated:` line and its History to it, and never move the slice file yourself.

- `done` needs the round's gate file to have passed on the slice's last commit and the score file's first line to be `Result: PASS` or `Result: CONDITIONAL PASS`. It writes the `Validated:` line (date, result, score file), adds the round to the slice's `## History` and moves the file into `ai/slices/done/`.
- `todo` needs the score file to say `Result: FAIL`. It adds the round to `## History` and ends it. When that was the slice's third failed round, it sets the slice to blocked instead, with the `--question` text as its Blocker: the slice waits under Needs you until the owner answers.

A refused move changes nothing and names the rule that failed. When it names your own output (the score file's name or its first line), fix it and run the move once more.

## Failed criteria and the question

On FAIL the developer reads what to fix from the score file, which the slice's History names. List each failed criterion under Critiques, one line each:

```
- <criterion text> — <what is wrong, file:line> — <required fix>
```

`--question` holds the one question that would unblock the slice: what a person must decide or tell the developer for the next round to pass. Make it specific enough to answer in a line or two; it becomes the slice's Blocker when this was its last round.

## Shell commands

Run one simple command per shell call: no `;`, `&&`, `|`, subshells, `for` loops or heredocs. Write the score file with the Write tool, and check an exit code by reading the command's own result. The project's allow list matches simple commands only, and a compound command is refused.

## Follow-ups

A follow-up you would suggest (a 2 worth tracking, a finding outside the criteria, an edge case outside scope) is not a fail and not a message to anyone. Put it in the tester's final reply, in `followUps`, as one line each. The cook result reports it.

## Later rounds and corrections

- A later round writes that round's score file (`<ID>-score-2.md`, then `<ID>-score-3.md`) covering the criteria the last score file failed and what the new commits changed. The round's gate file covers the commands.
- Score files are the project's quality history. Keep them, and don't edit one after sign-off.
- When a past score turns out wrong, append a dated correction entry to `ai/rubric/tester-calibration-log.md`. Only append; distilling entries into its Current Calibration Rules is left to `/meto:retro`.
