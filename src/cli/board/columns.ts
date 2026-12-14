import type { SliceSet } from "../slices/read.js";
import type { Slice, SliceStatus } from "../slices/types.js";

/** What the board draws: the project's name and its slices as `readSlices` returns them. */
export interface Board {
  project: string;
  slices: SliceSet;
}

/** `board`: the five columns; `backlog`: the backlog slices, shown with `b`. */
export type View = "board" | "backlog";

export interface Column {
  title: string;
  /** Every slice in the column, also those not shown (Done shows the newest few). */
  count: number;
  cards: Slice[];
  /** Per slice ID, the blockers that are not done (only for Ready cards that wait). */
  waiting?: Map<string, string[]>;
}

export const DONE_SHOWN = 10;

const OPEN_COLUMNS: readonly [string, SliceStatus][] = [
  ["Ready", "todo"],
  ["Building", "in-progress"],
  ["Testing", "testing"],
  ["Needs you", "blocked"],
];

/** Done slices newest first: by the date on their `Validated:` line (none counts as oldest), then by ID, highest first. */
function newestFirst(done: Slice[]): Slice[] {
  return [...done].sort((a, b) => {
    const [da, db] = [a.validated ?? "", b.validated ?? ""];
    if (da !== db) return db > da ? 1 : -1;
    return b.id.localeCompare(a.id, undefined, { numeric: true });
  });
}

const column = (title: string, cards: Slice[]): Column => ({ title, count: cards.length, cards });

/** Ready: slices that can start first, then the ones waiting on blockers that are not done; each group in ID order. */
function readyColumn(open: Slice[], done: Slice[]): Column {
  const doneIds = new Set(done.map((s) => s.id));
  const waiting = new Map<string, string[]>();
  const byId = (a: Slice, b: Slice): number => a.id.localeCompare(b.id, undefined, { numeric: true });
  const todo = open.filter((s) => s.status === "todo").sort(byId);
  for (const s of todo) {
    const pending = s.blockedBy.filter((id) => !doneIds.has(id));
    if (pending.length > 0) waiting.set(s.id, pending);
  }
  const cards = [...todo.filter((s) => !waiting.has(s.id)), ...todo.filter((s) => waiting.has(s.id))];
  return { ...column("Ready", cards), waiting };
}

export function boardColumns(board: Board, view: View): Column[] {
  const { open, done } = board.slices;
  if (view === "backlog") return [column("Backlog", open.filter((s) => s.status === "backlog"))];
  const sorted = newestFirst(done);
  return [
    readyColumn(open, done),
    ...OPEN_COLUMNS.slice(1).map(([title, status]) => column(title, open.filter((s) => s.status === status))),
    { title: "Done", count: sorted.length, cards: sorted.slice(0, DONE_SHOWN) },
  ];
}

export const backlogCount = (board: Board): number => board.slices.open.filter((s) => s.status === "backlog").length;
