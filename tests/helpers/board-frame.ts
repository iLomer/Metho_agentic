/** Writing slices for the board and reading its frames back: columns by their underline, cards by their boxes, colours by position. */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readBoard } from "../../src/cli/commands/board.js";
import type { Board } from "../../src/cli/board/columns.js";
import { renderFrame, type FrameOptions, type Size } from "../../src/cli/board/frame.js";
import { applyKey, initialSelection, readKeys, type Selection } from "../../src/cli/board/keys.js";

/** The time frames are drawn at: 12:00 local time. */
export const NOW = new Date(2026, 11, 14, 12, 0);
export const WIDE: Size = { columns: 200, rows: 80 };
export const RIGHT = "\u001b[C";
export const LEFT = "\u001b[D";
export const UP = "\u001b[A";
export const DOWN = "\u001b[B";

export const sliceText = (id: string, status: string, extra = ""): string => `# ${id} — Title of ${id}\n**Status:** ${status}\n${extra}`;

/** A slice file; done ones go to ai/slices/done/. */
export async function writeSlice(root: string, id: string, status: string, extra = ""): Promise<void> {
  const folder = status === "done" ? "ai/slices/done" : "ai/slices";
  await mkdir(join(root, folder), { recursive: true });
  await writeFile(join(root, folder, `${id}.md`), sliceText(id, status, extra));
}

export async function writeRubric(root: string, name: string, text: string): Promise<void> {
  await mkdir(join(root, "ai/rubric"), { recursive: true });
  await writeFile(join(root, "ai/rubric", name), text);
}

/** One slice of each status, two ready, three done, one in the backlog. */
export async function everyStatus(root: string): Promise<void> {
  await writeSlice(root, "slice-001", "backlog");
  await writeSlice(root, "slice-002", "todo");
  await writeSlice(root, "slice-003", "todo");
  await writeSlice(root, "slice-004", "in-progress");
  await writeSlice(root, "slice-005", "testing");
  await writeSlice(root, "slice-006", "blocked", "**Blocker:** which date format?\n");
  for (const [n, date] of [["010", "2026-12-10"], ["011", "2026-12-11"], ["012", "2026-12-12"]]) {
    await writeSlice(root, `slice-${n}`, "done", `\nValidated: ${date} | Result: PASS | Score: s.md\n`);
  }
}

/** The selection after the terminal sends `input` (raw bytes, as a keypress arrives). */
export const press = (board: Board, selection: Selection, input: string): Selection =>
  readKeys(input).reduce((sel, key) => applyKey(board, sel, key), selection);

/** The project's frame after `keys`, drawn at NOW. */
export async function frameOf(root: string, size: Size = WIDE, options: FrameOptions = {}, keys = ""): Promise<string[]> {
  const board = await readBoard(root);
  return renderFrame(board, size, press(board, initialSelection(board), keys), { now: NOW, ...options });
}

export const stripAnsi = (s: string): string => s.replace(/\u001b\[[0-9;]*m/g, "");

const WIDE_CHAR = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/;

/** A line's screen cells: a wide character fills two, the second one "". */
export function screenCells(line: string): string[] {
  const cells: string[] = [];
  for (const ch of stripAnsi(line)) {
    cells.push(ch);
    if (WIDE_CHAR.test(ch)) cells.push("");
  }
  return cells;
}

export const screenWidth = (line: string): number => screenCells(line).length;

/** The row of column underlines: runs of ─ with spaces between. */
export const underlineRow = (frame: string[]): number => frame.findIndex((l) => /^ *─[─ ]*$/.test(stripAnsi(l)));

/** Each column's screen columns [from, to), read from its underline. */
export function spans(frame: string[]): [number, number][] {
  const out: [number, number][] = [];
  for (const m of stripAnsi(frame[underlineRow(frame)]).matchAll(/─+/g)) out.push([m.index, m.index + m[0].length]);
  return out;
}

const cut = (line: string, [from, to]: [number, number]): string => screenCells(line).slice(from, to).join("");

/** The headings as read: "Ready todo 3". */
export const headings = (frame: string[]): string[] => spans(frame).map((s) => cut(frame[underlineRow(frame) - 1], s).trim().replace(/\s+/g, " "));

function spanOf(frame: string[], name: string): [number, number] {
  const i = headings(frame).findIndex((h) => h.startsWith(name));
  if (i < 0) throw new Error(`no column ${name} in ${headings(frame).join(" | ")}`);
  return spans(frame)[i];
}

/** One column's rows under its underline as drawn, box lines included; the footer is left out. */
export const columnRows = (frame: string[], name: string): string[] => frame.slice(underlineRow(frame) + 1, -1).map((l) => cut(l, spanOf(frame, name)));

/** The text in one column, box lines removed, blank rows dropped. */
export const column = (frame: string[], name: string): string[] =>
  columnRows(frame, name).map((r) => r.replace(/[│╭╮╰╯─]/g, "").trim()).filter((t) => t !== "");

/** The cards of a column, each as its lines of text (blank rows dropped). */
export function cards(frame: string[], name: string): string[][] {
  const out: string[][] = [];
  let card: string[] | undefined;
  for (const row of columnRows(frame, name).map((r) => r.trim())) {
    if (row.startsWith("╭")) card = [];
    else if (row.startsWith("╰") && card) {
      out.push(card);
      card = undefined;
    } else if (card && row.replace(/│/g, "").trim()) card.push(row.replace(/^│|│$/g, "").trim());
  }
  if (card) out.push(card);
  return out;
}

/** The numbers on a column's cards, top to bottom. */
export const numbers = (frame: string[], name: string): string[] => cards(frame, name).map((c) => /^● (\S+)/.exec(c[0])?.[1] ?? "?");

/** A coloured line read cell by cell: each character and the escape parameters in force for it (one-column characters only). */
export function decode(line: string): { text: string; styles: string[] } {
  let text = "";
  const styles: string[] = [];
  let current = "";
  for (const m of line.matchAll(/\u001b\[([0-9;]*)m|([\s\S])/g)) {
    if (m[1] !== undefined) current = m[1];
    else {
      text += m[2];
      styles.push(current);
    }
  }
  return { text, styles };
}

/** The escape parameters on the first character of `needle` in the first line that has it after `from`, split on ";". */
export function styleOf(frame: string[], needle: string, from = 0): string[] {
  for (const line of frame.slice(from)) {
    const { text, styles } = decode(line);
    const at = text.indexOf(needle);
    if (at >= 0) return styles[at].split(";");
  }
  throw new Error(`"${needle}" is not in the frame`);
}

/** One column's rows decoded: text and escape parameters per cell (one-column characters only); the footer is left out. */
export function columnCells(frame: string[], name: string): { text: string; styles: string[] }[] {
  const [from, to] = spanOf(frame, name);
  return frame.slice(underlineRow(frame) + 1, -1).map((line) => {
    const { text, styles } = decode(line);
    return { text: text.slice(from, to), styles: styles.slice(from, to) };
  });
}

/** Per round row of a column, top to bottom: the last escape parameter (the basic background) of its gate and of its review badge. */
export function badgeColours(frame: string[], name: string): string[][] {
  return columnCells(frame, name)
    .filter((r) => /^│\s+R\d+ /.test(r.text))
    .map((r) => [r.text.indexOf(" gate "), r.text.indexOf(" review ")].map((at) => r.styles[at].split(";").at(-1) ?? ""));
}

/** Basic-colour frames (no COLORTERM) and 24-bit ones. */
export const BASIC: FrameOptions = { color: true, env: {} };
export const TRUECOLOR: FrameOptions = { color: true, env: { COLORTERM: "truecolor" } };
