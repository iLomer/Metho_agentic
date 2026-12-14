/** One card: its lines (number, title, status line, rounds) and the rounded box they are drawn in. */
import type { Slice } from "../slices/types.js";
import { segWidth, type Canvas, type Seg } from "./canvas.js";
import type { Style, Tone } from "./paint.js";
import type { RoundView } from "./rounds.js";
import { clean, cutEnd, cutStart, width, wrap } from "./text.js";

/** What a card needs besides its slice. */
export interface CardInfo {
  /** Blockers that are not done (Ready cards only). */
  waiting: string[];
  rounds: RoundView[];
  /** For how long ago a build started. */
  now: Date;
}

const TITLE_LINES = 3;
const BLOCKER_LINES = 3;
const WAITING_LINES = 2;
const ROUNDS_SHOWN = 3;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Badge colours by verdict; grey when the step has not run. */
const BADGE: Record<string, [Tone, Tone]> = {
  PASS: ["green", "greenBg"],
  FAIL: ["red", "redBg"],
  "CONDITIONAL PASS": ["yellow", "yellowBg"],
};
const NOT_RUN: [Tone, Tone] = ["faint", "pendBg"];
/** Gate and review badge labels, widest first: a card uses the first that fits. */
const LABELS: readonly [string, string][] = [
  [" gate ", " review "],
  [" gate ", " rev "],
  [" G ", " R "],
  ["G", "R"],
];

/** The slice number without its prefix: `Lom_Slice-0032` is `0032`. */
export const shortId = (id: string): string => /(\d+)$/.exec(id)?.[1] ?? id;

/** The status dot's colour; a ready slice that waits on others is faint. */
export function dotTone(slice: Slice, waiting: string[]): Tone {
  if (slice.status === "todo") return waiting.length > 0 ? "faint" : "cyan";
  const tones: Partial<Record<Slice["status"], Tone>> = { "in-progress": "accent", testing: "yellow", blocked: "red", done: "green" };
  return tones[slice.status] ?? "faint";
}

/** `text` in lines of at most `max` columns, `limit` lines at most; the last one ends in "…" when more was cut. */
function clipped(text: string, max: number, limit: number): string[] {
  const lines = wrap(clean(text), max);
  if (lines.length <= limit) return lines;
  const kept = lines.slice(0, limit);
  kept[limit - 1] = cutEnd(`${kept[limit - 1]} ${lines[limit]}`, max);
  return kept;
}

/** "● 0032 · M · opus": the dot, the number, then epic, size and model when they fit (the epic goes first). */
function headLine(slice: Slice, info: CardInfo, size: number): Seg[] {
  const head: Seg[] = [
    { text: "● ", style: { fg: dotTone(slice, info.waiting) } },
    { text: cutStart(clean(shortId(slice.id)), Math.max(size - 2, 1)), style: { fg: "dim", bold: true } },
  ];
  const room = size - segWidth(head);
  for (const parts of [[slice.epic, slice.size, slice.model], [slice.size, slice.model], [slice.size]]) {
    const extra = parts.filter((p): p is string => !!p).map(clean).join(" · ");
    if (extra && 3 + width(extra) <= room) return [...head, { text: ` · ${extra}`, style: { fg: "faint" } }];
  }
  return head;
}

/** "developer · 12m": the builder, without `meto:`, and how long ago its `started` time is. */
export function builder(agent: string | undefined, now: Date): string {
  if (!agent) return "being built";
  const name = clean(agent.split("·")[0]).trim().replace(/^meto:/, "") || "builder";
  const started = Date.parse(/started\s+(\S+)/.exec(agent)?.[1] ?? "");
  if (Number.isNaN(started)) return name;
  const min = Math.max(0, Math.round((now.getTime() - started) / 60000));
  return `${name} · ${min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${min % 60}m`}`;
}

/** "14 Dec" from an ISO date; "" when there is none. */
export function day(date: string | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? "");
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]}` : "";
}

function waitsOn(waiting: string[], size: number): Seg[][] {
  const lead = "waits on ";
  return clipped(`${lead}${waiting.map(shortId).join(", ")}`, size, WAITING_LINES).map((text, i) =>
    i === 0 && text.startsWith(lead)
      ? [{ text: lead, style: { fg: "faint" } }, { text: text.slice(lead.length), style: { fg: "yellow" } }]
      : [{ text, style: { fg: "yellow" } }],
  );
}

function passed(slice: Slice, info: CardInfo): Seg[][] {
  const result = slice.validatedResult ?? info.rounds.at(-1)?.review;
  const notes = result === "CONDITIONAL PASS";
  const date = day(slice.validated);
  return [[{ text: `${notes ? "notes" : "passed"}${date ? ` · ${date}` : ""}`, style: { fg: notes ? "yellow" : "green" } }]];
}

/** The line under the title that says where the slice is. */
function statusLines(slice: Slice, info: CardInfo, size: number): Seg[][] {
  const say = (text: string, fg: Tone, limit = 1): Seg[][] => clipped(text, size, limit).map((t) => [{ text: t, style: { fg } }]);
  switch (slice.status) {
    case "todo":
      return info.waiting.length > 0 ? waitsOn(info.waiting, size) : say("ready to build", "cyan");
    case "in-progress":
      return say(builder(slice.agent, info.now), "accent");
    case "testing":
      return say("awaiting review", "yellow");
    case "blocked":
      return say(clean(slice.blocker ?? "").trim() || "needs your answer", "red", BLOCKER_LINES);
    case "done":
      return passed(slice, info).map((l) => l.map((s) => ({ ...s, text: cutEnd(s.text, size) })));
    default:
      return [];
  }
}

const badge = (label: string, verdict: string | undefined): Seg => {
  const [fg, bg] = (verdict && BADGE[verdict]) || NOT_RUN;
  return { text: label, style: { fg, bg } };
};

/** An empty row, then one row per round (the last few): "R2  gate   review". */
function roundRows(rounds: RoundView[], size: number): Seg[][] {
  const shown = rounds.slice(-ROUNDS_SHOWN);
  if (shown.length === 0) return [];
  const label = Math.max(...shown.map((r) => width(`R${r.round} `)));
  const [g, v] = LABELS.find(([g, v]) => label + width(g) + 1 + width(v) <= size) ?? LABELS[LABELS.length - 1];
  const row = (r: RoundView): Seg[] => [{ text: `R${r.round} `.padEnd(label), style: { fg: "faint" } }, badge(g, r.gate), { text: " " }, badge(v, r.review)];
  return [[], ...shown.map(row)];
}

/** A card's lines, each at most `size` columns: number line, title (up to 3 lines), status line, rounds. */
export function cardLines(slice: Slice, info: CardInfo, size: number): Seg[][] {
  const title = clipped(slice.title, size, TITLE_LINES).map((text): Seg[] => [{ text, style: { fg: "text", bold: true } }]);
  return [headLine(slice, info, size), ...title, ...statusLines(slice, info, size), ...roundRows(info.rounds, size)];
}

/** Room inside a card: 2 spaces at each side, 1 when the card is under 24 wide. */
const padX = (w: number): number => (w >= 24 ? 2 : 1);

/** Columns of text a card `w` wide holds. */
export const textWidth = (w: number): number => w - 2 - 2 * padX(w);

/** Rows a card takes: its lines, an empty row above and below them, and the border. */
export const cardHeight = (lines: Seg[][]): number => lines.length + 4;

export interface CardLook {
  selected: boolean;
  faded: boolean;
}

/** Draws a card `w` wide at (x, y) in a rounded box, violet when selected; rows below `bottom` are left out. */
export function drawCard(canvas: Canvas, at: { x: number; y: number; w: number; bottom: number }, lines: Seg[][], look: CardLook): void {
  const { x, y, w, bottom } = at;
  const shade = (style: Style | undefined): Style => ({ ...style, faded: look.faded });
  const border = shade({ fg: look.selected ? "accent" : "border" });
  const h = cardHeight(lines);
  const edge = (i: number, left: string, right: string, fill: string): void => {
    if (y + i > bottom) return;
    canvas.put(x, y + i, left + fill.repeat(w - 2), border);
    canvas.put(x + w - 1, y + i, right, border);
  };
  edge(0, "╭", "╮", "─");
  for (let i = 1; i < h - 1; i++) edge(i, "│", "│", " ");
  edge(h - 1, "╰", "╯", "─");
  lines.forEach((segs, i) => {
    if (y + 2 + i <= bottom) canvas.line(x + 1 + padX(w), y + 2 + i, segs.map((s) => ({ text: s.text, style: shade(s.style) })), textWidth(w));
  });
}
