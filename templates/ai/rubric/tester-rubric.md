Result: {{RESULT}}

## Summary

<!-- 3 to 5 bullets: what was checked, what passed, what failed or needs a follow-up. -->

- 

# Tester Rubric — Slice {{SLICE_ID}}

**Tester:** {{TESTER_NAME}} | **Date:** {{DATE}}

Score each dimension 1–3. All dimensions at 2 or higher pass; any 1 fails the slice. Write one sentence of critique for each score below 3: name the problem, point to `file:line`, and state the fix.

| Dimension | 3 | 2 | 1 | Score |
|---|---|---|---|---|
| Code Quality | Readable, well structured, no dead code or unexplained constants | Minor issues with no effect on behavior | Hard to follow, dead code, or structural problems | |
| Type Safety | Typecheck or build exits 0 with no suppressions | One justified suppression or safe assertion | Typecheck or build fails, or errors are silenced | |
| Test Coverage | Every acceptance criterion has a test that asserts it; the test command exits 0 | One criterion covered only indirectly | A criterion has no test, or the test command fails | |
| Convention Adherence | Commit format, naming and `ai/workflows/code-standards.md` all followed | One minor violation with no functional impact | Several violations, or debug output left in committed code | |
| Methodology Compliance | Every criterion met, tests written first, nothing out of scope | A small, justified out-of-scope addition | A criterion unmet, or significant out-of-scope work | |

## Critiques

<!-- One line per dimension scored below 3. Leave empty for a clean pass. -->

## Gate file

<!-- Name the round's gate file whose results this score relies on. The tester does not re-run the commands. -->

## Outcome

PASS / CONDITIONAL PASS / FAIL
