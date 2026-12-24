// meto PreToolUse hook for Read and Bash. Active only when the policy file named by METO_POLICY
// has a `reader` in its `## meto` section. Claude's first read of a long log in a session is
// stopped with a pointer to `meto read`; the same read again goes through. Long reads of other
// files are only counted. Counts go to the policy's read-log, never content.
// Never gets in the way: any error means exit 0 with nothing printed, which allows the call.
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { simpleCommands } from "./shell-words.mjs";

const DEFAULT_MIN_LINES = 300;
// A file this big is long whatever its line count; counting it would slow every read down.
const MAX_COUNT_BYTES = 64 * 1024 * 1024;
const STATE_DIR = join(tmpdir(), "meto-read-guard");
// Session state older than this is removed when the guard next writes.
const STATE_DAYS = 2;

/** The `## meto` section of the policy as key/value pairs, read the way the CLI's readPolicy reads it. */
function policyEntries(md) {
  const entries = new Map();
  const lines = md.replace(/^\uFEFF/, "").split(/\r?\n/);
  const start = lines.findIndex((l) => /^ {0,3}##[ \t]+meto\s*$/i.test(l));
  if (start < 0) return entries;
  for (const line of lines.slice(start + 1)) {
    if (/^ {0,3}#{1,2}(?:[ \t]|$)/.test(line)) break;
    if (line.trim().startsWith("```")) continue;
    const item = line
      .trim()
      .replace(/^([-*]|\d+\.)\s+(\[[ xX]\]\s+)?/, "")
      .replace(/^`(.*)`$/, "$1")
      .trim();
    if (item === "" || item.startsWith("#") || /^<.*>$/.test(item)) continue;
    // As readPolicy: `key: value`, or a bare `key:` with an empty value.
    const found = item.indexOf(": ");
    const sep = found < 0 && item.endsWith(":") ? item.length - 1 : found;
    if (sep < 0) continue;
    entries.set(item.slice(0, sep).trim().toLowerCase(), item.slice(sep + 1).trim().replace(/^`(.*)`$/, "$1"));
  }
  return entries;
}

function readSettings() {
  const source = process.env.METO_POLICY;
  if (!source) return null;
  const entries = policyEntries(readFileSync(source, "utf8"));
  if (!entries.get("reader")) return null;
  const raw = entries.get("reader-min-lines");
  const n = Number(raw);
  const minLines = raw !== undefined && /^\d+$/.test(raw) && Number.isSafeInteger(n) && n > 0 ? n : DEFAULT_MIN_LINES;
  return { minLines, readLog: entries.get("read-log") || null };
}

const isLog = (path) => /\.log$/i.test(path) || /(^|[\\/])logs[\\/]/i.test(path);

function linesIn(text) {
  let n = 0;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) n++;
  return text.length > 0 && !text.endsWith("\n") ? n + 1 : n;
}

/** Lines of a text file, Infinity when it is too big to count, null when it can't be read or is binary. */
function lineCount(path) {
  try {
    if (statSync(path).size > MAX_COUNT_BYTES) return Infinity;
    const buf = readFileSync(path);
    // UTF-16, as Windows PowerShell 5 writes with >, starts with a byte-order mark.
    if (buf[0] === 0xff && buf[1] === 0xfe) return linesIn(Buffer.from(buf.subarray(2)).toString("utf16le"));
    if (buf[0] === 0xfe && buf[1] === 0xff) return linesIn(Buffer.from(buf.subarray(2)).swap16().toString("utf16le"));
    if (buf.subarray(0, 8000).includes(0)) return null;
    return linesIn(buf.toString("latin1"));
  } catch {
    return null;
  }
}

/** A path as a shell wrote it, made absolute: quotes are gone already; `~` and Git Bash's /c/ are turned into real paths. */
function realPath(raw, cwd) {
  let p = raw.replace(/^~(?=[\\/]|$)/, homedir());
  if (process.platform === "win32") p = p.replace(/^\/([a-zA-Z])(?=\/|$)/, (_, d) => `${d.toUpperCase()}:`);
  return isAbsolute(p) ? p : resolve(cwd, p);
}

const PRINTERS = /^(cat|type|get-content|gc)$/i;
// Get-Content options that read part of a file, and those that take a value.
const PARTIAL_OPTIONS = /^-(tail|totalcount|head|first|last)$/i;
const VALUE_OPTIONS = /^-(encoding|delimiter|readcount|stream)$/i;

/** The files a printing command shows whole, or [] when it shows part of them. */
function printedFiles(words) {
  const files = [];
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (PARTIAL_OPTIONS.test(w)) return [];
    if (VALUE_OPTIONS.test(w)) i++;
    else if (!w.startsWith("-")) files.push(w);
  }
  return files;
}

const KEYWORDS = /^(then|do|else|elif|if|while|until|!|time|exec|command|nohup)$/;
// Commands that pass what they get on to the screen, unless sent to a file.
const SHOWN_ON = /^(tee|cat|more|less|out-host|out-string|out-default)$/i;

/** A command's words without leading variable settings and shell keywords. */
function commandWords(words) {
  let i = 0;
  while (i < words.length && (KEYWORDS.test(words[i]) || /^[A-Za-z_]\w*=/.test(words[i]))) i++;
  return words.slice(i);
}

const isCiLog = (words) =>
  words[0] === "gh" && words.indexOf("run") > 0 && words[words.indexOf("run") + 1] === "view" && words.some((w) => /^--log(-failed)?$/.test(w));

/** Whether the output of the piped command at `k` still reaches the screen whole. */
function shownAfterPipe(cmds, k) {
  for (let j = k + 1; j < cmds.length; j++) {
    if (!SHOWN_ON.test(commandWords(cmds[j].words)[0] ?? "") || cmds[j].redirected) return false;
    if (!cmds[j].piped) return true;
  }
  return false;
}

/** What a Bash command would print whole: the first log longer than `minLines`, a CI log, or null. */
function bashTarget(command, cwd, minLines) {
  let dir = cwd;
  const cmds = simpleCommands(command);
  for (let k = 0; k < cmds.length; k++) {
    const words = commandWords(cmds[k].words);
    const name = words[0] ?? "";
    if (/^(cd|set-location|sl|pushd)$/i.test(name) && words.length > 1) {
      dir = realPath(words[words.length - 1], dir);
      continue;
    }
    if (cmds[k].redirected || (cmds[k].piped && !shownAfterPipe(cmds, k))) continue;
    if (isCiLog(words)) return { key: words.join(" "), lines: Infinity, log: true };
    if (!PRINTERS.test(name)) continue;
    for (const raw of printedFiles(words).filter(isLog)) {
      const path = realPath(raw, dir);
      const lines = lineCount(path);
      if (lines !== null && lines > minLines) return { key: path, lines, log: true };
    }
  }
  return null;
}

/** What a tool call would read whole: { key, lines, log } or null. */
function target(input, cwd, minLines) {
  const tool = input.tool_input ?? {};
  if (input.tool_name === "Bash" && typeof tool.command === "string") return bashTarget(tool.command, cwd, minLines);
  if (input.tool_name !== "Read" || typeof tool.file_path !== "string") return null;
  const total = lineCount(tool.file_path);
  if (total === null) return null;
  const from = typeof tool.offset === "number" && tool.offset > 1 ? tool.offset - 1 : 0;
  const limit = typeof tool.limit === "number" && tool.limit > 0 ? tool.limit : Infinity;
  return { key: tool.file_path, lines: Math.min(Math.max(total - from, 0), limit), log: isLog(tool.file_path) };
}

function prune() {
  const old = Date.now() - STATE_DAYS * 24 * 3600 * 1000;
  for (const name of readdirSync(STATE_DIR)) {
    const file = join(STATE_DIR, name);
    if (statSync(file).mtimeMs < old) rmSync(file, { force: true });
  }
}

/** Whether this session was stopped on this read before; remembers it if not. Keeps hashes, not paths. */
function seenBefore(session, key) {
  const file = join(STATE_DIR, `${session.replace(/[^\w.-]/g, "_")}.json`);
  const hash = createHash("sha256").update(key).digest("hex").slice(0, 16);
  let seen = [];
  try {
    seen = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    seen = [];
  }
  if (seen.includes(hash)) return true;
  mkdirSync(STATE_DIR, { recursive: true });
  try {
    prune();
  } catch {
    // An old file that can't be removed doesn't matter.
  }
  writeFileSync(file, JSON.stringify([...seen, hash]));
  return false;
}

function count(readLog, project, kind, lines) {
  if (!readLog) return;
  try {
    mkdirSync(dirname(readLog), { recursive: true });
    const entry = { ts: new Date().toISOString(), project, kind, lines: Number.isFinite(lines) ? lines : null };
    appendFileSync(readLog, JSON.stringify(entry) + "\n");
  } catch {
    // Counting must never stop the guard.
  }
}

function deny(lines) {
  const size = Number.isFinite(lines) ? `This log has ${lines} lines.` : "This is a long log.";
  const reason = `meto: ${size} Hand it to the local reader first: meto read "<what you need from it>" --file <the log> --chore logs (save a CI log to a file first). Then read only the lines its answer points to, with offset and limit. If meto read fails, run this same read again: it will go through.`;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
}

function main() {
  const settings = readSettings();
  if (!settings) return;
  const input = JSON.parse(readFileSync(0, "utf8"));
  const cwd = input.cwd || process.cwd();
  const t = target(input, cwd, settings.minLines);
  if (!t || !(t.lines > settings.minLines)) return;
  const project = basename(process.env.CLAUDE_PROJECT_DIR || cwd);
  if (!t.log) return count(settings.readLog, project, "long-read", t.lines);
  if (typeof input.session_id !== "string" || input.session_id === "") return count(settings.readLog, project, "long-read", t.lines);
  if (seenBefore(input.session_id, t.key)) return count(settings.readLog, project, "read-after-block", t.lines);
  count(settings.readLog, project, "blocked", t.lines);
  deny(t.lines);
}

try {
  main();
} catch {
  // Allow the call.
}
