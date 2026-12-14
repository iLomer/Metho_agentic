/** A grid of screen cells the board draws on, then turns into lines of text: nothing drawn can pass its edges. */
import { sgrOf, type ColorMode, type Style } from "./paint.js";
import { charWidth, clean } from "./text.js";

/** Text in one style. */
export interface Seg {
  text: string;
  style?: Style;
}

interface Cell {
  /** "" for the second half of a wide character. */
  ch: string;
  style: Style | undefined;
}

const blank = (): Cell => ({ ch: " ", style: undefined });

export const segWidth = (segs: Seg[]): number => segs.reduce((n, s) => n + [...s.text].reduce((w, ch) => w + charWidth(ch), 0), 0);

export class Canvas {
  private readonly rows: Cell[][];

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.rows = Array.from({ length: height }, () => Array.from({ length: width }, blank));
  }

  /** Draws `text` from column `x` on row `y`, stopping before column `end`; returns the column after it. */
  put(x: number, y: number, text: string, style?: Style, end = this.width): number {
    const row = this.rows[y];
    const stop = Math.min(end, this.width);
    for (const ch of clean(text)) {
      const w = charWidth(ch);
      if (w === 0) continue;
      if (x + w > stop) break;
      if (row && x >= 0) {
        row[x] = { ch, style };
        if (w === 2) row[x + 1] = { ch: "", style };
      }
      x += w;
    }
    return x;
  }

  /** Paints a `w` by `h` block from (x, y) with spaces in `style` (a background). */
  fill(x: number, y: number, w: number, h: number, style: Style): void {
    for (let row = y; row < y + h; row++) this.put(x, row, " ".repeat(Math.max(w, 0)), style);
  }

  /** Draws the segments one after another from column `x`, at most `max` columns; returns the columns drawn. */
  line(x: number, y: number, segs: Seg[], max = this.width): number {
    let at = x;
    for (const s of segs) at = this.put(at, y, s.text, s.style, x + max);
    return at - x;
  }

  /** The rows as text, trailing blanks removed (painted ones only without colour); with colour, each style change starts with its escape code. */
  lines(mode: ColorMode): string[] {
    return this.rows.map((row) => this.render(row, mode));
  }

  private render(row: Cell[], mode: ColorMode): string {
    let last = row.length - 1;
    while (last >= 0 && row[last].ch === " " && (mode === "none" || !row[last].style?.bg)) last--;
    let out = "";
    let current: string | undefined;
    for (let i = 0; i <= last; i++) {
      const cell = row[i];
      // Half a wide character (its other half drawn over) shows as a space.
      const whole = cell.ch === "" ? false : charWidth(cell.ch) < 2 || row[i + 1]?.ch === "";
      if (cell.ch === "" && charWidth(row[i - 1]?.ch ?? " ") === 2) continue;
      const code = sgrOf(cell.style, mode);
      if (code !== current) {
        out += code;
        current = code;
      }
      out += whole ? cell.ch : " ";
    }
    return mode !== "none" && current !== undefined && current !== "\u001b[0m" ? out + "\u001b[0m" : out;
  }
}
