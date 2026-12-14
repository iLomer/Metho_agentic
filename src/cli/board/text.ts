/** Terminal text widths: cutting and padding by the columns a string takes on screen, not its length. */

/** Code points a terminal draws two columns wide (CJK, Hangul, full-width forms, emoji). */
const WIDE: readonly [number, number][] = [
  [0x1100, 0x115f],
  [0x2e80, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe4f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x1f300, 0x1f64f],
  [0x1f900, 0x1f9ff],
  [0x20000, 0x3fffd],
];

export function charWidth(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if (cp >= 0x300 && cp <= 0x36f) return 0;
  return WIDE.some(([from, to]) => cp >= from && cp <= to) ? 2 : 1;
}

/** Control characters (tabs, stray escapes) would move the cursor: each becomes a space. */
export const clean = (s: string): string => s.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");

export function width(s: string): number {
  let w = 0;
  for (const ch of s) w += charWidth(ch);
  return w;
}

/** `s` cut to `max` columns, ending in "…" when something was cut. */
export function cutEnd(s: string, max: number): string {
  if (max <= 0) return "";
  if (width(s) <= max) return s;
  let out = "";
  let w = 0;
  for (const ch of s) {
    if (w + charWidth(ch) > max - 1) break;
    out += ch;
    w += charWidth(ch);
  }
  return out + "…";
}

/** `s` cut to `max` columns from the left, starting with "…": keeps the end of an ID, where its number is. */
export function cutStart(s: string, max: number): string {
  if (max <= 0) return "";
  if (width(s) <= max) return s;
  const chars = [...s];
  let out = "";
  let w = 0;
  for (let i = chars.length - 1; i >= 0; i--) {
    if (w + charWidth(chars[i]) > max - 1) break;
    out = chars[i] + out;
    w += charWidth(chars[i]);
  }
  return "…" + out;
}

/** `s` padded with spaces to exactly `size` columns (cut first when longer). */
export const pad = (s: string, size: number): string => {
  const fitted = cutEnd(s, size);
  return fitted + " ".repeat(Math.max(size - width(fitted), 0));
};

/** Words of `s` in lines of at most `max` columns; a word longer than a line is cut. */
export function wrap(s: string, max: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of s.split(/\s+/).filter((w) => w !== "")) {
    const next = line === "" ? word : `${line} ${word}`;
    if (width(next) <= max) line = next;
    else {
      if (line !== "") lines.push(line);
      line = cutEnd(word, max);
    }
  }
  if (line !== "") lines.push(line);
  return lines;
}

/** `s` split after the most characters that fit `max` columns. */
export function splitAt(s: string, max: number): [string, string] {
  let w = 0;
  let i = 0;
  const chars = [...s];
  while (i < chars.length && w + charWidth(chars[i]) <= max) w += charWidth(chars[i++]);
  return [chars.slice(0, i).join(""), chars.slice(i).join("")];
}
