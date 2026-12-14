/** Markdown drawn readable: headings, bold and code without their marks, lists, checkboxes, Verify lines, tables and code fences. */
import { segWidth, type Seg } from "./canvas.js";
import { tableLines } from "./md-table.js";
import type { Style } from "./paint.js";
import { clean, splitAt, width } from "./text.js";

export interface WrapOptions {
  /** Leads the first line (a bullet, a key). */
  first?: Seg[];
  /** Columns later lines start in. */
  indent?: number;
}

/** Builds lines word by word, breaking before a word that does not fit and cutting a word longer than a line. */
class Wrapper {
  readonly lines: Seg[][] = [];
  private line: Seg[];
  private used: number;
  private start: number;
  private space = false;

  constructor(
    private readonly w: number,
    first: Seg[],
    private readonly indent: number,
  ) {
    this.line = [...first];
    this.used = this.start = segWidth(first);
  }

  gap(): void {
    if (this.used > this.start) this.space = true;
  }

  /** One word, its pieces in their own styles (`(`, a code span, `);`). */
  word(pieces: Seg[]): void {
    if (this.used + (this.space ? 1 : 0) + segWidth(pieces) > this.w && this.used > this.start) this.break();
    if (this.space) this.push(" ", undefined);
    this.space = false;
    for (const piece of pieces) this.piece(piece.text, piece.style);
  }

  private piece(text: string, style: Style | undefined): void {
    let rest = text;
    while (width(rest) > this.w - this.used) {
      const [head, tail] = splitAt(rest, Math.max(this.w - this.used, 0));
      // Not even one character fits an empty line: it is drawn as it is, and cut where the screen ends.
      if (head === "" && this.used === this.start) break;
      if (head !== "") this.push(head, style);
      this.break();
      rest = tail;
    }
    if (rest !== "") this.push(rest, style);
  }

  end(): Seg[][] {
    return [...this.lines, this.line];
  }

  private push(text: string, style: Style | undefined): void {
    this.line.push({ text, style });
    this.used += width(text);
  }

  private break(): void {
    this.lines.push(this.line);
    this.line = this.indent > 0 ? [{ text: " ".repeat(this.indent) }] : [];
    this.used = this.start = this.indent;
    this.space = false;
  }
}

/** Styled text in lines of at most `w` columns, broken between words. */
export function wrapSegs(segs: Seg[], w: number, options: WrapOptions = {}): Seg[][] {
  const out = new Wrapper(w, options.first ?? [], options.indent ?? 0);
  let word: Seg[] = [];
  const flush = (): void => {
    if (word.length > 0) out.word(word);
    word = [];
  };
  for (const seg of segs) {
    for (const part of seg.text.split(/(\s+)/)) {
      if (/^\s+$/.test(part)) {
        flush();
        out.gap();
      } else if (part !== "") word.push({ text: part, style: seg.style });
    }
  }
  flush();
  return out.end();
}

/** `code` and **bold** without their marks: code in its colour, bold in bold. */
export function inline(text: string, base: Style = {}): Seg[] {
  const out: Seg[] = [];
  let last = 0;
  for (const m of text.matchAll(/`([^`]+)`|\*\*([^*]+)\*\*/g)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at), style: base });
    out.push(m[1] !== undefined ? { text: m[1], style: { ...base, fg: "code" } } : { text: m[2], style: { ...base, bold: true } });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), style: base });
  return out;
}

/** A `Verify:` line: dimmed throughout (its code too), under the label "verify". */
const verifyLines = (text: string, w: number): Seg[][] =>
  wrapSegs(
    inline(text).map((s) => ({ ...s, style: { ...s.style, fg: "dim" } })),
    w,
    { first: [{ text: "  verify  ", style: { fg: "faint" } }], indent: 10 },
  );

const item = (indent: string, mark: Seg, text: string, w: number): Seg[][] =>
  wrapSegs(inline(text), w, { first: [{ text: indent }, mark], indent: width(indent) + segWidth([mark]) });

type Rule = [RegExp, (m: RegExpExecArray, w: number) => Seg[][]];

/** One line's look, by what it starts with; the first rule that matches wins. */
const RULES: Rule[] = [
  [/^#\s+(.*)$/, (m, w) => [...wrapSegs(inline(m[1], { fg: "text", bold: true }), w), []]],
  [/^##\s+(.*)$/, (m, w) => wrapSegs(inline(m[1], { fg: "head", bold: true }), w)],
  [/^#{3,6}\s+(.*)$/, (m, w) => wrapSegs(inline(m[1], { fg: "text", bold: true }), w)],
  [/^\s*([-*_])(\s*\1){2,}\s*$/, (_m, w) => [[{ text: "─".repeat(w), style: { fg: "line" } }]]],
  [/^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/, (m, w) => item(m[1], m[2] === " " ? { text: "○ ", style: { fg: "faint" } } : { text: "✓ ", style: { fg: "green" } }, m[3], w)],
  [/^\s*Verify:\s*(.*)$/, (m, w) => verifyLines(m[1], w)],
  [/^(\s*)[-*+]\s+(.*)$/, (m, w) => item(m[1], { text: "• ", style: { fg: "accent" } }, m[2], w)],
  [/^(\s*)(\d+)[.)]\s+(.*)$/, (m, w) => item(m[1], { text: `${m[2]}. `, style: { fg: "faint" } }, m[3], w)],
  [/^\s*>\s?(.*)$/, (m, w) => wrapSegs(inline(m[1], { fg: "dim" }), w, { first: [{ text: "│ ", style: { fg: "line" } }], indent: 2 })],
];

function lineOf(raw: string, w: number): Seg[][] {
  for (const [pattern, draw] of RULES) {
    const m = pattern.exec(raw);
    if (m) return draw(m, w);
  }
  return wrapSegs(inline(raw.trim()), w);
}

/** A code line in its colour, two columns in, broken where it reaches `w`. */
function codeLines(raw: string, w: number): Seg[][] {
  const out: Seg[][] = [];
  let rest = `  ${raw}`;
  do {
    const [head, tail] = splitAt(rest, Math.max(w, 1));
    if (head === "") break;
    out.push([{ text: head, style: { fg: "code" } }]);
    rest = tail;
  } while (rest !== "");
  return out;
}

/** One empty line between blocks, never two, never first. */
function blank(out: Seg[][]): void {
  if (out.length > 0 && segWidth(out[out.length - 1]) > 0) out.push([]);
}

/** HTML comments (also ones left open) are not drawn. */
const withoutComments = (src: string): string => src.replace(/^﻿/, "").replace(/<!--[\s\S]*?(?:-->|$)/g, "");

/** The markdown `src` as lines of at most `w` columns. */
export function renderMarkdown(src: string, w: number): Seg[][] {
  const out: Seg[][] = [];
  let table: string[] = [];
  let code = false;
  const flush = (): void => {
    out.push(...tableLines(table, w));
    table = [];
  };
  for (const raw of withoutComments(src).split(/\r?\n/).map((l) => clean(l).trimEnd())) {
    if (/^\s*(```|~~~)/.test(raw)) {
      flush();
      code = !code;
    } else if (code) out.push(...codeLines(raw, w));
    else if (/^\s*\|.*\|$/.test(raw)) table.push(raw);
    else {
      flush();
      if (raw.trim() === "" || /^#{1,6}\s/.test(raw)) blank(out);
      if (raw.trim() !== "") out.push(...lineOf(raw, w));
    }
  }
  flush();
  while (out.length > 0 && segWidth(out[out.length - 1]) === 0) out.pop();
  return out;
}
