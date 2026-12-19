import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { runGit } from "../git.js";
import { readSlices } from "../slices/read.js";
import type { Slice } from "../slices/types.js";
import type { Finding } from "./finding.js";

/** How far back commits are read: enough for open slices, quick on a long history. */
const MAX_COMMITS = "1000";

/** Everything outside ai/ that is not only text. */
const CODE = [".", ":(exclude)ai", ":(exclude)*.md"];

interface Commit {
  sha: string;
  subject: string;
}

/** Newest first, as git lists them: a revert takes out itself and the next older commit with its title. */
function withoutReverted(commits: Commit[]): Commit[] {
  const reverted: string[] = [];
  return commits.filter(({ subject }) => {
    const index = reverted.indexOf(subject);
    if (index >= 0) {
      reverted.splice(index, 1);
      return false;
    }
    const title = /^Revert "(.*)"$/.exec(subject)?.[1];
    if (title !== undefined) reverted.push(title);
    return title === undefined;
  });
}

/** The commits `git log` lists for these arguments, without reverted ones; none without git or commits. */
async function log(root: string, args: string[]): Promise<Commit[]> {
  try {
    const out = await runGit(["log", "-n", MAX_COMMITS, "--format=%H %s", ...args], root);
    const commits = out
      .split(/\r?\n/)
      .filter((line) => line.includes(" "))
      .map((line) => ({ sha: line.slice(0, line.indexOf(" ")), subject: line.slice(line.indexOf(" ") + 1) }));
    return withoutReverted(commits);
  } catch {
    return [];
  }
}

/** Whether a code commit's first line names the slice. Commits up to the one that wrote the slice file only planned it. */
async function hasCode(root: string, commits: Commit[], slice: Slice): Promise<boolean> {
  if (!commits.some((c) => names(c.subject, slice.id))) return false;
  const [written] = await log(root, ["--diff-filter=A", "--", slice.file]);
  const later = written === undefined ? commits : await log(root, [`${written.sha}..HEAD`, "--", ...CODE]);
  return later.some((c) => names(c.subject, slice.id));
}

const names = (text: string, id: string): boolean =>
  new RegExp(`(?<![\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(text);

/** Waiting to be built, with no sign that meto's agents worked on it. */
const untouched = (s: Slice): boolean =>
  (s.status === "todo" || s.status === "backlog") && s.commits.length === 0 && s.history.length === 0;

/** Whether an agent handed the slice back (`meto move` leaves these lines), so its commits are explained. */
async function handedBack(root: string, slice: Slice): Promise<boolean> {
  return /^(INTERRUPTED|NEEDS RE-SLICING):/m.test(await readFile(join(root, slice.file), "utf8"));
}

/** Slices that still wait to be built although code commits name them: built by hand, so no tester saw them. */
export async function checkUnreviewed(root: string): Promise<Finding[]> {
  const waiting = (await readSlices(root)).open.filter(untouched);
  if (waiting.length === 0) return [];
  const commits = await log(root, ["--", ...CODE]);
  const ids: string[] = [];
  for (const s of waiting) if ((await hasCode(root, commits, s)) && !(await handedBack(root, s))) ids.push(s.id);
  if (ids.length === 0) return [];
  return [
    {
      problem: `Code was committed for slices that still wait to be built: ${ids.join(", ")}.`,
      means: "they may have been built by hand, outside /meto:cook. Then the tester has not checked that code.",
      fix: "if so, run `/meto:cook` (first `meto move <ID> todo` for one in backlog): it builds what is missing and sends each slice through the tester. If cook does not start, restart Claude Code first: the plugin loads only in a new session.",
    },
  ];
}
