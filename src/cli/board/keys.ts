import type { Slice } from "../slices/types.js";
import { boardColumns, type Board, type View } from "./columns.js";

/** The selected card: its column in the current view and its place in that column. */
export interface Selection {
  view: View;
  column: number;
  card: number;
}

const clamp = (n: number, min: number, max: number): number => Math.min(Math.max(n, min), max);

/** The selection kept on a card when there is one: clamped, and moved off an empty column to the nearest column with cards. */
export function normalize(board: Board, selection: Selection): Selection {
  const columns = boardColumns(board, selection.view);
  let column = clamp(selection.column, 0, columns.length - 1);
  if (columns[column].cards.length === 0) {
    for (let d = 1; d < columns.length; d++) {
      if (columns[column + d]?.cards.length) {
        column += d;
        break;
      }
      if (columns[column - d]?.cards.length) {
        column -= d;
        break;
      }
    }
  }
  const card = clamp(selection.card, 0, Math.max(columns[column].cards.length - 1, 0));
  return { view: selection.view, column, card };
}

export const initialSelection = (board: Board): Selection => normalize(board, { view: "board", column: 0, card: 0 });

/** What a keypress means to the board. */
export type Key =
  | "up"
  | "down"
  | "left"
  | "right"
  | "backlog"
  | "quit"
  | "enter"
  | "back"
  | "open"
  | "pageDown"
  | "pageUp"
  | "lineDown"
  | "lineUp"
  | "home"
  | "end"
  | "other";

const ARROWS: Record<string, Key> = { A: "up", B: "down", C: "right", D: "left", H: "home", F: "end" };
const TILDES: Record<string, Key> = { "1": "home", "7": "home", "4": "end", "8": "end", "5": "pageUp", "6": "pageDown" };

/** The keys in a chunk of terminal input: arrows (`ESC [ A` or `ESC O A`), paging keys, `b`, `j`, `k`, `q` and Ctrl-C; anything else is "other". */
export function readKeys(input: string): Key[] {
  const keys: Key[] = [];
  for (const [seq, arrow, tilde] of input.matchAll(/\u001b[[O]([A-DHF])|\u001b\[([0-9]+)~|\u001b\[[0-9;]*[A-Za-z~]|\u001b|[\s\S]/g)) {
    if (arrow) keys.push(ARROWS[arrow]);
    else if (tilde) keys.push(TILDES[tilde] ?? "other");
    else if (seq === "j") keys.push("lineDown");
    else if (seq === "k") keys.push("lineUp");
    else if (seq === "b" || seq === "B") keys.push("backlog");
    else if (seq === "q" || seq === "Q" || seq === "\u0003") keys.push("quit");
    else if (seq === "\r" || seq === "\n") keys.push("enter");
    else if (seq === "\u001b") keys.push("back");
    else if (seq === "o" || seq === "O") keys.push("open");
    else keys.push("other");
  }
  return keys;
}

/** The next column with cards from `from` in direction `step`, or -1. */
function nextColumn(board: Board, sel: Selection, step: number): number {
  const columns = boardColumns(board, sel.view);
  for (let c = sel.column + step; c >= 0 && c < columns.length; c += step) if (columns[c].cards.length > 0) return c;
  return -1;
}

/** The selection after `key`: arrows move between cards and columns (skipping empty ones) and stay in bounds; `b` switches to the backlog and back. */
export function applyKey(board: Board, selection: Selection, key: Key): Selection {
  const sel = normalize(board, selection);
  switch (key) {
    case "up":
      return normalize(board, { ...sel, card: sel.card - 1 });
    case "down":
      return normalize(board, { ...sel, card: sel.card + 1 });
    case "left":
    case "right": {
      const column = nextColumn(board, sel, key === "left" ? -1 : 1);
      return column < 0 ? sel : normalize(board, { ...sel, column });
    }
    case "backlog":
      return normalize(board, { view: sel.view === "board" ? "backlog" : "board", column: 0, card: 0 });
    default:
      return sel;
  }
}

/** The slice the selection rests on, or undefined on an empty board. */
export function selectedSlice(board: Board, selection: Selection): Slice | undefined {
  const sel = normalize(board, selection);
  return boardColumns(board, sel.view)[sel.column]?.cards[sel.card];
}
