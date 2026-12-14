/** A card opened: the slice's files grouped by round in a sidebar, the chosen file drawn for reading beside them. */
import { readFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { ScoreResult } from "../slices/history.js";
import { parseGateVerdict } from "../slices/round-files.js";
import type { Slice } from "../slices/types.js";
import { Canvas, type Seg } from "./canvas.js";
import type { Board } from "./columns.js";
import { drawFooter, drawHead, drawPane, drawSidebar, geometry } from "./detail-draw.js";
import { fileLines, type DetailFile, type FileKind } from "./file-view.js";
import { topBar, type FrameOptions, type Size } from "./frame.js";
import type { Key } from "./keys.js";
import { colorMode } from "./paint.js";
import { reviewVerdict, roundFile, rubricNames, type RoundFile } from "./rounds.js";
import { cutEnd } from "./text.js";

export type { DetailFile } from "./file-view.js";

export interface Detail {
  slice: Slice;
  files: DetailFile[];
  /** Index of the chosen file. */
  chosen: number;
  /** First visible line of the chosen file's text; 0 when absent. */
  scroll?: number;
}

export interface DetailOptions extends FrameOptions {
  /** The board the card was opened from: its top bar, and which blockers are done. */
  board?: Board;
}

/** Narrower or shorter than this, the sidebar and the text do not both fit. */
const MIN_COLUMNS = 40;
const MIN_ROWS = 12;
const TOO_NARROW = "meto board: widen the terminal to see the slice";
const TOO_SHORT = "meto board: make the terminal taller to see the slice";

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR" ? undefined : `(cannot read this file: ${code ?? (error as Error).message})`;
  }
}

/** A path from a slice's own `Spec:` line, kept inside the project. */
function insideRoot(root: string, rel: string): boolean {
  const out = relative(resolve(root), resolve(root, rel));
  return out !== "" && !out.startsWith("..") && !isAbsolute(out);
}

/** The slice's gate and score files in `ai/rubric/` (2.0 score names too), by round, the gate first. */
async function roundFiles(root: string, id: string): Promise<(RoundFile & { name: string })[]> {
  const found = (await rubricNames(root)).flatMap((name) => {
    const file = name.startsWith(`${id}-`) ? roundFile(name.slice(id.length + 1)) : undefined;
    return file ? [{ ...file, name }] : [];
  });
  return found.sort((a, b) => a.round - b.round || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}

/** What a gate or score file says, else what the slice's History says for that round. */
function verdictOf(kind: FileKind, text: string, round: number, slice: Slice): ScoreResult | undefined {
  const own = kind === "gate" ? parseGateVerdict(text)?.result : reviewVerdict(text);
  const entry = slice.history.filter((e) => e.kind === "round" && e.round === round).at(-1);
  return own ?? (entry?.kind === "round" ? (kind === "gate" ? entry.gate : entry.score) : undefined);
}

/** The slice's files: the slice file and its spec, then each round's gate and score file that exists. The slice file is chosen. */
export async function readDetail(root: string, slice: Slice): Promise<Detail> {
  const files: DetailFile[] = [];
  const add = async (group: string, kind: FileKind, path: string, round?: number): Promise<void> => {
    const text = await readOptional(join(root, path));
    if (text === undefined) return;
    const verdict = round === undefined ? undefined : verdictOf(kind, text, round, slice);
    files.push({ group, label: kind, path, kind, round, verdict, text });
  };
  await add("SLICE", "slice", slice.file);
  if (slice.spec && insideRoot(root, slice.spec)) await add("SLICE", "spec", slice.spec);
  for (const f of await roundFiles(root, slice.id)) await add(`ROUND ${f.round}`, f.kind, `ai/rubric/${f.name}`, f.round);
  return { slice, files, chosen: 0 };
}

/** The chosen file's lines at the pane's width, and the first one shown (kept in bounds). */
function paneOf(detail: Detail, size: Size): { lines: Seg[][]; scroll: number; view: number } {
  const g = geometry(size.columns, size.rows);
  const file = detail.files[detail.chosen];
  const lines = file ? fileLines(file, detail.slice, g.pane) : [];
  const scroll = Math.min(Math.max(detail.scroll ?? 0, 0), Math.max(lines.length - g.view, 0));
  return { lines, scroll, view: g.view };
}

/** The detail after `key`: up and down choose a file (its text starts at the top); paging keys scroll the text; all stay in bounds. `back` closes it (undefined). */
export function applyDetailKey(detail: Detail, key: Key, size: Size = { columns: 80, rows: 24 }): Detail | undefined {
  const last = Math.max(detail.files.length - 1, 0);
  const pane = paneOf(detail, size);
  const to = (scroll: number): Detail => ({ ...detail, scroll: Math.min(Math.max(scroll, 0), Math.max(pane.lines.length - pane.view, 0)) });
  switch (key) {
    case "back":
      return undefined;
    case "up":
      return { ...detail, chosen: Math.max(detail.chosen - 1, 0), scroll: 0 };
    case "down":
      return { ...detail, chosen: Math.min(detail.chosen + 1, last), scroll: 0 };
    case "lineDown":
      return to(pane.scroll + 1);
    case "lineUp":
      return to(pane.scroll - 1);
    case "pageDown":
      return to(pane.scroll + pane.view);
    case "pageUp":
      return to(pane.scroll - pane.view);
    case "home":
      return to(0);
    case "end":
      return to(pane.lines.length);
    default:
      return detail;
  }
}

/** Blockers of a ready slice that are not done yet, as the board knows them. */
function waitingOn(slice: Slice, board: Board | undefined): string[] {
  if (!board || slice.status !== "todo") return [];
  const done = new Set(board.slices.done.map((s) => s.id));
  return slice.blockedBy.filter((id) => !done.has(id));
}

/** The opened card as lines of text, one per row: top bar, header, file sidebar, the chosen file's text, the key hint. No line is wider than `size.columns`. */
export function renderDetail(detail: Detail, size: Size, options: DetailOptions = {}): string[] {
  if (size.columns < MIN_COLUMNS || size.rows < MIN_ROWS) {
    return [cutEnd(size.columns < MIN_COLUMNS ? TOO_NARROW : TOO_SHORT, size.columns)].slice(0, Math.max(Math.min(size.rows, 1), 0));
  }
  const canvas = new Canvas(size.columns, size.rows);
  const g = geometry(size.columns, size.rows);
  const now = options.now ?? new Date();
  if (options.board) topBar(canvas, options.board);
  const review = detail.files.filter((f) => f.kind === "review").at(-1)?.verdict;
  drawHead(canvas, detail.slice, { waiting: waitingOn(detail.slice, options.board), now, review });
  drawSidebar(canvas, detail.files, detail.chosen, g);
  const { lines, scroll } = paneOf(detail, size);
  drawPane(canvas, lines, scroll, g);
  drawFooter(canvas, now, options.live ?? false);
  return canvas.lines(colorMode(options.color ?? false, options.env ?? process.env));
}

/** A program to start: the editor with the file, or the system's opener. */
export interface OpenRequest {
  command: string;
  args: string[];
}

/** `VISUAL`, then `EDITOR` (each may carry arguments, split on spaces), then the system's default opener. */
export function openRequest(env: Record<string, string | undefined>, platform: string, path: string): OpenRequest {
  for (const name of ["VISUAL", "EDITOR"]) {
    const [command, ...args] = (env[name] ?? "").split(/\s+/).filter((w) => w !== "");
    if (command) return { command, args: [...args, path] };
  }
  if (platform === "win32") return { command: "cmd", args: ["/c", "start", "", path] };
  return { command: platform === "darwin" ? "open" : "xdg-open", args: [path] };
}
