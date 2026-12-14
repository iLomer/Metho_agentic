import { cardLines, type CardLine, type LineKind } from "./card.js";
import { backlogCount, boardColumns, type Board, type Column, type View } from "./columns.js";
import { normalize, type Selection } from "./keys.js";
import { cutEnd, pad, width } from "./text.js";

export interface Size {
  columns: number;
  rows: number;
}

export interface FrameOptions {
  /** Paint with terminal colour codes; off, the frame is plain text. */
  color?: boolean;
}

interface Cell extends CardLine {
  selected: boolean;
}

type Kind = LineKind | "head";

const SEP = "│";
/** Narrower than this, a column cannot show a card, so the board says so instead. */
const MIN_COLUMN = 5;
const TOO_NARROW = "meto board: widen the terminal to see the board";

const BLANK: Cell = { text: "", kind: "blank", selected: false };

const SGR: Record<string, [number, number]> = {
  bold: [1, 22],
  dim: [2, 22],
  red: [31, 39],
  green: [32, 39],
  yellow: [33, 39],
  inverse: [7, 27],
};
export const sgr = (s: string, name: string): string => `\u001b[${SGR[name][0]}m${s}\u001b[${SGR[name][1]}m`;

function paint(text: string, kind: Kind): string {
  switch (kind) {
    case "chips":
      return text.replace(/✓/g, sgr("✓", "green")).replace(/✗/g, sgr("✗", "red")).replace(/~/g, sgr("~", "yellow"));
    case "id":
    case "head":
      return sgr(text, "bold");
    case "epic":
    case "more":
      return sgr(text, "dim");
    case "blocker":
      return sgr(text, "yellow");
    default:
      return text;
  }
}

/** Widths of `n` columns sharing `total` columns with a separator between each two; the first ones take the remainder. */
function columnWidths(total: number, n: number): number[] {
  const available = total - (n - 1);
  const base = Math.floor(available / n);
  return Array.from({ length: n }, (_, i) => base + (i < available - base * n ? 1 : 0));
}

/** One cell of `size` columns: a marker (">" on the selected card's ID), the text, a space before the next separator. */
function renderCell(cell: Cell, size: number, color: boolean, kind: Kind = cell.kind): string {
  const marker = cell.selected && cell.kind === "id" ? ">" : " ";
  const text = pad(cell.text, size - 2);
  if (!color) return `${marker}${text} `;
  const painted = `${marker}${paint(text, kind)} `;
  return cell.selected ? sgr(painted, "inverse") : painted;
}

/** "Needs you 1", with the name cut before the count is. */
function label(column: Column, size: number): string {
  const count = String(column.count);
  if (width(column.title) + 1 + count.length <= size) return `${column.title} ${count}`;
  return `${cutEnd(column.title, size - count.length - 1)} ${count}`;
}

function header(board: Board, view: View, size: number): string {
  const left = `${board.project} · backlog ${backlogCount(board)}`;
  const right = view === "board" ? "arrows move · enter open · b backlog · q quit" : "b board · q quit";
  const gap = size - width(left) - width(right);
  return gap >= 3 ? left + " ".repeat(gap) + right : cutEnd(left, size);
}

const more = (text: string): Cell => ({ text, kind: "more", selected: false });

/** The cards with a blank line between each two, cut to `height` lines so that the selected card stays in view. */
function windowed(cards: Cell[][], selected: number, height: number): Cell[] {
  const joined = (list: Cell[][]): Cell[] => list.flatMap((c, i) => (i === 0 ? c : [BLANK, ...c]));
  if (joined(cards).length <= height) return joined(cards);
  let start = 0;
  while (start < selected && joined(cards.slice(start, selected + 1)).length + 2 > height) start++;
  const shown: Cell[] = start > 0 ? [more(`↑ ${start} more`)] : [];
  let end = start;
  for (; end < cards.length; end++) {
    const gap = end > start ? 1 : 0;
    const reserve = end < cards.length - 1 ? 1 : 0;
    if (shown.length + gap + cards[end].length + reserve > height) break;
    if (gap) shown.push(BLANK);
    shown.push(...cards[end]);
  }
  if (end === start && start < cards.length) shown.push(...cards[start].slice(0, Math.max(height - shown.length - 1, 0)));
  if (end < cards.length) shown.push(more(`↓ ${cards.length - end} more`));
  return shown.slice(0, height);
}

function columnBody(column: Column, size: number, selected: number, height: number): Cell[] {
  const cards = column.cards.map((slice, i) => cardLines(slice, size - 2, column.waiting?.get(slice.id)).map((l) => ({ ...l, selected: i === selected })));
  return windowed(cards, selected, height);
}

/** The board as lines of text: header, column titles, a rule, then the cards. No line is wider than `size.columns`, and there are at most `size.rows` lines. */
export function renderFrame(board: Board, size: Size, selection: Selection, options: FrameOptions = {}): string[] {
  const color = options.color ?? false;
  const sel = normalize(board, selection);
  const columns = boardColumns(board, sel.view);
  const widths = columnWidths(size.columns, columns.length);
  if (Math.min(...widths) < MIN_COLUMN) return [cutEnd(TOO_NARROW, size.columns)].slice(0, size.rows);

  const head = header(board, sel.view, size.columns);
  const lines = [
    color ? sgr(head, "bold") : head,
    columns.map((c, i) => renderCell({ text: label(c, widths[i] - 2), kind: "title", selected: false }, widths[i], color, "head")).join(SEP),
    widths.map((w) => "─".repeat(w)).join("┼"),
  ];
  const height = size.rows - lines.length;
  const bodies = columns.map((c, i) => columnBody(c, widths[i], i === sel.column ? sel.card : -1, height));
  const tallest = Math.max(0, ...bodies.map((b) => b.length));
  for (let row = 0; row < tallest; row++) {
    lines.push(bodies.map((b, i) => renderCell(b[row] ?? BLANK, widths[i], color)).join(SEP));
  }
  return lines.slice(0, Math.max(size.rows, 0));
}
