/** The board as lines of text: a top bar, column headings, cards in boxes, a footer. */
import type { Slice } from "../slices/types.js";
import { cardHeight, cardLines, drawCard, textWidth } from "./card.js";
import { Canvas, segWidth, type Seg } from "./canvas.js";
import { backlogCount, boardColumns, type Board, type Column, type View } from "./columns.js";
import { normalize, type Selection } from "./keys.js";
import { colorMode, type Tone } from "./paint.js";
import { cardRounds } from "./rounds.js";
import { cutEnd, width } from "./text.js";

export { sgr } from "./paint.js";

export interface Size {
  columns: number;
  rows: number;
}

export interface FrameOptions {
  /** Paint with terminal colour codes; off, the frame is plain text. */
  color?: boolean;
  /** Where COLORTERM is read from; process.env when absent. */
  env?: Record<string, string | undefined>;
  /** The time the frame is drawn at; now when absent. */
  now?: Date;
  /** The live board says so beside the time. */
  live?: boolean;
}

/** Spaces between two columns. */
const GAP = 2;
/** The widest a column with cards gets. */
const MAX_COLUMN = 40;
/** Narrower than this, a card cannot show its text, so the board says so instead. */
const MIN_CARD = 10;
/** Fewer rows than this leave no room for a card. */
const MIN_ROWS = 12;
/** Rows above the cards: top bar, an empty row, headings, underline, "↑ n more". */
const TOP = 5;
/** Rows below them: "↓ n more" and the footer. */
const BELOW = 2;
const TOO_NARROW = "meto board: widen the terminal to see the board";
const TOO_SHORT = "meto board: make the terminal taller to see the board";

const KEYS: Record<View, string> = {
  board: "←→ column  ↑↓ card  enter open  b backlog  o edit  q quit",
  backlog: "↑↓ card  enter open  b board  o edit  q quit",
};
/** Short headings for narrow columns. */
const SHORT: Record<string, string> = { Building: "Build", Testing: "Test", "Needs you": "You" };

interface Place {
  x: number;
  w: number;
}

/** A column's cards as drawn at its width: their lines and heights. */
interface Stack {
  lines: Seg[][][];
  heights: number[];
  /** Rows all of them take, one empty row between two. */
  total: number;
}

const emptyWidth = (c: Column): number => width(c.title) + 2 + String(c.count).length;

/** Empty columns shrink to their heading and count; the others share the rest, at most 40 each. Undefined when cards would not fit. */
function layout(columns: Column[], total: number): Place[] | undefined {
  const busy = columns.filter((c) => c.cards.length > 0).length;
  const rest = total - 2 - GAP * (columns.length - 1) - columns.reduce((sum, c) => sum + (c.cards.length > 0 ? 0 : emptyWidth(c)), 0);
  const share = busy > 0 ? Math.min(MAX_COLUMN, Math.floor(rest / busy)) : 0;
  if (rest < 0 || (busy > 0 && share < MIN_CARD)) return undefined;
  let x = 1;
  return columns.map((c) => {
    const place = { x, w: c.cards.length > 0 ? share : emptyWidth(c) };
    x += place.w + GAP;
    return place;
  });
}

function stackOf(column: Column, w: number, board: Board, now: Date): Stack {
  const info = (s: Slice) => ({ waiting: column.waiting?.get(s.id) ?? [], rounds: cardRounds(s, board.rounds.get(s.id)), now });
  const lines = column.cards.map((s) => cardLines(s, info(s), textWidth(w)));
  const heights = lines.map(cardHeight);
  return { lines, heights, total: heights.reduce((sum, h) => sum + h + 1, -1) };
}

function countSegs(board: Board): Seg[] {
  const [ready, building, testing, needsYou, done] = boardColumns(board, "board").map((c) => c.count);
  const segs: Seg[] = [];
  const add = (count: number, label: string, fg: Tone): void => {
    if (segs.length > 0) segs.push({ text: "  " });
    segs.push({ text: String(count), style: { fg, bold: true } }, { text: ` ${label}`, style: { fg: "faint" } });
  };
  add(ready, "ready", "cyan");
  add(building, "building", "accent");
  add(testing, "testing", "yellow");
  add(needsYou, "need you", needsYou > 0 ? "red" : "faint");
  add(done, "done", "green");
  const backlog = backlogCount(board);
  if (backlog > 0) add(backlog, "backlog", "dim");
  return segs;
}

/** The `meto` pill, the project and its branch; the counts on the right when they fit. */
function topBar(canvas: Canvas, board: Board): void {
  let x = canvas.put(1, 0, " meto ", { fg: "pill", bg: "accent", bold: true });
  x = canvas.put(x + 1, 0, board.project, { fg: "text", bold: true });
  if (board.branch) x = canvas.put(x + 1, 0, `· ${board.branch}`, { fg: "faint" });
  const counts = countSegs(board);
  const right = canvas.width - 1 - segWidth(counts);
  if (right >= x + 2) canvas.line(right, 0, counts);
}

/** Name, subtitle when it fits, count on the right, and the underline: violet under the selection, red under a busy Needs you. */
function heading(canvas: Canvas, column: Column, place: Place, look: { selected: boolean; hot: boolean }): void {
  const count = String(column.count);
  const empty = column.cards.length === 0;
  const full = width(column.title) + 1 + count.length <= place.w;
  const name = cutEnd(full ? column.title : (SHORT[column.title] ?? column.title), place.w - count.length - 1);
  const end = canvas.put(place.x, 2, name, { fg: look.hot ? "red" : empty ? "dim" : "text", bold: !empty });
  const sub = column.subtitle ?? "";
  if (!empty && full && sub && end + 1 + width(sub) + 2 + count.length <= place.x + place.w) canvas.put(end + 1, 2, sub, { fg: "faint" });
  canvas.put(place.x + place.w - count.length, 2, count, { fg: look.hot ? "red" : "faint" });
  canvas.put(place.x, 3, "─".repeat(place.w), { fg: look.selected ? "accent" : look.hot ? "redLine" : "line" });
}

/** The cards that fit between `top` and `bottom`, scrolled so that the selected one is in view, with "↑ n more" and "↓ n more". */
function drawColumn(canvas: Canvas, column: Column, place: Place, stack: Stack, selected: number, area: { top: number; bottom: number }): void {
  const { heights } = stack;
  const rowsFor = (a: number, b: number): number => heights.slice(a, b + 1).reduce((sum, h) => sum + h + 1, -1);
  let first = 0;
  while (first < selected && rowsFor(first, selected) > area.bottom - area.top + 1) first++;
  const end = place.x + place.w;
  if (first > 0) canvas.put(place.x + 1, area.top - 1, `↑ ${first} more`, { fg: "faint" }, end);
  let y = area.top;
  let k = first;
  for (; k < column.cards.length; k++) {
    if (k > first && y + heights[k] - 1 > area.bottom) break;
    const look = { selected: k === selected, faded: column.cards[k].status === "done" && k !== selected };
    drawCard(canvas, { x: place.x, y, w: place.w, bottom: area.bottom }, stack.lines[k], look);
    y += heights[k] + 1;
  }
  if (k < column.cards.length) canvas.put(place.x + 1, area.bottom + 1, `↓ ${column.cards.length - k} more`, { fg: "faint" }, end);
}

function footer(canvas: Canvas, view: View, now: Date, live: boolean): void {
  const y = canvas.height - 1;
  const end = canvas.put(1, y, cutEnd(KEYS[view], canvas.width - 2), { fg: "faint" });
  const time = `${live ? "live · " : ""}${now.toTimeString().slice(0, 5)}`;
  const at = canvas.width - 1 - width(time);
  if (at >= end + 2) canvas.put(at, y, time, { fg: "faint" });
}

const message = (text: string, size: Size): string[] => [cutEnd(text, size.columns)].slice(0, Math.max(Math.min(size.rows, 1), 0));

/**
 * The board as lines of text, one per row: `size.rows` of them, or as many as the cards need when rows is Infinity.
 * No line is wider than `size.columns`. With colour off there is no escape code in it.
 */
export function renderFrame(board: Board, size: Size, selection: Selection, options: FrameOptions = {}): string[] {
  const sel = normalize(board, selection);
  const columns = boardColumns(board, sel.view);
  const places = layout(columns, size.columns);
  if (!places) return message(TOO_NARROW, size);
  const now = options.now ?? new Date();
  const stacks = columns.map((c, i) => stackOf(c, places[i].w, board, now));
  const rows = Number.isFinite(size.rows) ? size.rows : TOP + Math.max(0, ...stacks.map((s) => s.total)) + BELOW;
  if (Number.isFinite(size.rows) && rows < MIN_ROWS) return message(TOO_SHORT, size);

  const canvas = new Canvas(size.columns, rows);
  topBar(canvas, board);
  const area = { top: TOP, bottom: rows - 1 - BELOW };
  columns.forEach((c, i) => {
    const selected = i === sel.column && c.cards.length > 0;
    heading(canvas, c, places[i], { selected, hot: c.title === "Needs you" && c.cards.length > 0 });
    drawColumn(canvas, c, places[i], stacks[i], selected ? sel.card : -1, area);
  });
  footer(canvas, sel.view, now, options.live ?? false);
  return canvas.lines(colorMode(options.color ?? false, options.env ?? process.env));
}
