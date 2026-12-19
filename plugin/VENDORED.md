# Vendored skills

meto vendors some of Matt Pocock's skills ([mattpocock/skills](https://github.com/mattpocock/skills), MIT, licence in `LICENSES/mattpocock-skills-MIT.txt`) instead of depending on his plugin at runtime. Each is adapted to meto's own files; each `SKILL.md` carries a credit comment naming its upstream path and the commit.

- Pinned commit: `1fffdf0c54d934d4cde43044cdf7477ec5284dfd`
- Next review against upstream: 2027-03-10

## Vendored skills

| Skill dir | Upstream path(s) | Commit | Taken | Adaptation |
|---|---|---|---|---|
| `grilling` | `skills/productivity/grilling/SKILL.md` | `1fffdf0c54d934d4cde43044cdf7477ec5284dfd` | 2026-12-10 | none |
| `domain-modeling` | `skills/engineering/domain-modeling/{SKILL,GLOSSARY-FORMAT}.md` (`ADR-FORMAT.md` dropped) | `1fffdf0c54d934d4cde43044cdf7477ec5284dfd` | 2026-12-10 | glossary at `ai/context/glossary.md`, decisions as `D<NNN>` entries in `ai/context/decisions.md`, amendments are new entries, no `docs/adr/`; intro rewritten, file-layout and `GLOSSARY-MAP.md` multi-context sections dropped (`GLOSSARY-FORMAT.md` keeps one glossary) |
| `tdd` | `skills/engineering/tdd/{SKILL,tests,mocking}.md` | `1fffdf0c54d934d4cde43044cdf7477ec5284dfd` | 2026-12-10 | seams come from the slice's `**Seams:**` line, worked out by the agent when absent, never asked of the user; glossary and decisions paths; Skill calls and references namespaced (`meto:codebase-design`, `meto:code-review`) |
| `code-review` | `skills/engineering/code-review/SKILL.md` | `1fffdf0c54d934d4cde43044cdf7477ec5284dfd` | 2026-12-10 | standards are `ai/workflows/code-standards.md`, `.claude/rules/` and the smell baseline; spec is the slice file plus its `**Spec:**` target; a subagent runs the two axes one after the other in separate sections; no tracker setup step; asking the user for the fixed point or spec is replaced by defaults |
| `codebase-design` | `skills/engineering/codebase-design/{SKILL,DEEPENING,DESIGN-IT-TWICE}.md` | `1fffdf0c54d934d4cde43044cdf7477ec5284dfd` | 2026-12-10 | glossary path in `DESIGN-IT-TWICE.md` only |
| `diagnosing-bugs` | `skills/engineering/diagnosing-bugs/{SKILL.md,scripts/hitl-loop.template.sh}` | `1fffdf0c54d934d4cde43044cdf7477ec5284dfd` | 2026-12-10 | glossary and decisions paths; a subagent that cannot ask the user writes what it tried and needs into the slice file (or its report) and stops; the script is kept as upstream (a template, not run by meto) |

## Folded into meto skills

These upstream skills are not vendored as they are: their content is folded into a skill of meto's own, or into an agent. Same pinned commit, taken 2026-12-10.

| Upstream path | Becomes | Notes |
|---|---|---|
| `skills/engineering/grill-with-docs/SKILL.md` | `skills/grill` | runs `meto:grilling` and `meto:domain-modeling` together; names meto's files |
| `skills/engineering/to-spec/SKILL.md` | `skills/spec` | writes `ai/specs/` instead of publishing to a tracker; seam check with the user removed, Further Notes dropped, user-stories wording changed |
| `skills/engineering/to-tickets/SKILL.md` | `skills/slices` | writes slice files with IDs from `meto slice` instead of tracker issues; break down anything larger than L; suggests `/meto:cook` |
| `skills/engineering/pr/{SKILL,CREDITS}.md` | `skills/pr` | user-invoked, description rewritten, `gh pr create`, References section; evidence from slices and score files; ends by overwriting `ai/handoff/current.md`; keeps Matt's credit and his credit to Dex Horthy (HumanLayer, `show-me`) in `CREDITS.md` |
| `skills/engineering/implement/SKILL.md` | developer and epic agents | its TDD loop and commit rules are folded into the agent prompts |
| `skills/engineering/retro/SKILL.md` | `skills/retro` | targets meto's supporting files; reviewer agent becomes tester, AGENTS.md becomes CLAUDE.md, Skill call becomes reading a file, Glossary category added; runs by itself once per finished spec or epic, brings the owner at most 3 proposals in plain words, keeps the exact edits in `ai/retros/`, can take the answer by message; ends by overwriting `ai/handoff/current.md` |
| `skills/productivity/writing-for-agents/{SKILL,SKILL-MECHANICS}.md` | `skills/retro/WRITING-FOR-AGENTS.md`, `skills/retro/SKILL-MECHANICS.md` | the retro's style guide; not a skill of its own |
