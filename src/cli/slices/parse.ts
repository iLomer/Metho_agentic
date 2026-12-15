import type { ParsedSlice, SliceStatus } from "./types.js";
import { OPEN_STATUSES } from "./types.js";
import { budgetRound, currentRound, parseCommits, parseHistory, parseValidated, parseValidatedResult } from "./history.js";

const TITLE_RE = /^#\s+(\S+)\s+(?:—|--|-)\s+(.+)$/;
/** `**Key:** value` or `**Key**: value`, several per line separated by `|`. */
const FIELD_RE = /\*\*([^*:]+)(?::\*\*|\*\*:)\s*([^|]*?)\s*(?:\||$)/g;

/** Header keys a slice file may carry (lower case). `migrate` writes only these. */
export const KNOWN_HEADER_KEYS: readonly string[] = ["status", "epic", "size", "model", "spec", "blocker", "agent", "blocked by", "seams"];

/** Header fields from `from` up to the first `## `; `unknown` holds each unrecognised key as written, once. */
function readHeaderFields(lines: string[], from: number, scanUnknown: boolean): { fields: Map<string, string>; unknown: string[] } {
  const fields = new Map<string, string>();
  const unknown: string[] = [];
  for (const line of lines.slice(from)) {
    if (line.startsWith("## ")) break;
    if (!line.includes("**")) continue;
    for (const m of line.matchAll(FIELD_RE)) {
      const written = m[1].trim();
      const key = written.toLowerCase();
      if (!KNOWN_HEADER_KEYS.includes(key)) {
        if (scanUnknown && !unknown.some((u) => u.toLowerCase() === key)) unknown.push(written);
        continue;
      }
      if (!fields.has(key)) fields.set(key, m[2].trim());
    }
  }
  return { fields, unknown };
}

export function parseSliceFile(md: string, file: string, inDone: boolean): ParsedSlice {
  const problems: string[] = [];
  const lines = md.replace(/^\uFEFF/, "").split(/\r?\n/);
  const id = (file.split("/").pop() ?? file).replace(/\.md$/, "");

  let title = id;
  let titleFound = false;
  let titleAt = -1;
  for (const [i, line] of lines.entries()) {
    if (line.startsWith("## ")) break;
    const m = TITLE_RE.exec(line);
    if (m) {
      titleFound = true;
      titleAt = i;
      title = m[2].trim();
      if (m[1] !== id) problems.push(`${file}: header says ${m[1]}, file name says ${id}`);
      break;
    }
  }
  if (!titleFound) problems.push(`${file}: no title line, using ${id}`);

  const { fields, unknown } = readHeaderFields(lines, titleAt + 1, !inDone);
  for (const key of unknown) problems.push(`${file}: unknown header key "${key}"`);

  let status: SliceStatus = "backlog";
  const rawStatus = fields.get("status");
  if (inDone) {
    status = "done";
  } else if (rawStatus === undefined) {
    problems.push(`${file}: no Status line, read as backlog`);
  } else {
    const wanted = rawStatus.toLowerCase().replace(/^in\s+progress$/, "in-progress");
    const known = OPEN_STATUSES.find((s) => s === wanted);
    if (known) status = known;
    else if (wanted === "done") {
      status = "done";
      problems.push(`${file}: status is done but the file is not in ai/slices/done/; move it there`);
    } else problems.push(`${file}: unknown status "${rawStatus}", read as backlog`);
  }

  const blockedBy = (fields.get("blocked by") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "" && s.toLowerCase() !== "none");

  const rawEpic = fields.get("epic") ?? "";
  const noEpic = /^(none|-|n\/a)$/i.test(rawEpic) || /^none[\s(]/i.test(rawEpic);

  const history = parseHistory(lines);

  const opt = (key: string): string | undefined => fields.get(key) || undefined;

  return {
    slice: {
      id,
      title,
      status,
      epic: noEpic ? undefined : opt("epic"),
      size: opt("size"),
      model: opt("model"),
      blockedBy,
      blocker: status === "blocked" ? opt("blocker") : undefined,
      spec: opt("spec"),
      agent: opt("agent"),
      file,
      commits: parseCommits(lines),
      history,
      round: currentRound(history),
      budgetRound: budgetRound(history),
      validated: parseValidated(lines),
      validatedResult: parseValidatedResult(lines),
    },
    problems,
  };
}
