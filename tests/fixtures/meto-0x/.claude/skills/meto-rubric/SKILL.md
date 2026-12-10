---
name: meto-rubric
description: Score a slice against the tester rubric and write its score file. Use when validating an M/L slice from tasks-in-testing.md, on a retest, or when a past score turns out wrong.
---

# Scoring a slice

1. Copy `ai/rubric/tester-rubric.md` to `ai/rubric/slice-NNN-score.md`.
2. Run the commands from `ai/workflows/definition-of-done.md` once, in this session, and record each one in the Verification Commands table with its exit code. Put each command in backticks: `meto-cli audit --rubric` re-runs them.
3. Score the five dimensions 1–3. Apply the Current Calibration Rules in `ai/rubric/tester-calibration-log.md` when it has any.
4. Write one sentence of critique for each score below 3: name the problem, point to `file:line`, state the fix. Leave a dimension that scored 3 without comment.
5. Write the outcome.
