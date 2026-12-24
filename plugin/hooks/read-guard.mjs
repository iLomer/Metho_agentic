// meto PreToolUse hook for Read and Bash. Active only when the policy file named by METO_POLICY
// has a `reader` in its `## meto` section. Claude's first read of a long log in a session is
// stopped with a pointer to `meto read`; the same read again goes through. Long reads of other
// files are only counted. Counts go to the policy's read-log, never content.
// Never gets in the way: any error means exit 0 with nothing printed, which allows the call.
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

const DEFAULT_MIN_LINES = 300;
// A file this big is long whatever its line count; counting it would slow every read down.
const MAX_COUNT_BYTES = 64 * 1024 * 1024;
const STATE_DIR = join(tmpdir(), "meto-read-guard");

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
    const sep = item.indexOf(": ");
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

/** Line count of a file, Infinity when it is too big to count, null when it can't be read. */
function lineCount(path) {
  try {
    const size = statSync(path).size;
    if (size > MAX_COUNT_BYTES) return Infinity;
    const buf = readFileSync(path);
    let n = 0;
    for (const b of buf) if (b === 10) n++;
    return buf.length > 0 && buf[buf.length - 1] !== 10 ? n + 1 : n;
  } catch {
    return null;
  }
}

const PRINT_WHOLE = /(?:^|[;&|(]\s*)(?:cat|type|Get-Content|gc)\s+(?:-(?:Path|LiteralPath)\s+)?("[^"]+"|'[^']+'|[^\s|;&>]+)/i;
const PARTIAL = /\|\s*(head|tail|Select-Object|select|grep|Select-String|findstr|wc)\b|\s-(Tail|TotalCount|Head|First|Last)\b/i;
const CI_LOG = /\bgh\s+run\s+view\b.*\s--log(-failed)?\b/;

/** What a tool call would read whole: { key, lines, log } or null. */
function target(input, cwd) {
  const tool = input.tool_input ?? {};
  if (input.tool_name === "Read" && typeof tool.file_path === "string") {
    const lines = lineCount(tool.file_path);
    if (lines === null) return null;
    if (typeof tool.limit === "number" && tool.limit > 0) return { key: tool.file_path, lines: Math.min(lines, tool.limit), log: isLog(tool.file_path) };
    return { key: tool.file_path, lines, log: isLog(tool.file_path) };
  }
  if (input.tool_name !== "Bash" || typeof tool.command !== "string") return null;
  const cmd = tool.command;
  if (CI_LOG.test(cmd) && !PARTIAL.test(cmd)) return { key: cmd.trim(), lines: Infinity, log: true };
  const m = PRINT_WHOLE.exec(cmd);
  if (!m || PARTIAL.test(cmd)) return null;
  const raw = m[1].replace(/^["']|["']$/g, "");
  if (!isLog(raw)) return null;
  const path = isAbsolute(raw) ? raw : resolve(cwd, raw);
  const lines = lineCount(path);
  return lines === null ? null : { key: path, lines, log: true };
}

function seenBefore(session, key) {
  const file = join(STATE_DIR, `${String(session).replace(/[^\w.-]/g, "_")}.json`);
  let seen = [];
  try {
    seen = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    seen = [];
  }
  if (seen.includes(key)) return true;
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(file, JSON.stringify([...seen, key]));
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
  const t = target(input, cwd);
  if (!t || !(t.lines > settings.minLines)) return;
  const project = basename(process.env.CLAUDE_PROJECT_DIR || cwd);
  if (!t.log) return count(settings.readLog, project, "long-read", t.lines);
  if (seenBefore(input.session_id ?? "none", t.key)) return count(settings.readLog, project, "read-after-block", t.lines);
  count(settings.readLog, project, "blocked", t.lines);
  deny(t.lines);
}

try {
  main();
} catch {
  // Allow the call.
}
