import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runGit } from "../git.js";
import { findProjectRoot } from "../project-root.js";
import { readSlices } from "../slices/read.js";
import type { Slice, SliceStatus } from "../slices/types.js";
import { addBodyLine, setHeaderLine } from "../slices/write.js";

const STATUSES: readonly string[] = ["backlog", "todo", "in-progress", "testing", "blocked", "done"];
const USAGE = "usage: meto-cli move <slice> <status> [--agent <label>] [--reason <text>] [--blocker <text>]";

interface MoveArgs {
  id: string;
  to: SliceStatus;
  agent: string | undefined;
  reason: string | undefined;
  blocker: string | undefined;
}

function parseArgs(args: string[]): MoveArgs | string {
  const positional: string[] = [];
  const flags: Record<string, string | undefined> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--agent" || arg === "--reason" || arg === "--blocker") {
      const value = args[++i];
      if (value === undefined || value.trim() === "") return `${arg} needs a value`;
      flags[arg.slice(2)] = value;
    } else if (arg.startsWith("-")) {
      return `unknown option: ${arg}`;
    } else {
      positional.push(arg);
    }
  }
  if (positional.length !== 2) return USAGE;
  const [id, to] = positional;
  if (!STATUSES.includes(to)) return `unknown status: ${to} (one of ${STATUSES.join(", ")})`;
  return { id, to: to as SliceStatus, agent: flags.agent, reason: flags.reason, blocker: flags.blocker };
}

/** Why the move is refused, or undefined when the rule allows it. */
function refusal(slice: Slice, args: MoveArgs, doneIds: Set<string>): string | undefined {
  const { status: from } = slice;
  const { to } = args;
  const key = `${from} -> ${to}`;
  if (from === "done") return `${slice.id} is done; a done slice cannot move`;
  switch (key) {
    case "backlog -> todo":
    case "blocked -> todo":
      return undefined;
    case "todo -> in-progress": {
      const open = slice.blockedBy.filter((b) => !doneIds.has(b));
      return open.length > 0 ? `${slice.id} is blocked by ${open.join(", ")}, which ${open.length > 1 ? "are" : "is"} not done` : undefined;
    }
    case "in-progress -> testing":
      return slice.commits.length > 0 ? undefined : `${slice.id} has no Commits: line; record its commits before moving it to testing`;
    case "in-progress -> backlog":
      return args.reason ? undefined : "moving to backlog needs --reason (what needs re-slicing)";
    case "todo -> blocked":
    case "in-progress -> blocked":
      return args.blocker ? undefined : "moving to blocked needs --blocker (what is needed)";
    default:
      return `${from} -> ${to} is not a move this command makes`;
  }
}

const isLock = (error: unknown): boolean => error instanceof Error && error.message.includes("index.lock");

/** Runs a git command, once more when another agent holds the index lock. */
async function git(args: string[], cwd: string): Promise<string> {
  try {
    return await runGit(args, cwd);
  } catch (error) {
    if (!isLock(error)) throw error;
    return runGit(args, cwd);
  }
}

/** True when the slice file is in a git repo and is tracked or not ignored, so the move can commit it. */
async function committable(rel: string, cwd: string): Promise<boolean> {
  try {
    await runGit(["rev-parse", "--git-dir"], cwd);
  } catch {
    return false;
  }
  try {
    await runGit(["ls-files", "--error-unmatch", "--", rel], cwd);
    return true;
  } catch {
    // untracked: fall through to the ignore check
  }
  try {
    await runGit(["check-ignore", "-q", "--", rel], cwd);
    return false;
  } catch {
    return true;
  }
}

/** Moves a slice the way a builder or the owner does: checks the rule, writes the file, commits only that file. */
export async function runMove(args: string[], cwd: string): Promise<number> {
  const parsed = parseArgs(args);
  if (typeof parsed === "string") {
    process.stderr.write(parsed + "\n");
    return 1;
  }
  const root = await findProjectRoot(cwd);
  const set = await readSlices(root);
  const slice = [...set.open, ...set.done].find((s) => s.id === parsed.id);
  if (!slice) {
    process.stderr.write(`unknown slice: ${parsed.id}\n`);
    return 1;
  }
  const why = refusal(slice, parsed, new Set(set.done.map((s) => s.id)));
  if (why) {
    process.stderr.write(why + "\n");
    return 1;
  }

  const path = join(root, slice.file);
  let text = await readFile(path, "utf8");
  text = setHeaderLine(text, "Status", parsed.to);
  if (parsed.to === "in-progress" && parsed.agent) text = setHeaderLine(text, "Agent", parsed.agent);
  if (parsed.to === "blocked" && parsed.blocker) text = setHeaderLine(text, "Blocker", parsed.blocker);
  if (parsed.to === "backlog" && parsed.reason) text = addBodyLine(text, `NEEDS RE-SLICING: ${parsed.reason}`);
  await writeFile(path, text);

  if (await committable(slice.file, root)) {
    try {
      await git(["add", "--", slice.file], root);
      await git(["commit", "-q", "-m", `chore(${slice.id}): ${parsed.to}`, "--", slice.file], root);
    } catch (error) {
      process.stderr.write(`${slice.id} moved to ${parsed.to} but the commit failed: ${(error as Error).message}\n`);
      return 1;
    }
  }
  process.stdout.write(`${slice.id}: ${slice.status} -> ${parsed.to}\n`);
  return 0;
}
