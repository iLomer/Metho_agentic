import { spawn } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Readable } from "node:stream";
import { DOD_PATH, parseClaudeOnlyPaths, pathMatcher } from "../gate-checks.js";
import { readPolicy } from "../policy.js";
import { findProjectRoot } from "../project-root.js";
import { fillReaderTemplate } from "../reader-template.js";

interface ReadOptions {
  stdin?: Readable;
}

const READER_FAILED = "the reader failed; do this chore yourself.";

function report(message: string, code = 2): number {
  process.stderr.write(`meto read: ${message}\n`);
  return code;
}

function parseArgs(args: string[]) {
  const [task] = args;
  if (!task) return undefined;
  const files: string[] = [];
  let chore = "misc";
  let stdin = false;
  for (let i = 1; i < args.length; i += 2) {
    const option = args[i];
    if (option === "--stdin") {
      stdin = true;
      i--;
      continue;
    }
    const value = args[i + 1];
    if (value === undefined || value.startsWith("--")) return undefined;
    if (option === "--file") files.push(...value.split(",").filter(Boolean));
    else if (option === "--chore") chore = value || "misc";
    else return undefined;
  }
  return { task, files, chore, stdin };
}

// Windows and macOS file names ignore case, so a Claude-only pattern must too.
const IGNORE_CASE = process.platform === "win32" || process.platform === "darwin";

/** The Claude-only patterns of the project in `folder`, or [] when it has no definition of done. */
async function claudeOnlyPatterns(folder: string): Promise<string[]> {
  const md = await readFile(join(folder, DOD_PATH), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return "";
    throw error;
  });
  return parseClaudeOnlyPaths(md);
}

/** `folder` and every folder above it, up to the drive root. */
function foldersFrom(folder: string): string[] {
  const out = [folder];
  for (let dir = folder; dirname(dir) !== dir; dir = dirname(dir)) out.push(dirname(dir));
  return out;
}

/** Whether `rel`, a path relative to a folder, leaves that folder. A name like `..secret` stays in it. */
const leaves = (rel: string): boolean => rel === ".." || rel.startsWith(`..${sep}`) || rel.startsWith("../") || isAbsolute(rel);

/** Whether `path` is Claude-only in any project folder above it, this project and the ones around it included. */
async function isClaudeOnly(path: string, root: string): Promise<boolean> {
  const folders = [...new Set([...foldersFrom(dirname(path)), ...foldersFrom(root)])];
  for (const folder of folders) {
    const rel = relative(folder, path);
    if (rel === "" || leaves(rel)) continue;
    const matches = pathMatcher(await claudeOnlyPatterns(folder), IGNORE_CASE);
    if (matches(rel.split(sep).join("/"))) return true;
  }
  return false;
}

async function checkFiles(files: string[], cwd: string, root: string): Promise<string[] | string> {
  const canonicalRoot = await realpath(root);
  const checked: string[] = [];
  for (const file of files) {
    const path = resolve(cwd, file);
    const label = file.replace(/\r/g, "\\r").replace(/\n/g, "\\n");
    const refused = `${label} is Claude-only; read it yourself.`;
    if (await isClaudeOnly(path, root)) return refused;
    const canonical = await realpath(path).catch(() => undefined);
    if (canonical && (await isClaudeOnly(canonical, canonicalRoot))) return refused;
    const info = canonical && (await stat(canonical).catch(() => undefined));
    if (!info) return `${label} not found; do this chore yourself.`;
    if (!info.isFile()) return `${label} is not a file; do this chore yourself.`;
    checked.push(path);
  }
  return checked;
}

function launchReader(
  program: string, args: string[], cwd: string, stdin?: Readable,
): Promise<{ code: number; stderrNeedsNewline: boolean }> {
  return new Promise((done) => {
    const child = spawn(program, args, { cwd, shell: false, stdio: ["pipe", "pipe", "pipe"] });
    let stderrNeedsNewline = false;
    let startFailed = false;
    child.stdout.pipe(process.stdout, { end: false });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrNeedsNewline = chunk[chunk.length - 1] !== 10;
    });
    child.stderr.pipe(process.stderr, { end: false });
    // A reader may exit or close its input without consuming the whole stream.
    child.stdin.on("error", () => stdin?.unpipe(child.stdin));
    const onInputError = () => child.stdin.destroy();
    child.on("error", () => {
      startFailed = true;
      stdin?.unpipe(child.stdin);
    });
    child.on("close", (code) => {
      stdin?.unpipe(child.stdin);
      stdin?.off("error", onInputError);
      done({ code: startFailed ? 2 : code ?? 2, stderrNeedsNewline });
    });
    if (stdin) {
      stdin.once("error", onInputError);
      stdin.pipe(child.stdin);
    } else {
      child.stdin.end();
    }
  });
}

export async function runRead(args: string[], cwd: string, options: ReadOptions = {}): Promise<number> {
  const request = parseArgs(args);
  if (!request) return report('usage: meto-cli read "<task>" [--file a,b] [--chore C] [--stdin]');
  const policy = await readPolicy();
  if (!policy.reader) return report("no reader in the policy; read it yourself.");

  const root = await findProjectRoot(cwd);
  const files = await checkFiles(request.files, cwd, root)
    .catch(() => "could not check the project's files; read it yourself.");
  if (typeof files === "string") return report(files);
  const [program, ...readerArgs] = fillReaderTemplate(policy.reader, {
    task: request.task, files: files.join(","), chore: request.chore, project: basename(root) || root,
  });
  if (!program) return report(READER_FAILED);
  // Input goes to the reader only when asked: Claude's shell gives meto an input that never ends.
  const result = await launchReader(program, readerArgs, cwd, request.stdin ? options.stdin : undefined).catch(() => undefined);
  if (!result) return report(READER_FAILED);
  if (result.code !== 0) {
    if (result.stderrNeedsNewline) process.stderr.write("\n");
    return report(READER_FAILED, result.code);
  }
  return 0;
}
