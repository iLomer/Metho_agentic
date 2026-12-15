/** Slices whose status does not match their files: a sign someone edited a status by hand. */
import { budgetRounds } from "./history.js";
import { readRoundFiles } from "./round-files.js";
import type { SliceSet } from "./read.js";
import type { Slice } from "./types.js";

const sameCommit = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a);

async function doneProblem(root: string, s: Slice): Promise<string | undefined> {
  const rounds = budgetRounds(s.history);
  const last = rounds[rounds.length - 1];
  // No History and a Validated line: done before gates and scores existed.
  if (last === undefined) return undefined;
  const files = await readRoundFiles(root, s.id, last.round);
  const lastCommit = s.commits[s.commits.length - 1];
  const gate = files.gate;
  const gateOk =
    typeof gate === "object" &&
    gate.result === "PASS" &&
    (lastCommit === undefined || (gate.commit !== undefined && sameCommit(gate.commit, lastCommit)));
  const scoreOk = files.score === "PASS" || files.score === "CONDITIONAL PASS";
  if (gateOk && scoreOk) return undefined;
  return `${s.id} is done but has no gate PASS for its last commit and a passing score in round ${last.round}`;
}

/** Problems for slices in testing with no commits, and done slices without a passing gate and score. */
export async function statusMismatches(root: string, set: SliceSet): Promise<string[]> {
  const problems: string[] = [];
  for (const s of set.open) {
    if (s.status === "testing" && s.commits.length === 0) problems.push(`${s.id} is in testing but has no Commits line`);
  }
  for (const s of set.done) {
    const problem = await doneProblem(root, s);
    if (problem !== undefined) problems.push(problem);
  }
  return problems;
}
