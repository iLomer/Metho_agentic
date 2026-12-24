import { readFile } from "node:fs/promises";
import { sectionLines } from "./gate-checks.js";

const DEFAULT_READER_MIN_LINES = 300;

export interface Policy {
  source: string | null;
  problem?: string;
  reader?: string;
  readerMinLines: number;
  readerLog?: string;
  readLog?: string;
  claudeWeekly?: string;
  notes: string[];
}

function policyEntries(markdown: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const line of sectionLines(markdown, /^ {0,3}##[ \t]+meto\s*$/i, /^ {0,3}#{1,2}(?:[ \t]|$)/)) {
    // sectionLines trims the trailing space from an empty value.
    const separator = line.indexOf(": ");
    const colon = separator === -1 && line.endsWith(":") ? line.length - 1 : separator;
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim().replace(/^`(.*)`$/, "$1");
    entries.set(key, value);
  }
  return entries;
}

export async function readPolicy(env: NodeJS.ProcessEnv = process.env): Promise<Policy> {
  const source = env.METO_POLICY || null;
  const policy: Policy = { source, readerMinLines: DEFAULT_READER_MIN_LINES, notes: [] };
  if (source === null) return policy;

  let markdown: string;
  try {
    markdown = await readFile(source, "utf8");
  } catch (error) {
    policy.problem = (error as NodeJS.ErrnoException).code ?? "file read failed";
    return policy;
  }

  const entries = policyEntries(markdown);
  const threshold = entries.get("reader-min-lines");
  if (threshold !== undefined) {
    const lines = Number(threshold);
    if (/^\d+$/.test(threshold) && Number.isSafeInteger(lines) && lines > 0) {
      policy.readerMinLines = lines;
    } else {
      policy.notes.push(`Note: reader-min-lines must be a positive whole number. Using ${DEFAULT_READER_MIN_LINES}.`);
    }
  }

  const reader = entries.get("reader");
  const readerLog = entries.get("reader-log");
  const readLog = entries.get("read-log");
  const claudeWeekly = entries.get("claude-weekly");
  if (reader) policy.reader = reader;
  if (readerLog) policy.readerLog = readerLog;
  if (readLog) policy.readLog = readLog;
  if (claudeWeekly) policy.claudeWeekly = claudeWeekly;
  return policy;
}
