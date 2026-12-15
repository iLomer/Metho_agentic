import { execFile } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { gitCommonDir } from "../git.js";
import { boardColumns, type Board } from "./columns.js";

/** Where the board remembers the pane it opened: the repo's git folder, as slice reservations are, never `ai/`. */
const PANE_FILE = "meto-board-pane";
/** Tells the board pane which pane `--open` was called from: the session's pane, which carries the label. */
const SESSION_PANE = "METO_SESSION_PANE";
/** Set by `--open` in the board pane it starts: that pane belongs to the board, which closes it on quit. */
const OWNS_PANE = "METO_OWNS_PANE";
/** The reporter's name in Herdr, and the token holding the label (`$meto` in Herdr's sidebar rows). */
const SOURCE = "meto";
const TOKEN = "meto";
/** A Herdr call that takes longer than this has failed. */
const HERDR_TIMEOUT_MS = 10_000;
/** This meto's version, for the command printed outside Herdr. */
const { version: VERSION } = createRequire(import.meta.url)("../../../package.json") as { version: string };

/** True when the process runs inside a Herdr pane. */
export const inHerdr = (env: NodeJS.ProcessEnv): boolean => env.HERDR_ENV === "1";

/** Herdr's own words for a failed call: its JSON error message, else the first line it printed. */
function failure(command: string, error: Error, stderr: string): Error {
  try {
    const body = (JSON.parse(stderr) as { error?: { code?: unknown; message?: unknown } }).error;
    if (typeof body?.message === "string") return new Error(`${command} failed: ${body.message}`);
  } catch {
    // not Herdr's JSON error: use what it printed
  }
  const line = stderr.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== "") ?? error.message;
  return new Error(`${command} failed: ${line}`);
}

/** Runs `herdr <args>`; resolves with its stdout, rejects with one readable line when it fails, is missing or hangs. */
function herdr(args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  const command = `herdr ${args.slice(0, 2).join(" ")}`;
  return new Promise((resolve, reject) => {
    let settled = false;
    // On Windows `herdr` may be a .cmd shim, which only `cmd /c` finds on PATH.
    const [file, argv] = process.platform === "win32" ? ["cmd.exe", ["/d", "/c", "herdr", ...args]] : ["herdr", args];
    const child = execFile(file, argv, { env, windowsHide: true }, (error, stdout, stderr) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(failure(command, error, String(stderr)));
      else resolve(String(stdout));
    });
    // A timer settles the call, so a grandchild that keeps the pipes open cannot leave it pending.
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error(`${command} failed: no reply after ${HERDR_TIMEOUT_MS / 1000} seconds`));
    }, HERDR_TIMEOUT_MS);
  });
}

/** The file that remembers the board pane; undefined outside git, where nothing is remembered. */
async function paneFile(root: string): Promise<string | undefined> {
  const dir = await gitCommonDir(root);
  return dir === undefined ? undefined : join(dir, PANE_FILE);
}

async function rememberedPane(file: string | undefined): Promise<string> {
  if (file === undefined) return "";
  try {
    return (await readFile(file, "utf8")).trim();
  } catch {
    return "";
  }
}

/** True when `herdr pane get` finds the pane; a `not_found` error or any failure means it is gone. */
async function paneExists(id: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  if (id === "") return false;
  try {
    await herdr(["pane", "get", id], env);
    return true;
  } catch {
    return false;
  }
}

/** A path quoted for the pane's shell: Herdr starts PowerShell on Windows and a POSIX shell elsewhere. */
function quote(path: string, platform: NodeJS.Platform): string {
  // PowerShell also takes the typographic single quotes as quotes; doubling escapes each.
  return platform === "win32" ? `'${path.replace(/['‘’‚‛]/g, "$&$&")}'` : `'${path.replace(/'/g, "'\\''")}'`;
}

/** The command that starts this same meto's board: the node binary and script that run now, never a bare `meto`. */
function boardCommand(execPath: string, script: string, platform: NodeJS.Platform): string {
  const call = `${quote(execPath, platform)} ${quote(script, platform)} board`;
  return platform === "win32" ? `& ${call}` : call;
}

/** Splits the calling pane to the right, in the project, keeping focus; resolves with the new pane's ID from Herdr's JSON reply. */
async function splitPane(root: string, env: NodeJS.ProcessEnv): Promise<string> {
  const session = env.HERDR_PANE_ID ?? "";
  const pass = [...(session === "" ? [] : ["--env", `${SESSION_PANE}=${session}`]), "--env", `${OWNS_PANE}=1`];
  const stdout = await herdr(["pane", "split", "--current", "--direction", "right", "--no-focus", "--cwd", root, ...pass], env);
  let id: unknown;
  try {
    id = (JSON.parse(stdout) as { result?: { pane?: { pane_id?: unknown } } }).result?.pane?.pane_id;
  } catch {
    // not JSON: no pane ID
  }
  if (typeof id !== "string" || id === "") throw new Error("herdr pane split failed: its reply names no pane");
  return id;
}

/** `meto board --open`: prints the command outside Herdr; inside, opens (or reuses) a board pane to the right. */
export async function openBoard(root: string, env: NodeJS.ProcessEnv, write: (text: string) => void): Promise<number> {
  if (!inHerdr(env)) {
    // `meto` is on PATH only in Claude Code's shell; npx runs this same version in any terminal.
    write(`Not inside Herdr, so no pane was opened. In another terminal, in ${root}, run:\n  npx meto-cli@${VERSION} board\n`);
    return 0;
  }
  const file = await paneFile(root);
  if (await paneExists(await rememberedPane(file), env)) {
    write("The board is already open in its Herdr pane.\n");
    return 0;
  }
  try {
    const pane = await splitPane(root, env);
    await herdr(["pane", "run", pane, boardCommand(process.execPath, process.argv[1] ?? "", process.platform)], env);
    if (file !== undefined) await writeFile(file, pane + "\n");
    write("Opened the board in a new Herdr pane.\n");
    return 0;
  } catch (error) {
    process.stderr.write(`meto board: ${(error as Error).message}\n`);
    return 1;
  }
}

/** The sidebar label: what is building and what needs the owner. */
export function paneLabel(board: Board): string {
  const count = (title: string): number => boardColumns(board, "board").find((c) => c.title === title)?.count ?? 0;
  const parts: string[] = [];
  if (count("Building") > 0) parts.push(`${count("Building")} building`);
  if (count("Needs you") > 0) parts.push(`${count("Needs you")} needs you`);
  return parts.length > 0 ? parts.join(" · ") : "idle";
}

/**
 * On quit, inside Herdr: clears the `meto` token on the session's pane; for a board that `--open` started, also forgets
 * the stored pane ID and closes the board's own pane. Never throws and prints nothing: a failed call costs only its step.
 */
export async function leaveHerdr(root: string, env: NodeJS.ProcessEnv): Promise<void> {
  if (!inHerdr(env)) return;
  const session = env[SESSION_PANE] ?? "";
  if (session !== "") {
    await herdr(["pane", "report-metadata", session, "--source", SOURCE, "--clear-token", TOKEN], env).catch(() => undefined);
  }
  const own = env.HERDR_PANE_ID ?? "";
  if (env[OWNS_PANE] !== "1" || own === "") return;
  try {
    const file = await paneFile(root);
    if (file !== undefined && (await rememberedPane(file)) === own) await rm(file, { force: true });
  } catch {
    // the stored ID stays; the next --open finds the pane gone
  }
  await herdr(["pane", "close", own], env).catch(() => undefined);
}

/** Reports the label on the session's pane as the `meto` token; does nothing outside Herdr or when no session pane was passed. */
export async function reportLabel(label: string, env: NodeJS.ProcessEnv): Promise<void> {
  const session = env[SESSION_PANE] ?? "";
  if (!inHerdr(env) || session === "") return;
  await herdr(["pane", "report-metadata", session, "--source", SOURCE, "--token", `${TOKEN}=${label}`], env);
}
