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

function parseLogRow(line: string): LogRow | undefined {
  try {
    const row: unknown = JSON.parse(line);
    if (row && typeof row === "object" && !Array.isArray(row)) {
      const { ts, project } = row as Record<string, unknown>;
      if (typeof ts === "string" && /^\d{4}-(0[1-9]|1[0-2])/.test(ts) && typeof project === "string" && project.trim()) {
        return { ...row, ts, project };
      }
    }
  } catch {
    // The caller counts malformed rows.
  }
}

function tokens(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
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
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    notices.push(`${key}: ${path} not found.`);
    return;
  }

  let skipped = 0;
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line && !consume(line)) skipped++;
  }
  if (skipped > 0) notices.push(`${key}: ${skipped} lines could not be read.`);
}

export async function readUsageReport(policy: Policy, month: string): Promise<UsageReport> {
  const report: UsageReport = { projects: new Map(), estimate: 0, weekly: [], notices: [] };
  await readLog("reader-log", policy.readerLog, report.notices, (line) => {
    const row = parseLogRow(line);
    if (!row) return false;
    const { chore, ts, project: name } = row;
    if (typeof chore !== "string" || !chore.trim()) return false;
    if (ts.slice(0, 7) !== month) return true;
    const project = projectUsage(report.projects, name);
    const input = tokens(row.in_tokens);
    const output = tokens(row.out_tokens);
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
    if (ts.slice(0, 7) === month) projectUsage(report.projects, project).reads[kind]++;
    return true;
  });
  await readLog("claude-weekly", policy.claudeWeekly, report.notices, (line) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01]): \d+(\.\d+)?%$/.test(line)) return false;
    if (line.slice(0, 7) === month) report.weekly.push(line);
    return true;
  });
  return report;
}
