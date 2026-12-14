import type { HistoryEntry, ScoreResult } from "./history.js";

export type SliceStatus = "backlog" | "todo" | "in-progress" | "testing" | "blocked" | "done";

export const OPEN_STATUSES: readonly SliceStatus[] = ["backlog", "todo", "in-progress", "testing", "blocked"];

export interface Slice {
  id: string;
  title: string;
  status: SliceStatus;
  epic: string | undefined;
  size: string | undefined;
  model: string | undefined;
  blockedBy: string[];
  blocker: string | undefined;
  spec: string | undefined;
  /** Raw value of the **Agent:** line. */
  agent: string | undefined;
  /** Project-relative path, forward slashes. */
  file: string;
  /** SHAs from the `Commits:` line, last one last. */
  commits: string[];
  /** Rounds and budget markers from `## History`. */
  history: HistoryEntry[];
  /** Round number across all budgets, never restarting: files are named by it; 1 when there is no History. */
  round: number;
  /** Round within the current budget (the limit counts these); 1 when there is no History. */
  budgetRound: number;
  /** Date from the `Validated:` line the move to done writes. */
  validated: string | undefined;
  /** The result on that line: a CONDITIONAL PASS shows as notes on the board. */
  validatedResult: ScoreResult | undefined;
}

export interface ParsedSlice {
  slice: Slice;
  problems: string[];
}

/** `idle`: every open slice is in backlog, so nothing can start until someone plans it. */
export type EpicState = "complete" | "blocked" | "testing-ready" | "ready" | "idle" | "waiting";

export interface EpicStatus {
  id: string;
  name: string;
  owns: string[];
  state: EpicState;
  ready: string[];
  inProgress: string[];
  testing: string[];
  blocked: string[];
  waiting: string[];
  /** Strongest of haiku < sonnet < opus < fable among its ready slices, else "none". */
  model: string;
}

export interface StatusJson {
  version: 2;
  counts: Record<SliceStatus, number>;
  /** Todo slices whose blockers are all done. */
  ready: string[];
  inProgress: { id: string; agent: string | null }[];
  /** `blocker` is "" when the line is missing. */
  blocked: { id: string; blocker: string }[];
  /** Domain-map order. */
  epics: EpicStatus[];
  /** No Epic line, or an epic not in the domain map. */
  unowned: { ready: string[]; testing: string[] };
  /** Largest set of epics with ready slices whose owned paths do not overlap, in table order. */
  runTogether: string[];
  /** Slice id to its `Model:` value, for ready slices that have one. */
  models: Record<string, string>;
  problems: string[];
  /** statusDigest of the rest; /meto:cook uses it to detect a relayed copy that changed. */
  digest: string;
}
