/** One file of an opened card drawn for reading: a slice file with its boxes and keys, a gate or score file verdict first, a spec as markdown. */
import type { ScoreResult } from "../slices/history.js";
import type { Slice, SliceStatus } from "../slices/types.js";
import { segWidth, type Seg } from "./canvas.js";
import { inline, renderMarkdown, wrapSegs } from "./markdown.js";
import type { Style, Tone } from "./paint.js";
import { clean, pad, splitAt, width } from "./text.js";

export type FileKind = "slice" | "spec" | "gate" | "review";

export interface DetailFile {
  /** "SLICE" or "ROUND <n>". */
  group: string;
  /** What the sidebar calls it: slice, spec, gate or review. */
  label: string;
  /** Project-relative path, forward slashes. */
  path: string;
  kind: FileKind;
  /** The round a gate or score file belongs to. */
  round?: number;
  /** A gate or score file's verdict: from its text, else from the slice's History. */
  verdict?: ScoreResult;
  text: string;
}

/** A slice's state in the board's words. */
export const STATE: Record<SliceStatus, string> = {
  backlog: "backlog",
  todo: "ready",
  "in-progress": "building",
  testing: "testing",
  blocked: "needs you",
  done: "done",
};

/** How a verdict looks: its colours, its mark on the badge and its word in the sidebar. */
export const VERDICT_LOOK: Record<ScoreResult, { fg: Tone; bg: Tone; mark: string; word: string }> = {
  PASS: { fg: "green", bg: "greenBg", mark: "✓", word: "pass" },
  FAIL: { fg: "red", bg: "redBg", mark: "✗", word: "fail" },
  "CONDITIONAL PASS": { fg: "yellow", bg: "yellowBg", mark: "~", word: "notes" },
};

/** Columns a box's text gets inside a box `w` wide. */
const inside = (w: number): number => w - 5;

/** `segs` cut to `max` columns. */
function fit(segs: Seg[], max: number): Seg[] {
  const out: Seg[] = [];
  let room = max;
  for (const s of segs) {
    const [head] = splitAt(s.text, Math.max(room, 0));
    if (head !== "") out.push({ ...s, text: head });
    room -= width(head);
  }
  return out;
}

/** A rounded box `w` wide with its title in the top edge, an empty row above and below the text. */
export function boxLines(title: string, inner: Seg[][], w: number, tone: Tone = "border"): Seg[][] {
  const border: Style = { fg: tone };
  const fill = (n: number): Seg => ({ text: " ".repeat(Math.max(n, 0)), style: { bg: "box" } });
  const row = (segs: Seg[]): Seg[] => {
    const text = fit(segs, inside(w)).map((s) => ({ ...s, style: { ...s.style, bg: "box" as Tone } }));
    return [{ text: "│", style: border }, fill(2), ...text, fill(w - 4 - segWidth(text)), { text: "│", style: border }];
  };
  const top: Seg[] = [
    { text: "╭─", style: border },
    { text: ` ${title} `, style: { fg: tone === "border" ? "faint" : tone, bold: true } },
    { text: `${"─".repeat(Math.max(w - 5 - width(title), 0))}╮`, style: border },
  ];
  return [top, row([]), ...inner.map(row), row([]), [{ text: `╰${"─".repeat(Math.max(w - 2, 0))}╯`, style: border }]];
}

interface SliceParts {
  /** Header keys, then the Commits, Verified and Validated lines. */
  keys: [string, string][];
  what: string[];
  rest: string[];
}

/** `**Size:** M | **Model:** opus` as its keys; Status is the slice's real state, not what the line says. */
function headerKeys(line: string, slice: Slice): [string, string][] {
  return line.split(/\s+\|\s+(?=\*\*)/).flatMap((part): [string, string][] => {
    const m = /^\*\*([^*]+):\*\*\s*(.*)$/.exec(part.trim());
    return m ? [[m[1], m[1] === "Status" ? STATE[slice.status] : m[2]]] : [];
  });
}

function sliceParts(text: string, slice: Slice): SliceParts {
  const parts: SliceParts = { keys: [], what: [], rest: [] };
  let section: "head" | "what" | "rest" = "head";
  for (const line of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const tail = /^(Commits|Verified|Validated):\s*(.*)$/.exec(line);
    const inHead = section === "head";
    if (tail) parts.keys.push([tail[1], tail[2]]);
    else if (inHead && /^\*\*[^*]+:\*\*/.test(line)) parts.keys.push(...headerKeys(line, slice));
    else if (/^##\s+What to build\s*$/i.test(line)) section = "what";
    else if (!(inHead && /^#\s/.test(line))) {
      if (/^##\s/.test(line)) section = "rest";
      (section === "what" ? parts.what : parts.rest).push(line);
    }
  }
  return parts;
}

/** Keys on the left, faint and lower case; values beside them, wrapped under themselves. */
function keyLines(keys: [string, string][], w: number): Seg[][] {
  const kw = Math.max(0, ...keys.map(([k]) => width(k))) + 3;
  return keys.flatMap(([k, v]) => wrapSegs(inline(clean(v), { fg: "dim" }), w, { first: [{ text: pad(k.toLowerCase(), kw), style: { fg: "faint" } }], indent: kw }));
}

/** NEEDS YOU (blocked), WHAT TO BUILD, the keys, then the other sections. */
function sliceLines(text: string, slice: Slice, w: number): Seg[][] {
  const { keys, what, rest } = sliceParts(text, slice);
  const out: Seg[][] = [];
  if (slice.status === "blocked") {
    const question = clean(slice.blocker ?? "").trim() || "needs your answer";
    out.push(...boxLines("NEEDS YOU", wrapSegs(inline(question, { fg: "text" }), inside(w)), w, "red"), []);
  }
  const build = renderMarkdown(what.join("\n"), inside(w));
  if (build.length > 0) out.push(...boxLines("WHAT TO BUILD", build, w), []);
  out.push(...keyLines(keys, w));
  if (keys.length > 0) out.push([]);
  return [...out, ...renderMarkdown(rest.join("\n"), w)];
}

/** The `## Summary` section (to the next heading) apart from the rest. */
function splitSummary(lines: string[]): { summary: string[]; rest: string[] } {
  const start = lines.findIndex((l) => /^##\s+Summary\s*$/i.test(l));
  if (start < 0) return { summary: [], rest: lines };
  let end = lines.findIndex((l, i) => i > start && /^#{1,2}\s/.test(l));
  if (end < 0) end = lines.length;
  return { summary: lines.slice(start + 1, end), rest: [...lines.slice(0, start), ...lines.slice(end)] };
}

/** "✓ PASS   gate · round 2 · commit 4be7d10": the badge, then what the file is; on its own line when both do not fit. */
function badgeLines(file: DetailFile, commit: string | undefined, w: number): Seg[][] {
  const look = file.verdict ? VERDICT_LOOK[file.verdict] : undefined;
  const badge: Seg = { text: ` ${look?.mark ?? "…"} ${file.verdict ?? "NO VERDICT"} `, style: { fg: look?.fg ?? "faint", bg: look?.bg ?? "pendBg", bold: true } };
  const about = `${file.label} · round ${file.round ?? "?"}${commit ? ` · commit ${commit}` : ""}`;
  if (segWidth([badge]) + 3 + width(about) <= w) return [[badge, { text: `   ${about}`, style: { fg: "faint" } }]];
  return [[badge], ...wrapSegs([{ text: about, style: { fg: "faint" } }], w)];
}

/** The verdict badge, the Summary in a box, then the rest of the file. */
function verdictLines(file: DetailFile, w: number): Seg[][] {
  let lines = file.text.replace(/^﻿/, "").split(/\r?\n/);
  if (/^(GATE|Result):/.test(lines[0] ?? "")) lines = lines.slice(1);
  const commit = /^COMMIT:\s*(\S+)/.exec(lines[0] ?? "")?.[1];
  if (/^COMMIT:/.test(lines[0] ?? "")) lines = lines.slice(1);
  const out = [...badgeLines(file, commit, w), []];
  const { summary, rest } = splitSummary(lines);
  const box = renderMarkdown(summary.join("\n"), inside(w));
  if (box.length > 0) out.push(...boxLines("SUMMARY", box, w), []);
  return [...out, ...renderMarkdown(rest.join("\n"), w)];
}

/** The file's text as lines of at most `w` columns. */
export function fileLines(file: DetailFile, slice: Slice, w: number): Seg[][] {
  if (file.kind === "slice") return sliceLines(file.text, slice, w);
  if (file.kind === "gate" || file.kind === "review") return verdictLines(file, w);
  return renderMarkdown(file.text, w);
}
