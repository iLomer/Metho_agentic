import { spawn, execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { runGit } from "../git.js";
import { findProjectRoot } from "../project-root.js";
import { readSlices } from "../slices/read.js";
import { gateFilePath } from "../slices/round-files.js";

const DOD_PATH = "ai/workflows/definition-of-done.md";
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const TAIL_LINES = 30;

type CommandResult =
  | { command: string; kind: "exit"; code: number }
  | { command: string; kind: "timeout" }
  | { command: string; kind: "not-run" };

/** The lines under `## Gate` in the definition of done, in order (bullets and backticks stripped). */
export function parseGateCommands(md: string): string[] {
  const lines = md.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Gate\s*$/i.test(l));
  if (start < 0) return [];
  const commands: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    const command = line
      .trim()
      .replace(/^[-*]\s+/, "")
      .replace(/^`(.*)`$/, "$1")
      .trim();
    if (command !== "") commands.push(command);
  }
  return commands;
}

/** The lines under `## Protected paths` in the definition of done (bullets and backticks stripped). */
export function parseProtectedPaths(md: string): string[] {
  const lines = md.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Protected paths\s*$/i.test(l));
  if (start < 0) return [];
  const paths: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    const p = line.trim().replace(/^[-*]\s+/, "").replace(/^`(.*)`$/, "$1").trim();
    if (p !== "") paths.push(p);
  }
  return paths;
}

function globToRegExp(pattern: string): RegExp {
  let p = pattern.replace(/^\.\//, "");
  if (p.endsWith("/")) p += "**";
  let re = "";
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === "*") {
      if (p[i + 1] === "*") {
        re += ".*";
        i++;
        if (p[i + 1] === "/") i++;
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${re}$`);
}

/** Files changed outside ai/, from `git status`; empty when git cannot say. */
async function uncommittedOutsideAi(root: string): Promise<string[]> {
  let status: string;
  try {
    status = await runGit(["status", "--porcelain", "--untracked-files=all"], root);
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const line of status.split(/\r?\n/)) {
    const m = /^[ MADRCTU?!]{1,2} (.*)$/.exec(line);
    if (!m) continue;
    const file = (m[1].split(" -> ").pop() ?? "").replace(/^"(.*)"$/, "$1");
    if (file !== "" && !file.startsWith("ai/")) files.push(file);
  }
  return files;
}

/** Protected files (and the definition of done) that the commits edited, moved or deleted; new files do not count. */
async function editedProtected(root: string, commits: string[], patterns: string[]): Promise<string[]> {
  const matchers = [DOD_PATH, ...patterns].map(globToRegExp);
  const hit = new Set<string>();
  for (const sha of commits) {
    let diff: string;
    try {
      diff = await runGit(["diff-tree", "--root", "--no-commit-id", "--name-status", "-r", sha], root);
    } catch {
      continue;
    }
    for (const line of diff.split(/\r?\n/)) {
      const [status, ...paths] = line.split("\t");
      if (!status || status.startsWith("A")) continue;
      for (const p of paths) if (matchers.some((r) => r.test(p))) hit.add(p);
    }
  }
  return [...hit];
}

async function suggestGateSection(root: string): Promise<string> {
  const names: string[] = [];
  try {
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as { scripts?: Record<string, string> };
    for (const n of ["typecheck", "lint", "build", "test"]) if (pkg.scripts?.[n] !== undefined) names.push(n);
  } catch {
    // no readable package.json: suggest nothing specific
  }
  const cmds = names.map((n) => (n === "test" ? "npm test" : `npm run ${n}`));
  return ["## Gate", ...(cmds.length > 0 ? cmds : ["<one command per line, each exits 0 when the work is good>"])].join("\n");
}

function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === "win32") {
    execFile("taskkill", ["/pid", String(pid), "/T", "/F"], () => undefined);
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // already gone
  }
}

/** Runs one command through the system shell; a timer settles it, so a grandchild holding the pipes cannot hang it. */
function runCommand(command: string, cwd: string, timeoutMs: number): Promise<{ code: number | "timeout"; output: string }> {
  return new Promise((resolve) => {
    let output = "";
    let settled = false;
    const child = spawn(command, { cwd, shell: true, detached: process.platform !== "win32", windowsHide: true });
    const finish = (code: number | "timeout"): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, output });
    };
    const timer = setTimeout(() => {
      killTree(child.pid);
      finish("timeout");
    }, timeoutMs);
    child.stdout?.on("data", (d: Buffer) => (output += d.toString()));
    child.stderr?.on("data", (d: Buffer) => (output += d.toString()));
    child.on("error", (e) => {
      output += `${e.message}\n`;
      finish(127);
    });
    child.on("close", (code) => finish(code ?? 1));
  });
}

function describeResult(r: CommandResult): string {
  if (r.kind === "exit") return `exit ${r.code}`;
  return r.kind === "timeout" ? "timed out" : "not run";
}

function buildGateFile(pass: boolean, commit: string, results: CommandResult[], output: string): string {
  const failed = results.find((r) => r.kind !== "exit" || r.code !== 0);
  const ran = results.filter((r) => r.kind !== "not-run").length;
  const summary = pass
    ? [`All ${results.length} Gate commands exited 0.`, `Run on commit ${commit}.`]
    : [
        `Gate failed on commit ${commit}.`,
        `${ran} of ${results.length} commands ran.`,
        `First failure: \`${failed?.command}\` (${failed ? describeResult(failed) : "unknown"}).`,
      ];
  const tail = output.split(/\r?\n/).filter((l) => l.trim() !== "").slice(-TAIL_LINES).join("\n");
  return [
    `GATE: ${pass ? "PASS" : "FAIL"}`,
    `COMMIT: ${commit}`,
    "",
    "## Summary",
    ...summary.map((s) => `- ${s}`),
    "",
    "## Commands",
    ...results.map((r) => `- \`${r.command}\`: ${describeResult(r)}`),
    "",
    "## Output",
    "```",
    tail,
    "```",
    "",
  ].join("\n");
}

function parseArgs(args: string[]): { id: string; timeoutMs: number } | string {
  let id: string | undefined;
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--timeout") {
      const seconds = Number(args[++i]);
      if (!Number.isFinite(seconds) || seconds <= 0) return "--timeout needs a number of seconds";
      timeoutMs = seconds * 1000;
    } else if (arg.startsWith("-")) {
      return `unknown option: ${arg}`;
    } else if (id === undefined) {
      id = arg;
    } else {
      return `unexpected argument: ${arg}`;
    }
  }
  return id === undefined ? "usage: meto-cli gate <slice> [--timeout <seconds>]" : { id, timeoutMs };
}

/** Runs the Gate commands on the slice's last commit and writes the Gate file for its current round. */
export async function runGate(args: string[], cwd: string): Promise<number> {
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
  const commit = slice.commits[slice.commits.length - 1];
  if (commit === undefined) {
    process.stderr.write(`${slice.id} has no Commits: line; the developer records its commits there\n`);
    return 1;
  }

  const rel = gateFilePath(slice.id, slice.round);
  const file = join(root, rel);
  try {
    const lines = (await readFile(file, "utf8")).split(/\r?\n/);
    if (lines[0] === "GATE: PASS" && lines[1] === `COMMIT: ${commit}`) {
      process.stdout.write(`GATE: PASS\n${rel} already passed on ${commit}; no command ran\n`);
      return 0;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  let dod = "";
  try {
    dod = await readFile(join(root, DOD_PATH), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const commands = parseGateCommands(dod);
  if (commands.length === 0) {
    const suggestion = await suggestGateSection(root);
    process.stderr.write(`${DOD_PATH} has no Gate section. Add this to ${DOD_PATH}:\n\n${suggestion}\n`);
    return 1;
  }

  const dirty = await uncommittedOutsideAi(root);
  if (dirty.length > 0) {
    process.stderr.write(`uncommitted changes outside ai/; commit them first, no gate ran:\n${dirty.map((f) => `  ${f}`).join("\n")}\n`);
    return 1;
  }

  const edited = await editedProtected(root, slice.commits, parseProtectedPaths(dod));
  if (edited.length > 0) {
    const text = [
      "GATE: FAIL",
      `COMMIT: ${commit}`,
      "",
      "## Summary",
      "- The slice's commits changed the definition of done or a protected path; the gate fails whatever the commands would say.",
      ...edited.map((f) => `- Changed: ${f}`),
      "",
    ].join("\n");
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
    process.stdout.write(`GATE: FAIL\n${rel}\nchanged: ${edited.join(", ")}\n`);
    return 1;
  }

  const results: CommandResult[] = [];
  let output = "";
  let pass = true;
  for (const command of commands) {
    if (!pass) {
      results.push({ command, kind: "not-run" });
      continue;
    }
    const r = await runCommand(command, root, parsed.timeoutMs);
    output = r.output;
    if (r.code === "timeout") {
      results.push({ command, kind: "timeout" });
      pass = false;
    } else {
      results.push({ command, kind: "exit", code: r.code });
      if (r.code !== 0) pass = false;
    }
  }

  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, buildGateFile(pass, commit, results, output));
  process.stdout.write(`GATE: ${pass ? "PASS" : "FAIL"}\n${rel}\n`);
  return pass ? 0 : 1;
}
