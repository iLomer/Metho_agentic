import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { runGit } from "../git.js";
import { findProjectRoot } from "../project-root.js";
import { budgetRounds, formatBudgetLine, formatRoundLine, ROUND_LIMIT } from "../slices/history.js";
import type { RoundEntry } from "../slices/history.js";
import { readSlices } from "../slices/read.js";
import { readRoundFiles, roundEntry } from "../slices/round-files.js";
import type { RoundFiles } from "../slices/round-files.js";
import type { Slice, SliceStatus } from "../slices/types.js";
import { addBodyLine, appendHistoryLine, removeHeaderLine, setHeaderLine } from "../slices/write.js";

const STATUSES: readonly string[] = ["backlog", "todo", "in-progress", "testing", "blocked", "done"];
const USAGE = "usage: meto-cli move <slice> <status> [--agent <label>] [--reason <text>] [--blocker <text>] [--question <text>]";
const FLAGS: readonly string[] = ["--agent", "--reason", "--blocker", "--question"];

interface MoveArgs {
  id: string;
  to: SliceStatus;
  agent: string | undefined;
  reason: string | undefined;
  blocker: string | undefined;
  /** The open question; the Blocker when testing -> todo ends the last round of the budget. */
  question: string | undefined;
}

/** What an allowed move does to the slice file. */
interface Change {
  /** The status written; blocked when testing -> todo ends the last round of the budget. */
  to: SliceStatus;
  limitReached: boolean;
  text: string;
  /** Where the file goes: its own path, or ai/slices/done/ for done. */
  target: string;
  /** The round files the move relied on, committed with the slice file. */
  evidence: string[];
}

function parseArgs(args: string[]): MoveArgs | string {
  const positional: string[] = [];
  const flags: Record<string, string | undefined> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (FLAGS.includes(arg)) {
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
  return { id, to: to as SliceStatus, agent: flags.agent, reason: flags.reason, blocker: flags.blocker, question: flags.question };
}

/** Why testing -> done is refused: it needs this round's gate PASS on the last commit and a passing score. */
function doneRefusal(slice: Slice, files: RoundFiles): string | undefined {
  const { id } = slice;
  const { round, gateFile, gate, scoreFile, score } = files;
  if (gate === "missing") return `${id} has no gate file for round ${round} (${gateFile}); run meto gate ${id} first`;
  if (gate === "unreadable") return `${gateFile} does not start with GATE: PASS or GATE: FAIL`;
  if (gate.result === "FAIL") return `${gateFile} says GATE: FAIL; ${id} goes back to todo, not to done`;
  const last = slice.commits[slice.commits.length - 1];
  if (gate.commit !== last) {
    return `${gateFile} passed on ${gate.commit ?? "no commit"}, not on ${id}'s last commit ${last ?? "(no Commits: line)"}; run meto gate ${id} again`;
  }
  if (score === "missing") return `${id} has no score file for round ${round} (${scoreFile})`;
  if (score === "unreadable") return `${scoreFile} does not start with a Result: line`;
  if (score === "FAIL") return `${scoreFile} says Result: FAIL; ${id} goes back to todo, not to done`;
  return undefined;
}

/** Why the move is refused, or undefined when the rule allows it. */
function refusal(slice: Slice, args: MoveArgs, doneIds: Set<string>, files: RoundFiles): string | undefined {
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
    case "in-progress -> todo":
      return args.reason ? undefined : "moving an in-progress slice back to todo needs --reason (why it was interrupted)";
    case "todo -> blocked":
    case "in-progress -> blocked":
    case "testing -> blocked":
      return args.blocker ? undefined : "moving to blocked needs --blocker (what is needed)";
    case "testing -> done":
      return doneRefusal(slice, files);
    case "testing -> todo": {
      const gateFail = typeof files.gate === "object" && files.gate.result === "FAIL";
      if (gateFail || files.score === "FAIL") return undefined;
      return `${slice.id} has neither a GATE: FAIL (${files.gateFile}) nor a Result: FAIL score (${files.scoreFile}) in round ${files.round}; testing -> todo needs one`;
    }
    default:
      return `${from} -> ${to} is not a move this command makes`;
  }
}

/** The Blocker when the round limit is reached and no question was given: names the budget's last gate and score files. */
function limitBlocker(slice: Slice, ended: Omit<RoundEntry, "kind">): string {
  const rounds = [...budgetRounds(slice.history), ended];
  const lastGate = rounds.map((r) => r.gateFile).filter((f) => f !== undefined).pop();
  const lastScore = rounds.map((r) => r.scoreFile).filter((f) => f !== undefined).pop();
  return `round limit reached (${ROUND_LIMIT} failed rounds); last gate file ${lastGate ?? "none"}; last score file ${lastScore ?? "none"}`;
}

/** Today as YYYY-MM-DD, local time. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The slice file's new text and place for an allowed move. */
function applyMove(slice: Slice, args: MoveArgs, files: RoundFiles, md: string): Change {
  const endsRound = slice.status === "testing" && (args.to === "done" || args.to === "todo");
  const limitReached = endsRound && args.to === "todo" && slice.budgetRound >= ROUND_LIMIT;
  const to: SliceStatus = limitReached ? "blocked" : args.to;
  const change: Change = { to, limitReached, text: setHeaderLine(md, "Status", to), target: slice.file, evidence: [] };
  if (to === "in-progress" && args.agent) change.text = setHeaderLine(change.text, "Agent", args.agent);
  if (to === "blocked" && args.blocker) change.text = setHeaderLine(change.text, "Blocker", args.blocker);
  if (to === "backlog" && args.reason) change.text = addBodyLine(change.text, `NEEDS RE-SLICING: ${args.reason}`);
  if (slice.status === "in-progress" && to === "todo") {
    change.text = addBodyLine(removeHeaderLine(change.text, "Agent"), `INTERRUPTED: ${args.reason}`);
  }
  if (endsRound) {
    const entry = roundEntry(files);
    change.text = appendHistoryLine(change.text, formatRoundLine(entry));
    if (files.gate !== "missing") change.evidence.push(files.gateFile);
    if (files.score !== "missing") change.evidence.push(files.scoreFile);
    if (to === "done") {
      change.text = addBodyLine(change.text, `Validated: ${today()} | Result: ${entry.score} | Score: ${files.scoreFile}`);
      change.target = `ai/slices/done/${slice.file.split("/").pop()}`;
    }
    if (limitReached) change.text = setHeaderLine(change.text, "Blocker", args.question ?? limitBlocker(slice, entry));
  }
  // Answering a slice blocked at the round limit gives it a new budget of rounds.
  if (slice.status === "blocked" && to === "todo" && slice.budgetRound > ROUND_LIMIT) {
    change.text = appendHistoryLine(change.text, formatBudgetLine());
  }
  return change;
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

/** True when git tracks the path. False outside a git repo. */
async function tracked(rel: string, cwd: string): Promise<boolean> {
  try {
    await runGit(["ls-files", "--error-unmatch", "--", rel], cwd);
    return true;
  } catch {
    return false;
  }
}

/** True when the path is in a git repo and is tracked or not ignored, so the move can commit it. */
async function committable(rel: string, cwd: string): Promise<boolean> {
  try {
    await runGit(["rev-parse", "--git-dir"], cwd);
  } catch {
    return false;
  }
  if (await tracked(rel, cwd)) return true;
  try {
    await runGit(["check-ignore", "-q", "--", rel], cwd);
    return false;
  } catch {
    return true;
  }
}

/** Writes the slice file to its new place and returns the paths to commit: none when git cannot take the slice file. */
async function writeSlice(root: string, slice: Slice, change: Change): Promise<string[]> {
  const moved = change.target !== slice.file;
  // Asked before the old file leaves the disk: git stages its removal only when it tracked it.
  const paths: string[] = moved && (await tracked(slice.file, root)) ? [slice.file] : [];
  const sliceCommittable = await committable(slice.file, root);
  await mkdir(dirname(join(root, change.target)), { recursive: true });
  await writeFile(join(root, change.target), change.text);
  if (moved) await rm(join(root, slice.file));
  if (sliceCommittable && (await committable(change.target, root))) paths.push(change.target);
  if (paths.length > 0) for (const p of change.evidence) if (await committable(p, root)) paths.push(p);
  return paths;
}

/** A slice started without naming a meto agent is probably built by hand, where the review is easily skipped. */
function warnByHand(id: string, agent = ""): void {
  if (/^meto:(developer|epic)\b/.test(agent)) return;
  process.stderr.write(
    `warning: ${id} was not started by a meto agent. Build it with /meto:cook; if cook does not start, restart Claude Code (the plugin loads only in a new session). If you build it by hand, meto:tester must still review it, never the one who built it.\n`,
  );
}

/** Moves a slice: checks the rule, writes the file (into done/ for done), commits it with the round files it relied on. */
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
  const files = await readRoundFiles(root, slice.id, slice.round);
  const why = refusal(slice, parsed, new Set(set.done.map((s) => s.id)), files);
  if (why) {
    process.stderr.write(why + "\n");
    return 1;
  }

  const change = applyMove(slice, parsed, files, await readFile(join(root, slice.file), "utf8"));
  const paths = await writeSlice(root, slice, change);
  if (paths.length > 0) {
    try {
      await git(["add", "--", ...paths], root);
      await git(["commit", "-q", "-m", `chore(${slice.id}): ${change.to}`, "--", ...paths], root);
    } catch (error) {
      process.stderr.write(`${slice.id} moved to ${change.to} but the commit failed: ${(error as Error).message}\n`);
      return 1;
    }
  }
  if (change.to === "in-progress") warnByHand(slice.id, parsed.agent);
  const note = change.limitReached ? ` (round limit of ${ROUND_LIMIT} reached)` : "";
  process.stdout.write(`${slice.id}: ${slice.status} -> ${change.to}${note}\n`);
  return 0;
}
