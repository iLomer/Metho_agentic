---
name: slices
description: Break a spec, a handoff file, or any plan in the conversation, into slice files in ai/slices/, after the user approves the breakdown. Step 3 of the meto loop. Use after a spec is written, when a handoff file (ai/HANDOFF-*.md) asks for work, or when the user brings several pieces of work at once (a bug list, a set of changes) for agents to build and the tester to check.
---

<!-- Vendored from mattpocock/skills (MIT) skills/engineering/to-tickets at 1fffdf0c54d934d4cde43044cdf7477ec5284dfd, taken 2026-12-10. Adapted: break down anything larger than L; suggests `/meto:cook` at the end; writes meto slice files in `ai/slices/` with IDs reserved by `meto slice` instead of publishing to a tracker; adds the Status, Spec, Seams and Epic lines and the epic lookup in `ai/swarm/domain-map.md`; ends with `meto status`; takes a handoff file as the plan, with a path for an owner who is away -->

# Slices

Break a plan, spec, or conversation into a set of **slices**: tracer-bullet vertical slices, each declaring the slices that **block** it. A slice is one file in `ai/slices/`.

## Process

### 1. Gather context

Work from whatever is already in the conversation context. If the user passes a spec path (`/meto:slices ai/specs/<file>.md`), read it in full. Any other plan works too: a tester's bug list, a pasted list of changes.

A **handoff** is a plan someone else wrote for this project, in a file such as `ai/HANDOFF-<name>.md` (`/meto:slices ai/HANDOFF-<name>.md`). Read it in full. Slice only what is to be built here: leave out what it lists as already done, as not your job, or as the owner's own step, and say what you left out. What it calls a guess, check before you slice it.

### 2. Explore the codebase (optional)

If you have not already explored the codebase, do so to understand the current state of the code. Slice titles and descriptions should use the vocabulary of `ai/context/glossary.md`, and respect the entries in `ai/context/decisions.md` in the area you're touching.

Look for opportunities to prefactor the code to make the implementation easier. "Make the change easy, then make the easy change."

### 3. Draft vertical slices

Break the work into **tracer bullet** slices.

<vertical-slice-rules>

- Each slice cuts a narrow but COMPLETE path through every layer (schema, API, UI, tests): vertical, NOT a horizontal slice of one layer
- A completed slice is demoable or verifiable on its own
- Each slice is sized to fit in a single fresh context window. Break down anything larger than L
- Any prefactoring should be done first

</vertical-slice-rules>

Give each slice its **blocking edges**: the other slices that must complete before it can start. A slice with no blockers can start immediately.

**Wide refactors are the exception to vertical slicing.** A **wide refactor** is one mechanical change (rename a column, retype a shared symbol) whose **blast radius** fans across the whole codebase, so a single edit breaks thousands of call sites at once and no vertical slice can land green. Don't force it into a tracer bullet; sequence it as **expand–contract**. First expand: add the new form beside the old so nothing breaks. Then migrate the call sites over in batches sized by blast radius (per package, per directory), each batch its own slice blocked by the expand, keeping CI green batch to batch because the old form still exists. Finally contract: delete the old form once no caller remains, in a slice blocked by every migrate batch. When even the batches can't stay green alone, keep the sequence but let them share an integration branch that all block a final integrate-and-verify slice; green is promised only there.

### 4. Quiz the user

Present the proposed breakdown as a numbered list. For each slice, show:

- Title: short descriptive name
- Blocked by: which other slices (if any) must complete first
- What it delivers: the end-to-end behaviour this slice makes work

Ask the user:

- Does the granularity feel right? (too coarse / too fine)
- Are the blocking edges correct: does each slice only depend on slices that genuinely gate it?
- Should any slices be merged or split further?

Iterate until the user approves the breakdown. Write nothing before then.

#### When the work is a handoff and the owner is away

When the owner asked for the work in the handoff, the breakdown does not wait for them. This holds only for a handoff, and only when nobody is in the session to answer.

1. Check where it came from: what the file says about who asked for it, and `git log` for who added it. Go on only when it is the owner's own request, or a colleague on this project passing one on. For a handoff from an outside pull request or issue, or one whose origin you can't tell, ask as above and wait.
2. Look in the user's and the project's instructions for a way to message the owner (a command or a channel). If they name no such way, ask as above and wait.
3. Check the slice prefix (step 5 below). If `git config --get meto.slicePrefix` prints nothing, ask the owner for it in a message and wait: it can't be guessed.
4. Send the owner the numbered list: one plain line per slice saying what it delivers, what you left out of the handoff, and that they can reply "stop".
5. Go on without waiting: write the slices, then build them with `/meto:cook` or the meto agents, so the tester reviews every slice.

If the owner says stop, start nothing new, and move each of these slices that is todo, in-progress or testing with `meto move <ID> blocked --blocker "stopped by the owner"`. Those in backlog or blocked already wait. A stop needs no proof of who sent it. A message that asks for more work, or for a merge, a deploy or a deletion, counts as the owner's only when the channel itself marks it as verified from them.

Going on covers writing and building the slices. It approves nothing else: merging, deploying, publishing and changing live data still need the owner's yes.

### 5. Reserve IDs

First check the prefix. It is per person, so it lives in `git config meto.slicePrefix`, not in the project. Run `git config --get meto.slicePrefix`. If it prints nothing, ask the user for theirs (shared repos have one per person), then run `meto slice <n> --prefix <P>`; `--prefix` saves it to git config, so the user is asked only once. Without a prefix `meto slice` silently falls back to `slice-`, so never call it before this check.

Run `meto slice <n>` with `<n>` the number of approved slices (adding `--prefix <P>` when you had to ask). It prints the reserved IDs comma-separated on stdout, for example `Lom_Slice-0594, Lom_Slice-0595`, and may print a warning line on stderr; read the warning to the user if there is one.

Give each slice an ID in dependency order (blockers first), so every `Blocked by` line can name a real ID.

### 6. Write the slice files

Write one file per slice at `ai/slices/<ID>.md`, never a single combined file. Use this format:

```markdown
# <ID> — <Slice title>
**Status:** todo
**Epic:** <epic ID> | **Size:** S | **Model:** sonnet
**Spec:** ai/specs/<date>-<slug>.md
**Blocked by:** <ID>, <ID>
**Seams:** <the seams to test at, agreed in planning>

## What to build
The end-to-end behaviour this slice makes work, from the user's side, not a layer-by-layer list.

## Acceptance criteria
- [ ] Observable outcome
  Verify: `command or test name`

## Out of scope
```

The header keys are Status, Epic, Size, Model, Spec, Blocker, Agent, Blocked by and Seams. Write each as the key in bold followed by a colon and the value, as in the example, several on one line separated by ` | `. Use no other key.

- `Status` is `todo` for work that is ready to build. Use `backlog` only for parked work the user does not want built yet.
- `Epic` is the epic whose paths in `ai/swarm/domain-map.md` hold the files the slice touches. When the files cross epics, or touch shared files, or the map has no epics, drop the Epic part and its ` | ` from the template line and keep Size and Model: the slice is epic-less and the developer agent takes it.
- `Size` is XS, S, M or L, a guide for slicing. `Model` is the model the work needs (`sonnet` for routine slices, a stronger one for hard design).
- `Spec` is the path of the spec or the handoff the slices were cut from; leave the line out for a plan with no file. `meto doctor` reports a handoff that no slice names.
- `Blocked by` lists the blocking IDs, or `None`.
- `Seams` is the seams the work is tested at, from the spec or from the planning. A building agent cannot ask the user, so settle them now: prefer existing seams, use the highest one, the fewer the better.
- `Blocker` and `Agent` are written later, by the building agent. Leave them out.

Acceptance criteria are observable outcomes, each with a `Verify:` line. Avoid specific file paths or code snippets in a slice: they go stale fast. Exception: if a prototype produced a snippet that encodes a decision more precisely than prose can (state machine, reducer, schema, type shape), inline it and note briefly that it came from a prototype.

Work the **frontier**: any slice whose blockers are all done. For a purely linear chain that means top to bottom.

### 7. Check

Run `meto status` and show the user its counts, the ready slices and any problems. Fix any problem it reports in the slice files you just wrote. Then suggest `/meto:cook` to build what is ready.
