import * as p from "@clack/prompts";
import { missingGateNote } from "../gate-advice.js";
import { applyMigration, MigrationApplyError } from "../migrate/apply.js";
import { ARCHIVE, planMigration } from "../migrate/plan.js";
import { probe } from "../migrate/probe.js";
import type { MigrationPlan } from "../migrate/plan.js";

const ARCHIVE_DIR = `${ARCHIVE}/`;
const stdinIsTTY = (): boolean => process.stdin.isTTY === true;

const out = (text: string): void => {
  process.stdout.write(text + "\n");
};
const fail = (text: string): number => {
  process.stderr.write(text + "\n");
  return 1;
};

/** The change list, then problems, then notes. */
function describePlan(plan: MigrationPlan): string[] {
  const lines: string[] = [];
  const renames = plan.moves.filter((m) => !m.to.startsWith(ARCHIVE_DIR));
  const archived = plan.moves.filter((m) => m.to.startsWith(ARCHIVE_DIR));
  if (plan.writes.length > 0) lines.push("Slices", ...plan.writes.map((w) => `  ${w.path}`));
  if (archived.length > 0) lines.push(`Moved to ${ARCHIVE_DIR}`, ...archived.map((m) => `  ${m.from} -> ${m.to}`));
  if (renames.length > 0) lines.push("Renamed", ...renames.map((m) => `  ${m.from} -> ${m.to}`));
  if (plan.settings) lines.push("settings.json", ...plan.settings.changes.map((c) => `  ${c}`));
  if (plan.problems.length > 0) lines.push("Problems", ...plan.problems.map((x) => `  ${x}`));
  if (plan.notes.length > 0) lines.push("Notes", ...plan.notes.map((n) => (n.startsWith(" ") ? n : `  ${n}`)));
  return lines;
}

async function askConfirm(message: string): Promise<boolean> {
  const answer = await p.confirm({ message });
  return !p.isCancel(answer) && answer;
}

async function sayMissingGate(root: string): Promise<void> {
  const note = await missingGateNote(root);
  if (note !== undefined) out(`\n${note}`);
}

/** Applies the plan; when a step fails, says what was done and what was not, and returns false. */
async function apply(root: string, plan: MigrationPlan): Promise<boolean> {
  try {
    await applyMigration(root, plan, out);
    return true;
  } catch (error) {
    if (!(error instanceof MigrationApplyError)) throw error;
    process.stderr.write(`migrate stopped: ${error.message}\n`);
    process.stderr.write(`Done (kept as is):\n${error.done.map((d) => `  ${d}`).join("\n") || "  nothing"}\n`);
    process.stderr.write(`Not done:\n${[error.failed, ...error.notDone].map((d) => `  ${d}`).join("\n")}\n`);
    process.stderr.write("Fix the cause above and run meto-cli migrate again; finished steps are kept.\n");
    return false;
  }
}

/** `meto-cli migrate [--check] [--yes]` */
export async function runMigrate(
  args: string[],
  cwd: string,
  isInteractive: () => boolean = stdinIsTTY,
  confirm: (message: string) => Promise<boolean> = askConfirm,
): Promise<number> {
  let check = false;
  let yes = false;
  for (const arg of args) {
    if (arg === "--check") check = true;
    else if (arg === "--yes" || arg === "-y") yes = true;
    else return fail(`unknown option: ${arg}`);
  }

  const plan = await planMigration(cwd);
  if (plan.nothingToDo) {
    out("Nothing to migrate.");
    for (const line of describePlan(plan)) out(line);
    if ((await probe(cwd, "ai/slices")) === "dir") await sayMissingGate(cwd);
    return 0;
  }

  for (const line of describePlan(plan)) out(line);
  if (check) {
    await sayMissingGate(cwd);
    return 0;
  }

  if (!yes) {
    if (!isInteractive()) return fail("migrate needs a terminal to confirm; run with --yes to apply or --check to preview");
    const message = plan.settings
      ? "Apply these changes? Nothing is deleted or overwritten, except .claude/settings.json as listed above."
      : "Apply these changes? Nothing is deleted or overwritten.";
    if (!(await confirm(message))) return fail("Cancelled. Nothing was changed.");
  }

  if (!(await apply(cwd, plan))) return 1;
  out("Migrated.");
  await sayMissingGate(cwd);
  return 0;
}
