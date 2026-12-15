import type { SliceSet } from "../slices/read.js";
import type { Slice, SliceStatus } from "../slices/types.js";
import type { RoundView } from "./rounds.js";

/** What the board draws: the project's name and branch, its slices as `readSlices` returns them, and the rounds their files show. */
export interface Board {
  project: string;
  /** The checked-out branch; "" outside git or on a detached HEAD. */
  branch: string;
  slices: SliceSet;
  /** Per slice ID, the rounds its gate and score files show (History comes from the slice). */
  rounds: Map<string, RoundView[]>;
}

/** `board`: the five columns; `backlog`: the backlog slices, shown with `b`. */
export type View = "board" | "backlog";

export interface Column {
  title: string;
  /** Faint text after the title: who works on this column's slices. */
  subtitle?: string;
  /** Every slice in the column, also those not shown (Done shows the newest few). */
  count: number;
  cards: Slice[];
  /** Per slice ID, the blockers that are not done (only for Ready cards that wait). */
  waiting?: Map<string, string[]>;
}

export const DONE_SHOWN = 10;

const OPEN_COLUMNS: readonly [string, SliceStatus, string][] = [
  ["Ready", "todo", "todo"],
  ["Building", "in-progress", "builder"],
  ["Testing", "testing", "gate · tester"],
  ["Needs you", "blocked", "you"],
];

/** Done slices newest first: by the date on their `Validated:` line (none counts as oldest), then by ID, highest first. */
function newestFirst(done: Slice[]): Slice[] {
  return [...done].sort((a, b) => {
    const [da, db] = [a.validated ?? "", b.validated ?? ""];
    if (da !== db) return db > da ? 1 : -1;
    return b.id.localeCompare(a.id, undefined, { numeric: true });
  });
}

const column = (title: string, cards: Slice[], subtitle?: string): Column => ({ title, subtitle, count: cards.length, cards });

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
  return { ...column("Ready", cards, OPEN_COLUMNS[0][2]), waiting };
}

export function boardColumns(board: Board, view: View): Column[] {
  const { open, done } = board.slices;
  if (view === "backlog") return [column("Backlog", open.filter((s) => s.status === "backlog"))];
  const sorted = newestFirst(done);
  return [
    readyColumn(open, done),
    ...OPEN_COLUMNS.slice(1).map(([title, status, subtitle]) => column(title, open.filter((s) => s.status === status), subtitle)),
    { title: "Done", subtitle: "passed", count: sorted.length, cards: sorted.slice(0, DONE_SHOWN) },
  ];
}

export const backlogCount = (board: Board): number => board.slices.open.filter((s) => s.status === "backlog").length;
