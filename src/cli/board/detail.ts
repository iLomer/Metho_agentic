/** A card opened: the slice's files, grouped, with one file's text in the pane. */
import { readFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { ROUND_LIMIT } from "../slices/history.js";
import { gateFilePath, scoreFilePath } from "../slices/round-files.js";
import type { Slice } from "../slices/types.js";
import { sgr, type FrameOptions, type Size } from "./frame.js";
import type { Key } from "./keys.js";
import { clean, cutEnd, width, wrap } from "./text.js";

export type Dot = "pass" | "fail" | "neutral";

export interface DetailFile {
  /** "Slice" or "Round N". */
  group: string;
  /** Project-relative path, forward slashes. */
  path: string;
  dot: Dot;
  /** The file's text as the pane shows it. */
  text: string;
}

export interface Detail {
  slice: Slice;
  files: DetailFile[];
  /** Index of the chosen file. */
  chosen: number;
  /** First visible line of the chosen file's text; 0 when absent. */
  scroll?: number;
}

/** The key hint, longest first: the first one that fits the width is shown. */
const HINTS = [
  "up/down file · pgup/pgdn j/k home/end scroll · o open in editor · esc back · q quit",
  "up/down file · pgup/pgdn j/k home/end scroll · o open · esc back · q quit",
  "pgup/pgdn j/k home/end scroll · o open · esc back · q quit",
  "pgup/pgdn j/k home/end scroll · esc back · q quit",
  "scroll pgup/pgdn j/k · q quit",
];
const TOO_NARROW ="meto board: widen the terminal to see the slice";

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR" ? undefined : `(cannot read this file: ${code ?? (error as Error).message})`;
  }
}

/** Green for a first line `GATE: PASS` or `Result: PASS`, red for FAIL, neutral for anything else. */
export function dotOf(text: string): Dot {
  const m = /^(?:GATE|Result):\s*(PASS|FAIL)\s*$/.exec(text.replace(/^﻿/, "").split(/\r?\n/, 1)[0]);
  return m ? (m[1] === "PASS" ? "pass" : "fail") : "neutral";
}

/** The verdict line, then the `## Summary` section, then the rest; text without a Summary is left as it is. */
export function verdictFirst(text: string): string {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l, i) => i > 0 && /^##\s+Summary\s*$/.test(l));
  if (start < 0) return text;
  let end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  if (end < 0) end = lines.length;
  const summary = lines.slice(start, end);
  while (summary.length > 1 && summary[summary.length - 1].trim() === "") summary.pop();
  const rest = [...lines.slice(1, start), ...lines.slice(end)];
  while (rest.length > 0 && rest[0].trim() === "") rest.shift();
  return [lines[0], "", ...summary, ...(rest.length ? ["", ...rest] : [])].join("\n");
}

/** A path from a slice's own `Spec:` line, kept inside the project. */
function insideRoot(root: string, rel: string): boolean {
  const out = relative(resolve(root), resolve(root, rel));
  return out !== "" && !out.startsWith("..") && !isAbsolute(out);
}

async function fileOf(root: string, group: string, path: string, slice?: Slice): Promise<DetailFile | undefined> {
  let text = await readOptional(join(root, path));
  if (text === undefined) return undefined;
  const dot = dotOf(text);
  if (/^(?:GATE|Result):/.test(text)) text = verdictFirst(text);
  if (slice?.status === "blocked") text = `Blocker: ${clean(slice.blocker ?? "") || "-"}\n\n${text}`;
  return { group, path, dot, text };
}

/** The slice's files: the slice file and its spec, then each round's gate and score file that exists. A blocked slice opens on its slice file, Blocker first. */
export async function readDetail(root: string, slice: Slice): Promise<Detail> {
  const found: (DetailFile | undefined)[] = [await fileOf(root, "Slice", slice.file, slice)];
  if (slice.spec && insideRoot(root, slice.spec)) found.push(await fileOf(root, "Slice", slice.spec));
  for (let round = 1; round <= Math.max(slice.round, ROUND_LIMIT); round++) {
    found.push(await fileOf(root, `Round ${round}`, gateFilePath(slice.id, round)));
    found.push(await fileOf(root, `Round ${round}`, scoreFilePath(slice.id, round)));
  }
  return { slice, files: found.filter((f): f is DetailFile => f !== undefined), chosen: 0 };
}

/** Lines above the chosen file's text: top, title, blank, grouped files, the rule. */
function headLines(detail: Detail, size: Size, color: boolean): string[] {
  const { slice } = detail;
  const head = `${clean(slice.id)} · ${slice.status} · round ${slice.budgetRound} of ${ROUND_LIMIT}`;
  const lines = [color ? sgr(cutEnd(head, size.columns), "bold") : cutEnd(head, size.columns), cutEnd(clean(slice.title), size.columns), ""];
  let group = "";
  detail.files.forEach((file, i) => {
    if (file.group !== group) {
      group = file.group;
      lines.push(group);
    }
    const dot = color ? DOTS[file.dot]("●") : "●";
    const name = cutEnd(clean(basename(file.path)), size.columns - 6);
    lines.push(`${i === detail.chosen ? ">" : " "} ${dot} ${color && i === detail.chosen ? sgr(name, "inverse") : name}`);
  });
  lines.push("─".repeat(size.columns));
  return lines;
}

/** How the chosen file's text sits in the pane: all its lines, the rows for them, and the first one shown. */
function paneOf(detail: Detail, size: Size): { body: string[]; view: number; scroll: number; fits: boolean } {
  const body = bodyLines(detail.files[detail.chosen]?.text ?? "", size.columns);
  const room = Math.max(size.rows - headLines(detail, size, false).length - 1, 0);
  const fits = body.length <= room || room < 2;
  const view = fits ? room : room - 1;
  const scroll = fits ? 0 : Math.min(Math.max(detail.scroll ?? 0, 0), body.length - view);
  return { body, view, scroll, fits };
}

/** The detail after `key`: up and down choose a file (its text starts at the top); paging keys scroll the text; all stay in bounds. `back` closes it (undefined). */
export function applyDetailKey(detail: Detail, key: Key, size: Size = { columns: 80, rows: 24 }): Detail | undefined {
  const last = Math.max(detail.files.length - 1, 0);
  const pane = paneOf(detail, size);
  const to = (scroll: number): Detail => ({ ...detail, scroll: Math.min(Math.max(scroll, 0), Math.max(pane.body.length - pane.view, 0)) });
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
      return to(pane.body.length);
    default:
      return detail;
  }
}

const DOTS: Record<Dot, (s: string) => string> = {
  pass: (s) => sgr(s, "green"),
  fail: (s) => sgr(s, "red"),
  neutral: (s) => s,
};

function bodyLines(text: string, columns: number): string[] {
  return text.split(/\r?\n/).flatMap((raw) => {
    const l = clean(raw).trimEnd();
    return width(l) <= columns ? [l] : wrap(l, columns);
  });
}

/** The opened card as lines of text: top, grouped files with dots, a rule, the chosen file's text, a hint. No line is wider than `size.columns`. */
export function renderDetail(detail: Detail, size: Size, options: FrameOptions = {}): string[] {
  const color = options.color ?? false;
  if (size.columns < 20) return [cutEnd(TOO_NARROW, size.columns)].slice(0, size.rows);
  const lines = headLines(detail, size, color);
  const { body, view, scroll, fits } = paneOf(detail, size);
  lines.push(...body.slice(scroll, scroll + view));
  if (!fits) lines.push(`lines ${scroll + 1}–${Math.min(scroll + view, body.length)} of ${body.length}`);
  const hint = cutEnd(HINTS.find((h) => width(h) <= size.columns) ?? HINTS[HINTS.length - 1], size.columns);
  return [...lines, ...(lines.length < size.rows ? [color ? sgr(hint, "dim") : hint] : [])].slice(0, Math.max(size.rows, 0));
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
