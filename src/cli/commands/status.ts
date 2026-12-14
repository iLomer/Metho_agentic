import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { findProjectRoot } from "../project-root.js";
import { parseDomainMap, type Domain } from "../slices/domains.js";
import { readSlices } from "../slices/read.js";
import { statusMismatches } from "../slices/mismatch.js";
import { buildStatus } from "../slices/state.js";
import type { StatusJson } from "../slices/types.js";

const EMPTY_MESSAGE = "No slices yet. Open Claude Code and describe the work you want done.";

async function readDomains(root: string): Promise<Domain[]> {
  try {
    return parseDomainMap(await readFile(join(root, "ai/swarm/domain-map.md"), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Reads ai/slices and ai/swarm/domain-map.md (missing map means no domains). */
export async function readStatus(root: string): Promise<StatusJson> {
  const [set, domains] = await Promise.all([readSlices(root), readDomains(root)]);
  return buildStatus(set, domains, await statusMismatches(root, set));
}

const row = (label: string, id: string, detail: string): string => `${label.padEnd(13)}${id}  ${detail}`;

/** Human-readable status, no colours. */
export function formatStatus(status: StatusJson): string {
  const c = status.counts;
  const lines: string[] = [
    `backlog ${c.backlog} · todo ${c.todo} · in progress ${c["in-progress"]} · testing ${c.testing} · blocked ${c.blocked} · done ${c.done}`,
    "",
  ];
  for (const s of status.inProgress) lines.push(row("in progress", s.id, s.agent?.trim() || "-"));
  for (const s of status.blocked) lines.push(row("blocked", s.id, s.blocker.trim() || "-"));
  lines.push(`${"ready".padEnd(13)}${status.ready.length > 0 ? status.ready.join(", ") : "-"}`);
  const testing = [...status.epics.flatMap((e) => e.testing), ...status.unowned.testing].sort();
  if (testing.length > 0) lines.push(`${"testing".padEnd(13)}${testing.join(", ")}`);
  if (status.runTogether.length > 0) lines.push(`run together  ${status.runTogether.join(", ")}`);
  if (status.epics.length > 0) {
    lines.push("", "Epics:");
    for (const e of status.epics) lines.push(`  ${e.id}  ${e.name}  ${e.state}`);
  }
  if (status.problems.length > 0) {
    lines.push("", "Problems:");
    for (const p of status.problems) lines.push(`  ${p}`);
  }
  return lines.join("\n");
}

export async function runStatus(args: string[], cwd: string): Promise<number> {
  let json = false;
  for (const arg of args) {
    if (arg === "--json") json = true;
    else {
      process.stderr.write(`unknown option: ${arg}\n`);
      return 1;
    }
  }
  const root = await findProjectRoot(cwd);
  const status = await readStatus(root);
  if (json) {
    process.stdout.write(JSON.stringify(status, null, 2) + "\n");
    return 0;
  }
  const total = Object.values(status.counts).reduce((a, b) => a + b, 0);
  process.stdout.write((total === 0 ? EMPTY_MESSAGE : formatStatus(status)) + "\n");
  return 0;
}
