# Code Guidelines — Pebble Notes

`@meto-developer` follows these while implementing. `@meto-tester` verifies them through the project's lint, typecheck and test commands rather than by hand, so a rule worth keeping is worth a lint rule.

## Size limits

| Scope | Max lines | Action |
|---|---|---|
| File | 300 | Split into focused modules |
| Function or method | 50 | Extract helpers |

Refactor before adding to a file that is over the limit.
