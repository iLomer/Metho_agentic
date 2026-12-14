import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { CODE_STANDARDS, COMMUNITY_AGENT } from "./moves.js";
import { ARCHIVE, errText, isMissing, readText } from "./probe.js";

const OLD_RULE_MARKERS = [
  "<!-- agent: meto-",
  "tasks-todo.md",
  "tasks-in-progress.md",
  "tasks-in-testing.md",
  "tasks-done.md",
  "tasks-backlog.md",
  "@meto-developer",
  "@meto-tester",
  "@meto-pm",
];

const guidelinesNote = (file: string) =>
  `${file}: mentions code-guidelines.md, which migrate renames to ${CODE_STANDARDS}; update the reference.`;

/**
 * Notes for `.claude/rules/*.md` files written for 0.x and for mentions of
 * code-guidelines.md in CLAUDE.md and the rule files. These are the user's
 * files: migrate never moves or edits them.
 */
export async function ruleNotes(
  root: string,
  claudeMd: string | undefined,
  archived: Map<string, string>,
  problems: string[],
): Promise<string[]> {
  const notes: string[] = [];
  if (claudeMd?.includes("code-guidelines.md")) notes.push(guidelinesNote("CLAUDE.md"));
  let names: string[] = [];
  try {
    names = (await readdir(join(root, ".claude/rules"))).filter((n) => n.endsWith(".md")).sort();
  } catch (error) {
    if (!isMissing(error)) problems.push(`.claude/rules: cannot read folder (${errText(error)})`);
  }
  for (const name of names) {
    const rel = `.claude/rules/${name}`;
    if (archived.has(rel)) continue;
    const text = await readText(root, rel, problems);
    if (text === undefined) continue;
    if (OLD_RULE_MARKERS.some((m) => text.includes(m))) {
      notes.push(
        `${rel}: written for meto 0.x (column files / 0.x agents); 2.0 agents will read it too. Archive it to ${ARCHIVE}/.claude/rules/ or update it.`,
      );
    }
    if (text.includes("code-guidelines.md")) notes.push(guidelinesNote(rel));
  }
  return notes;
}

/** A note when the community agent, which migrate keeps, still points at 0.x files or agents. */
export async function communityNote(root: string, problems: string[]): Promise<string | undefined> {
  const text = await readText(root, COMMUNITY_AGENT, problems);
  if (text === undefined) return undefined;
  const found = ["ai/tasks/", ...OLD_RULE_MARKERS].filter((m) => text.includes(m));
  return found.length === 0
    ? undefined
    : `${COMMUNITY_AGENT}: kept (meto 2.0 has no community agent). It still mentions meto 0.x files or agents (${found.join(", ")}): update them.`;
}
