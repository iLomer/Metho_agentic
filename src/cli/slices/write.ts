/** Edits to a slice file's text. Each function touches only the lines it names; every other byte stays, CRLF included. */

/** Lines with their terminators, so joining them gives back the exact input. */
function split(md: string): string[] {
  return md.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

const eolOf = (md: string): string => (md.includes("\r\n") ? "\r\n" : "\n");
const bare = (line: string): string => line.replace(/\r?\n$/, "");
const hasEol = (line: string): boolean => line.endsWith("\n");

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Index of the first `## ` line, or the line count when there is none. */
function headerEnd(lines: string[]): number {
  const i = lines.findIndex((l) => l.startsWith("## "));
  return i < 0 ? lines.length : i;
}

/** Inserts `text` as a line after `index` (-1 = at the top), giving the previous last line a terminator if it lacks one. */
function insertAfter(lines: string[], index: number, text: string, eol: string): string[] {
  const out = [...lines];
  if (index >= 0 && !hasEol(out[index])) out[index] += eol;
  const last = index === out.length - 1;
  out.splice(index + 1, 0, last ? text : text + eol);
  return out;
}

/** Index of the last line before `end` that is not blank, or -1. */
function lastContent(lines: string[], end: number, from = 0): number {
  for (let i = end - 1; i >= from; i--) if (bare(lines[i]).trim() !== "") return i;
  return -1;
}

/** Sets a header line (Status, Agent, Blocker...) to `value`; adds `**Key:** value` to the header when the line is missing. */
export function setHeaderLine(md: string, key: string, value: string): string {
  const lines = split(md);
  const end = headerEnd(lines);
  const field = new RegExp(`(\\*\\*${escape(key)}(?::\\*\\*|\\*\\*:)\\s*)([^|]*?)(\\s*(?:\\||$))`, "i");
  for (let i = 0; i < end; i++) {
    const text = bare(lines[i]);
    if (!field.test(text)) continue;
    const eolPart = lines[i].slice(text.length);
    lines[i] = text.replace(field, (_m, label: string, _old: string, tail: string) => `${label}${value}${tail}`) + eolPart;
    return lines.join("");
  }
  const after = lastContent(lines, end);
  return insertAfter(lines, after, `**${key}:** ${value}`, eolOf(md)).join("");
}

/** Removes a header line that holds only `**Key:** value`; other text stays. */
export function removeHeaderLine(md: string, key: string): string {
  const lines = split(md);
  const end = headerEnd(lines);
  const only = new RegExp(`^\\*\\*${escape(key)}(?::\\*\\*|\\*\\*:).*$`, "i");
  const i = lines.findIndex((l, n) => n < end && only.test(bare(l)));
  if (i < 0) return md;
  lines.splice(i, 1);
  return lines.join("");
}

/** Appends a line to the `## History` section, creating the section at the end of the file when there is none. */
export function appendHistoryLine(md: string, line: string): string {
  const lines = split(md);
  const eol = eolOf(md);
  const start = lines.findIndex((l) => /^##\s+History\s*$/i.test(bare(l)));
  if (start < 0) {
    const out = [...lines];
    if (out.length > 0) {
      if (!hasEol(out[out.length - 1])) out[out.length - 1] += eol;
      out.push(eol);
    }
    return [...out, `## History${eol}`, line + eol].join("");
  }
  let next = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  if (next < 0) next = lines.length;
  const after = lastContent(lines, next, start + 1);
  return insertAfter(lines, after < 0 ? start : after, line, eol).join("");
}

/** Adds a body line such as `Validated: ...` after the last content line before `## History` (or the end of the file). */
export function addBodyLine(md: string, line: string): string {
  const lines = split(md);
  const hist = lines.findIndex((l) => /^##\s+History\s*$/i.test(bare(l)));
  const end = hist < 0 ? lines.length : hist;
  const after = lastContent(lines, end);
  return insertAfter(lines, after, line, eolOf(md)).join("");
}
