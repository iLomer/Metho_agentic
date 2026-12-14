/** The opened card's parts on the canvas: the header, the file sidebar, the chosen file's pane with its scrollbar, the key hint. */
import { ROUND_LIMIT, type ScoreResult } from "../slices/history.js";
import type { Slice } from "../slices/types.js";
import { builder, day, dotTone, shortId } from "./card.js";
import type { Canvas, Seg } from "./canvas.js";
import { STATE, VERDICT_LOOK, type DetailFile } from "./file-view.js";
import type { Tone } from "./paint.js";
import { clean, cutEnd, width } from "./text.js";

/** Where the parts go on a terminal of a given size. */
export interface Geometry {
  /** Sidebar width, from column 1. */
  side: number;
  /** First column of the pane and its width. */
  x: number;
  pane: number;
  /** The empty row under the rule; files and text start on the row after it, down to `bottom`. */
  top: number;
  bottom: number;
  /** Rows of text the pane shows. */
  view: number;
}

/** The rule under the header: below the top bar, an empty row and three header lines. */
const RULE_ROW = 5;

export function geometry(columns: number, rows: number): Geometry {
  const side = Math.max(18, Math.min(26, Math.floor(columns * 0.2)));
  const top = RULE_ROW + 1;
  const bottom = rows - 3;
  return { side, x: side + 4, pane: columns - side - 8, top, bottom, view: Math.max(bottom - top, 0) };
}

/** What the header says besides the slice: the blockers it waits on, the time, the last review's verdict. */
export interface HeadFacts {
  waiting: string[];
  now: Date;
  review: ScoreResult | undefined;
}

/** The last commit, the passed day, what it waits on, the builder, or `needs your answer`. */
function metaLine(slice: Slice, facts: HeadFacts): Seg[] {
  const segs: Seg[] = [];
  const add = (text: string, fg: Tone): void => {
    if (segs.length > 0) segs.push({ text: "  ·  ", style: { fg: "faint" } });
    segs.push({ text: clean(text), style: { fg } });
  };
  const commit = slice.commits.at(-1);
  if (commit) add(`commit ${commit}`, "cyan");
  if (slice.status === "done") {
    const notes = (slice.validatedResult ?? facts.review) === "CONDITIONAL PASS";
    const date = day(slice.validated);
    add(`${notes ? "passed with notes" : "passed"}${date ? ` ${date}` : ""}`, notes ? "yellow" : "green");
  }
  if (facts.waiting.length > 0) add(`waits on ${facts.waiting.map(shortId).join(", ")}`, "yellow");
  if (slice.status === "in-progress") add(builder(slice.agent, facts.now), "accent");
  if (slice.status === "blocked") add("needs your answer", "red");
  return segs;
}

/** "● slice-030 · done · round 1 of 3 · M · opus", the title in bold, the meta line, a rule. */
export function drawHead(canvas: Canvas, slice: Slice, facts: HeadFacts): void {
  const max = canvas.width - 4;
  const about = [STATE[slice.status], `round ${slice.budgetRound} of ${ROUND_LIMIT}`, slice.epic, slice.size, slice.model].filter((p): p is string => !!p);
  canvas.line(2, 2, [
    { text: "● ", style: { fg: dotTone(slice, facts.waiting) } },
    { text: clean(slice.id), style: { fg: "dim", bold: true } },
    { text: clean(about.map((p) => ` · ${p}`).join("")), style: { fg: "faint" } },
  ], max);
  canvas.put(2, 3, cutEnd(clean(slice.title), max), { fg: "text", bold: true });
  canvas.line(2, 4, metaLine(slice, facts), max);
  canvas.put(1, RULE_ROW, "─".repeat(Math.max(canvas.width - 2, 0)), { fg: "line" });
}

type SideRow = { group: string } | { file: number };

/** Group headings with an empty row between groups, each file under its group. */
function sideRows(files: DetailFile[]): SideRow[] {
  const rows: SideRow[] = [];
  let group: string | undefined;
  files.forEach((f, i) => {
    if (f.group !== group) {
      if (group !== undefined) rows.push({ group: "" });
      rows.push({ group: f.group });
      group = f.group;
    }
    rows.push({ file: i });
  });
  return rows;
}

const fileTone = (file: DetailFile): Tone => (file.kind === "slice" || file.kind === "spec" ? "dim" : file.verdict ? VERDICT_LOOK[file.verdict].fg : "faint");

/** "▌ ● review   notes": a dot and word coloured by the verdict; the chosen file has a violet bar and a lighter background. */
function fileRow(canvas: Canvas, file: DetailFile, chosen: boolean, y: number, side: number): void {
  const bg: Tone = chosen ? "sideSel" : "side";
  const end = 1 + side;
  if (chosen) {
    canvas.fill(1, y, side, 1, { bg });
    canvas.put(1, y, "▌", { fg: "accent", bg });
  }
  const tone = fileTone(file);
  canvas.put(3, y, "● ", { fg: tone, bg }, end);
  const word = file.verdict ? VERDICT_LOOK[file.verdict].word : "";
  const wordAt = side - 1 - width(word);
  canvas.put(5, y, cutEnd(clean(file.label), wordAt - 6), { fg: chosen ? "text" : "dim", bg, bold: chosen }, end);
  if (word) canvas.put(wordAt, y, word, { fg: tone, bg }, end);
}

/** The files grouped as SLICE and ROUND n, scrolled so that the chosen one shows. */
export function drawSidebar(canvas: Canvas, files: DetailFile[], chosen: number, g: Geometry): void {
  canvas.fill(1, g.top, g.side, g.view + 1, { bg: "side" });
  const rows = sideRows(files);
  const at = rows.findIndex((r) => "file" in r && r.file === chosen);
  const first = Math.max(0, at - g.view + 1);
  rows.slice(first, first + g.view).forEach((row, i) => {
    const y = g.top + 1 + i;
    if ("file" in row) fileRow(canvas, files[row.file], row.file === chosen, y, g.side);
    else canvas.put(3, y, row.group, { fg: "faint", bg: "side", bold: true }, 1 + g.side);
  });
}

/** The pane's lines from `scroll`, and a scrollbar on the right when they do not all fit. */
export function drawPane(canvas: Canvas, lines: Seg[][], scroll: number, g: Geometry): void {
  lines.slice(scroll, scroll + g.view).forEach((line, j) => canvas.line(g.x, g.top + 1 + j, line, g.pane));
  if (lines.length <= g.view) return;
  const thumb = Math.max(1, Math.round((g.view * g.view) / lines.length));
  const from = Math.round(((g.view - thumb) * scroll) / (lines.length - g.view));
  for (let j = 0; j < g.view; j++) {
    const on = j >= from && j < from + thumb;
    canvas.put(canvas.width - 2, g.top + 1 + j, on ? "┃" : "│", { fg: on ? "dim" : "line" });
  }
}

/** The key hint, longest first: the first one that fits the width is shown. */
const HINTS = [
  "↑↓ file  pgup/pgdn j/k home/end scroll  o open in editor  esc back  q quit",
  "↑↓ file  pgup/pgdn j/k home/end scroll  o edit  esc back  q quit",
  "pgup/pgdn j/k home/end scroll  o edit  esc back  q quit",
  "pgup/pgdn j/k home/end scroll  esc back  q quit",
  "scroll pgup/pgdn j/k  q quit",
];

/** The key hint on the left, the time on the right when it fits. */
export function drawFooter(canvas: Canvas, now: Date, live: boolean): void {
  const y = canvas.height - 1;
  const room = canvas.width - 2;
  const hint = cutEnd(HINTS.find((h) => width(h) <= room) ?? HINTS[HINTS.length - 1], room);
  const end = canvas.put(1, y, hint, { fg: "faint" });
  const time = `${live ? "live · " : ""}${now.toTimeString().slice(0, 5)}`;
  const at = canvas.width - 1 - width(time);
  if (at >= end + 2) canvas.put(at, y, time, { fg: "faint" });
}
