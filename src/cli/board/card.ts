import type { GateResult, HistoryEntry, ScoreResult } from "../slices/history.js";
import type { Slice } from "../slices/types.js";
import { clean, cutEnd, cutStart, splitAt, width, wrap } from "./text.js";

/** How a line is painted when the board draws in colour. */
export type LineKind = "id" | "title" | "epic" | "chips" | "blocker" | "more" | "blank";

export interface CardLine {
  text: string;
  kind: LineKind;
}

/** A Blocker longer than this many lines ends in "…". */
const BLOCKER_LINES = 3;

const GATE_CHIP: Record<GateResult, string> = { PASS: "G✓", FAIL: "G✗" };
const SCORE_CHIP: Record<ScoreResult, string> = { PASS: "S✓", "CONDITIONAL PASS": "S~", FAIL: "S✗" };

/** "R2 G✓ S✗": the round, then its gate and score chips; a budget marker reads "new budget". */
function chipRow(entry: HistoryEntry): string {
  if (entry.kind === "budget") return "new budget";
  const chips = [`R${entry.round}`];
  if (entry.gate) chips.push(GATE_CHIP[entry.gate]);
  if (entry.score) chips.push(SCORE_CHIP[entry.score]);
  return chips.join(" ");
}

function blockerLines(blocker: string | undefined, size: number): string[] {
  const lines = wrap(`Blocker: ${clean(blocker ?? "") || "-"}`, size);
  if (lines.length <= BLOCKER_LINES) return lines;
  const kept = lines.slice(0, BLOCKER_LINES);
  kept[BLOCKER_LINES - 1] = cutEnd(`${kept[BLOCKER_LINES - 1]} ${lines[BLOCKER_LINES]}`, size);
  return kept;
}

/** A title over one line, or two when it is too long; only what does not fit in two is cut. */
function titleLines(title: string, size: number): string[] {
  if (width(title) <= size) return [title];
  let lines = wrap(title, size);
  if (lines.length === 1 || width(lines[0]) < Math.min(width(title), size) / 2) {
    const [first, rest] = splitAt(title, size);
    return [first, cutEnd(rest.trim(), size)];
  }
  if (lines.length > 2) lines = [lines[0], cutEnd(lines.slice(1).join(" "), size)];
  return lines;
}

/** A card's lines, each at most `size` columns wide: ID (its end kept), title, epic, one chip row per round, and a blocked slice's Blocker. */
export function cardLines(slice: Slice, size: number, waitingOn: string[] = []): CardLine[] {
  const lines: CardLine[] = [
    { text: cutStart(clean(slice.id), size), kind: "id" },
  ];
  for (const text of titleLines(clean(slice.title), size)) lines.push({ text, kind: "title" });
  if (slice.epic) lines.push({ text: cutEnd(clean(slice.epic), size), kind: "epic" });
  if (waitingOn.length > 0) lines.push({ text: cutEnd(clean(`waiting on ${waitingOn.join(", ")}`), size), kind: "epic" });
  for (const entry of slice.history) lines.push({ text: cutEnd(chipRow(entry), size), kind: "chips" });
  if (slice.status === "blocked") {
    for (const text of blockerLines(slice.blocker, size)) lines.push({ text, kind: "blocker" });
  }
  return lines;
}
