/** Rounds and budgets: what a slice file's `Commits:` line and `## History` section say. */

export type GateResult = "PASS" | "FAIL";
export type ScoreResult = "PASS" | "CONDITIONAL PASS" | "FAIL";

export interface RoundEntry {
  kind: "round";
  round: number;
  gate: GateResult | undefined;
  gateFile: string | undefined;
  score: ScoreResult | undefined;
  scoreFile: string | undefined;
}

/** Marks where a new budget of rounds starts (after a blocker was answered). */
export interface BudgetEntry {
  kind: "budget";
}

export type HistoryEntry = RoundEntry | BudgetEntry;

export const BUDGET_MARKER = "New budget";

/** Rounds a slice gets per budget; the move that ends the last one blocks the slice. */
export const ROUND_LIMIT = 3;

const ROUND_RE = /^[-*]\s*Round\s+(\d+)\s*:(.*)$/i;
const GATE_RE = /gate\s+(PASS|FAIL)(?:\s*\(([^)]*)\))?/i;
const SCORE_RE = /score\s+(CONDITIONAL PASS|PASS|FAIL)(?:\s*\(([^)]*)\))?/i;
const BUDGET_RE = /^[-*]\s*New budget\b/i;

/** Commit SHAs from the first `Commits:` line, in written order (last one last). */
export function parseCommits(lines: string[]): string[] {
  for (const line of lines) {
    const m = /^Commits:\s*(.*)$/.exec(line);
    if (m) return m[1].split(/[,\s]+/).filter((s) => s !== "");
  }
  return [];
}

/** The date the first `Validated:` line starts with (`Validated: 2026-12-14 | Result: PASS | ...`), or undefined. */
export function parseValidated(lines: string[]): string | undefined {
  for (const line of lines) {
    const m = /^Validated:\s*([^\s|]+)/.exec(line);
    if (m) return m[1];
  }
  return undefined;
}

/** The result the first `Validated:` line records (`Validated: 2026-12-14 | Result: CONDITIONAL PASS | ...`), or undefined. */
export function parseValidatedResult(lines: string[]): ScoreResult | undefined {
  const line = lines.find((l) => /^Validated:/.test(l));
  const m = /\|\s*Result:\s*(CONDITIONAL PASS|PASS|FAIL)\b/i.exec(line ?? "");
  return m ? (m[1].toUpperCase() as ScoreResult) : undefined;
}

/** Entries of the `## History` section, in file order. Lines that are not rounds or markers are ignored. */
export function parseHistory(lines: string[]): HistoryEntry[] {
  const start = lines.findIndex((l) => /^##\s+History\s*$/i.test(l));
  if (start < 0) return [];
  const entries: HistoryEntry[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    if (BUDGET_RE.test(line)) {
      entries.push({ kind: "budget" });
      continue;
    }
    const m = ROUND_RE.exec(line);
    if (!m) continue;
    const gate = GATE_RE.exec(m[2]);
    const score = SCORE_RE.exec(m[2]);
    entries.push({
      kind: "round",
      round: Number(m[1]),
      gate: gate ? (gate[1].toUpperCase() as GateResult) : undefined,
      gateFile: gate?.[2]?.trim() || undefined,
      score: score ? (score[1].toUpperCase() as ScoreResult) : undefined,
      scoreFile: score?.[2]?.trim() || undefined,
    });
  }
  return entries;
}

/** Round entries after the last budget marker, in file order. */
export function budgetRounds(history: HistoryEntry[]): RoundEntry[] {
  let rounds: RoundEntry[] = [];
  for (const e of history) rounds = e.kind === "budget" ? [] : [...rounds, e];
  return rounds;
}

/** The round the slice is in: one more than the highest round in History, so numbers never restart (D027). No History is round 1. */
export function currentRound(history: HistoryEntry[]): number {
  let highest = 0;
  for (const e of history) if (e.kind === "round") highest = Math.max(highest, e.round);
  return highest + 1;
}

/** The round within the current budget (1 to ROUND_LIMIT): rounds after the last budget marker, plus one. */
export function budgetRound(history: HistoryEntry[]): number {
  return budgetRounds(history).length + 1;
}

/** A History line for a finished round, the shape `parseHistory` reads. */
export function formatRoundLine(entry: Omit<RoundEntry, "kind">): string {
  const parts: string[] = [];
  if (entry.gate) parts.push(`gate ${entry.gate}${entry.gateFile ? ` (${entry.gateFile})` : ""}`);
  if (entry.score) parts.push(`score ${entry.score}${entry.scoreFile ? ` (${entry.scoreFile})` : ""}`);
  return `- Round ${entry.round}: ${parts.join("; ")}`;
}

export const formatBudgetLine = (): string => `- ${BUDGET_MARKER}`;
