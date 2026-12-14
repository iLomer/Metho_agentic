/** A markdown table drawn as aligned columns: the header bold, a rule under it, rubric scores and verdicts coloured. */
import type { Seg } from "./canvas.js";
import type { Tone } from "./paint.js";
import { pad, width } from "./text.js";

/** `|---|:--:|`: the row under the header. */
const SEPARATOR = /^\s*\|[\s:|-]+\|\s*$/;
const GAP = "   ";
/** A column gives way down to this width, no further. */
const MIN_CELL = 4;

/** Each row's cells, trimmed, without bold marks or backticks; the separator row left out. */
function cellsOf(rows: string[]): string[][] {
  return rows
    .filter((r) => !SEPARATOR.test(r))
    .map((r) =>
      r
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((c) => c.trim().replace(/\*\*/g, "").replace(/`/g, "")),
    );
}

/** Green for a score of 3, PASS and exit 0; yellow for 2 and CONDITIONAL PASS; red for 1 and FAIL. */
function tone(cell: string): Tone {
  if (/^(3|PASS|0)$/.test(cell)) return "green";
  if (/^(2|CONDITIONAL PASS)$/.test(cell)) return "yellow";
  if (/^(1|FAIL)$/.test(cell)) return "red";
  return "text";
}

const totalWidth = (widths: number[]): number => widths.reduce((a, b) => a + b, 0) + GAP.length * Math.max(widths.length - 1, 0);

/** Column widths that fit `w`: the widest column gives way first, none below 4. */
function widthsOf(cells: string[][], w: number): number[] {
  const n = Math.max(...cells.map((r) => r.length));
  const widths = Array.from({ length: n }, (_, i) => Math.max(...cells.map((r) => width(r[i] ?? ""))));
  while (totalWidth(widths) > w) {
    const i = widths.indexOf(Math.max(...widths));
    if (widths[i] <= MIN_CELL) break;
    widths[i]--;
  }
  return widths;
}

/** The table's rows as lines at most `w` wide (cells cut with "…" when needed), a rule under the first. */
export function tableLines(rows: string[], w: number): Seg[][] {
  const cells = cellsOf(rows);
  if (cells.length === 0) return [];
  const widths = widthsOf(cells, w);
  const out: Seg[][] = [];
  cells.forEach((row, j) => {
    const segs: Seg[] = [];
    widths.forEach((cw, i) => {
      if (i > 0) segs.push({ text: GAP });
      const cell = row[i] ?? "";
      segs.push({ text: pad(cell, cw), style: j === 0 ? { fg: "dim", bold: true } : { fg: i === 0 ? "text" : tone(cell) } });
    });
    out.push(segs);
    if (j === 0) out.push([{ text: "─".repeat(Math.min(w, totalWidth(widths))), style: { fg: "line" } }]);
  });
  return out;
}
