import { readFile } from "node:fs/promises";
import type { Policy } from "./policy.js";

type ReadKind = "blocked" | "read-after-block" | "long-read";

interface ProjectUsage {
  chores: Map<string, number>;
  calls: number;
  input: number;
  output: number;
  reads: Record<ReadKind, number>;
}

interface UsageReport {
  projects: Map<string, ProjectUsage>;
  estimate: number;
  weekly: string[];
  notices: string[];
}

function projectUsage(projects: Map<string, ProjectUsage>, name: string): ProjectUsage {
  const existing = projects.get(name);
  if (existing) return existing;
  const project: ProjectUsage = {
    chores: new Map(),
    calls: 0,
    input: 0,
    output: 0,
    reads: { blocked: 0, "read-after-block": 0, "long-read": 0 },
  };
  projects.set(name, project);
  return project;
}

interface LogRow extends Record<string, unknown> {
  ts: string;
  project: string;
}

/** The local year and month of a time stamp, so logs written in UTC and in local time agree. */
function localMonth(ts: string): string | undefined {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return undefined;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** Text from a log, on one line: a newline in a value can't make a line of the report. */
const oneLine = (text: string): string => text.replace(/[\r\n]+/g, " ").trim();

function parseLogRow(line: string): LogRow | undefined {
  try {
    const row: unknown = JSON.parse(line);
    if (row && typeof row === "object" && !Array.isArray(row)) {
      const { ts, project } = row as Record<string, unknown>;
      if (typeof ts !== "string" || typeof project !== "string" || !oneLine(project)) return undefined;
      const month = localMonth(ts);
      if (month) return { ...row, ts: month, project: oneLine(project) };
    }
  } catch {
    // The caller counts malformed rows.
  }
}

/** A token count: a whole number from 0 up, 0 when missing, undefined when it is something else. */
function tokens(value: unknown): number | undefined {
  if (value === undefined) return 0;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

const WEEKLY = /^(\d{4})-(\d{2})-(\d{2})\b.*?(\d+(?:\.\d+)?)%/;

/** A weekly line as `yyyy-mm-dd: N%`: the first date and the first percentage on it. */
function weeklyEntry(line: string): string | undefined {
  const m = WEEKLY.exec(line);
  if (!m) return undefined;
  const [, y, mo, d, pct] = m;
  const date = new Date(Number(y), Number(mo) - 1, Number(d));
  if (date.getMonth() !== Number(mo) - 1 || date.getDate() !== Number(d) || Number(pct) > 100) return undefined;
  return `${y}-${mo}-${d}: ${pct}%`;
}

async function readLog(
  key: string,
  path: string | undefined,
  notices: string[],
  consume: (line: string) => boolean,
): Promise<void> {
  if (!path) return;
  let contents: string;
  try {
    contents = await readFile(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "error";
    notices.push(code === "ENOENT" ? `${key}: ${path} not found.` : `${key}: ${path} could not be read (${code}).`);
    return;
  }

  let skipped = 0;
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line && !line.startsWith("#") && !consume(line)) skipped++;
  }
  if (skipped > 0) notices.push(`${key}: ${skipped} ${skipped === 1 ? "line" : "lines"} could not be read.`);
}

export async function readUsageReport(policy: Policy, month: string): Promise<UsageReport> {
  const report: UsageReport = { projects: new Map(), estimate: 0, weekly: [], notices: [] };
  await readLog("reader-log", policy.readerLog, report.notices, (line) => {
    const row = parseLogRow(line);
    if (!row) return false;
    const { ts, project: name } = row;
    const chore = typeof row.chore === "string" ? oneLine(row.chore) : "";
    const input = tokens(row.in_tokens);
    const output = tokens(row.out_tokens);
    if (!chore || input === undefined || output === undefined) return false;
    if (ts !== month) return true;
    const project = projectUsage(report.projects, name);
    project.calls++;
    project.chores.set(chore, (project.chores.get(chore) ?? 0) + 1);
    project.input += input;
    project.output += output;
    report.estimate += input - output;
    return true;
  });
  await readLog("read-log", policy.readLog, report.notices, (line) => {
    const row = parseLogRow(line);
    if (!row) return false;
    const { kind, ts, project } = row;
    if (kind !== "blocked" && kind !== "read-after-block" && kind !== "long-read") return false;
    if (ts === month) projectUsage(report.projects, project).reads[kind]++;
    return true;
  });
  await readLog("claude-weekly", policy.claudeWeekly, report.notices, (line) => {
    const entry = weeklyEntry(line);
    if (!entry) return false;
    if (entry.slice(0, 7) === month) report.weekly.push(entry);
    return true;
  });
  return report;
}
