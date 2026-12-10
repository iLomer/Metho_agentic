/** Parser for the five 0.x column files (`ai/tasks/tasks-*.md`). */

export interface OldBlock {
  id: string;
  title: string;
  fields: Map<string, string>;
  body: string;
  file: string;
  line: number;
}

export interface ColumnParse {
  blocks: OldBlock[];
  groups: { heading: string; line: number }[];
  problems: string[];
}

const SLICE_HEADING = /^## \[([^\]]*)\]\s*(?:—|--|-)\s*(.+)$/;
const FIELD = /^\*\*([^*:]+):\*\*\s*(.*)$/;

function collectFields(lines: string[], fields: Map<string, string>): void {
  for (const line of lines) {
    for (const part of line.split(" | ")) {
      const m = FIELD.exec(part.trim());
      if (!m) continue;
      const key = m[1].trim().toLowerCase();
      if (!fields.has(key)) fields.set(key, m[2].trim());
    }
  }
}

function trimBody(lines: string[]): string {
  const isFiller = (l: string) => l.trim() === "" || l.trim() === "---";
  let start = 0;
  let end = lines.length;
  while (start < end && isFiller(lines[start])) start++;
  while (end > start && isFiller(lines[end - 1])) end--;
  return lines.slice(start, end).join("\n");
}

export function parseColumnFile(md: string, file: string): ColumnParse {
  const text = md.charCodeAt(0) === 0xfeff ? md.slice(1) : md;
  const lines = text.split(/\r?\n/);
  const first = parseLines(lines, file, true);
  if (first.openFenceLine === null) return first.result;
  // An unclosed fence would swallow every later block: read again without fences.
  const second = parseLines(lines, file, false).result;
  second.problems.push(`${file}:${first.openFenceLine}: unclosed code fence; read without fence tracking`);
  return second;
}

function parseLines(
  lines: string[],
  file: string,
  trackFences: boolean,
): { result: ColumnParse; openFenceLine: number | null } {
  const result: ColumnParse = { blocks: [], groups: [], problems: [] };

  let current: { block: OldBlock; lines: string[] } | null = null;
  const close = () => {
    if (!current) return;
    current.block.body = trimBody(current.lines);
    collectFields(current.lines, current.block.fields);
    result.blocks.push(current.block);
    current = null;
  };

  let fence: { ch: string; len: number; line: number } | null = null;
  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    let inFence = false;
    if (trackFences) {
      if (fence === null) {
        const o = /^ {0,3}(`{3,}|~{3,})/.exec(raw);
        if (o) fence = { ch: o[1][0], len: o[1].length, line: lineNo };
      } else {
        const c = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(raw);
        if (c && c[1][0] === fence.ch && c[1].length >= fence.len) fence = null;
      }
      inFence = fence !== null;
    }
    if (inFence || !raw.startsWith("## ")) {
      current?.lines.push(raw);
      return;
    }
    close();
    const heading = raw.trimEnd();
    if (heading.startsWith("## [")) {
      const m = SLICE_HEADING.exec(heading);
      const id = m?.[1].trim() ?? "";
      if (!m || id === "") {
        result.problems.push(`${file}:${lineNo}: cannot read slice heading "${heading}"`);
        return;
      }
      current = {
        block: { id, title: m[2].trim(), fields: new Map(), body: "", file, line: lineNo },
        lines: [],
      };
      return;
    }
    result.groups.push({ heading, line: lineNo });
  });
  close();
  return { result, openFenceLine: fence === null ? null : (fence as { line: number }).line };
}
