import { runGit } from "../git.js";
import { readSlices } from "../slices/read.js";
import type { Slice } from "../slices/types.js";
import type { Finding } from "./finding.js";

/** How far back commits are read: enough for open slices, quick on a long history. */
const MAX_COMMITS = "1000";

/** The messages of recent commits that touch something outside ai/; none without git or commits. */
async function codeCommitMessages(root: string): Promise<string> {
  try {
    return await runGit(["log", "-n", MAX_COMMITS, "--format=%B", "--", ".", ":(exclude)ai"], root);
  } catch {
    return "";
  }
}

const names = (text: string, id: string): boolean =>
  new RegExp(`(?<![\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(text);

/** Waiting to be built, with no sign that meto's agents worked on it. */
const untouched = (s: Slice): boolean =>
  (s.status === "todo" || s.status === "backlog") && s.commits.length === 0 && s.history.length === 0;

/** Slices that still wait to be built although code commits name them: built by hand, so no tester saw them. */
export async function checkUnreviewed(root: string): Promise<Finding[]> {
  const waiting = (await readSlices(root)).open.filter(untouched);
  if (waiting.length === 0) return [];
  const messages = await codeCommitMessages(root);
  const ids = waiting.map((s) => s.id).filter((id) => names(messages, id));
  if (ids.length === 0) return [];
  return [
    {
      problem: `Code was committed for slices that still wait to be built: ${ids.join(", ")}.`,
      means: "they look built by hand, outside /meto:cook, so the tester has not checked that code.",
      fix: "run `/meto:cook`: it builds what is missing and sends each slice through the tester. If cook does not start, restart Claude Code first: the plugin loads only in a new session.",
    },
  ];
}
