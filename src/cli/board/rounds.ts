/** A card's rounds: from History, and from the round files where History does not have them. */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { GateResult, ScoreResult } from "../slices/history.js";
import { parseGateVerdict, parseScoreResult } from "../slices/round-files.js";
import type { Slice } from "../slices/types.js";

/** One round on a card: its gate and review verdicts, undefined when not run (or not known). */
export interface RoundView {
  round: number;
  gate: GateResult | undefined;
  review: ScoreResult | undefined;
}

export interface RoundFile {
  round: number;
  kind: "gate" | "review";
}

/**
 * What a rubric file name says after `<slice>-`: `gate-<n>.md` and `score-<n>.md`, and the 2.0 names
 * `score.md` (round 1), `retest-score.md` (round 2) and `retest-<n>-score.md` (round n+1).
 */
export function roundFile(rest: string): RoundFile | undefined {
  let m = /^gate-(\d+)\.md$/.exec(rest);
  if (m) return { round: Number(m[1]), kind: "gate" };
  if ((m = /^score-(\d+)\.md$/.exec(rest))) return { round: Number(m[1]), kind: "review" };
  if (rest === "score.md") return { round: 1, kind: "review" };
  if (rest === "retest-score.md") return { round: 2, kind: "review" };
  if ((m = /^retest-(\d+)-score\.md$/.exec(rest))) return { round: Number(m[1]) + 1, kind: "review" };
  return undefined;
}

/** The slice a rubric file belongs to (IDs hold dashes, so each dash is tried) and what the file is. */
function matchFile(name: string, ids: Set<string>): (RoundFile & { id: string }) | undefined {
  for (let i = name.indexOf("-"); i > 0; i = name.indexOf("-", i + 1)) {
    const id = name.slice(0, i);
    const file = ids.has(id) ? roundFile(name.slice(i + 1)) : undefined;
    if (file) return { id, ...file };
  }
  return undefined;
}

/** A 2.0 score file has no Result line: its verdict is the line after `## Outcome`. */
export function reviewVerdict(text: string): ScoreResult | undefined {
  const outcome = /^##\s*Outcome[ \t]*\r?\n(?:[ \t]*\r?\n)*[ \t]*\**(CONDITIONAL PASS|PASS|FAIL)\b/m.exec(text);
  return parseScoreResult(text) ?? (outcome?.[1] as ScoreResult | undefined);
}

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** The file names in `ai/rubric/`; none when the folder is missing. */
export async function rubricNames(root: string): Promise<string[]> {
  try {
    return await readdir(join(root, "ai/rubric"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Per slice ID, the rounds its files in `ai/rubric/` show, in round order. */
export async function readFileRounds(root: string, ids: string[]): Promise<Map<string, RoundView[]>> {
  const known = new Set(ids);
  const byId = new Map<string, Map<number, RoundView>>();
  for (const name of await rubricNames(root)) {
    const file = matchFile(name, known);
    if (!file) continue;
    const text = await readOptional(join(root, "ai/rubric", name));
    if (text === undefined) continue;
    const rounds = byId.get(file.id) ?? new Map<number, RoundView>();
    byId.set(file.id, rounds);
    const view = rounds.get(file.round) ?? { round: file.round, gate: undefined, review: undefined };
    if (file.kind === "gate") view.gate = parseGateVerdict(text)?.result;
    else view.review ??= reviewVerdict(text);
    rounds.set(file.round, view);
  }
  return new Map([...byId].map(([id, rounds]) => [id, [...rounds.values()].sort((a, b) => a.round - b.round)]));
}

function lastWithRound(rounds: RoundView[], round: number): RoundView | undefined {
  for (let i = rounds.length - 1; i >= 0; i--) if (rounds[i].round === round) return rounds[i];
  return undefined;
}

/** History's rounds, then what the files add; a slice being built or tested also shows its current round, not run yet. */
export function cardRounds(slice: Slice, files: RoundView[] = []): RoundView[] {
  const rounds: RoundView[] = slice.history.flatMap((e) => (e.kind === "round" ? [{ round: e.round, gate: e.gate, review: e.score }] : []));
  // Histories from before round numbers kept counting restart at 1: their order is the file's.
  const inOrder = rounds.every((r, i) => i === 0 || r.round > rounds[i - 1].round);
  for (const f of files) {
    const known = lastWithRound(rounds, f.round);
    if (!known) rounds.push({ ...f });
    else {
      known.gate ??= f.gate;
      known.review ??= f.review;
    }
  }
  if (inOrder) rounds.sort((a, b) => a.round - b.round);
  const last = rounds.at(-1);
  const closed = !last || last.gate === "FAIL" || last.review !== undefined;
  if ((slice.status === "in-progress" || slice.status === "testing") && closed) {
    rounds.push({ round: last ? last.round + 1 : slice.round, gate: undefined, review: undefined });
  }
  return rounds;
}
