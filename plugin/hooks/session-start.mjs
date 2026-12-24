// meto SessionStart hook: primes Claude with where meto's files live, then shows the last handoff.
// Never throws: any error means exit 0 with nothing printed.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { policySettings } from "./policy.mjs";

// Claude Code shows about 2 KB of hook output and hides the rest, so the whole output stays under this.
const MAX_OUTPUT_BYTES = 1900;
const HEADER = "Handoff from the previous session (ai/handoff/current.md):";
const POINTER =
  "… (cut to fit the session start; the rest is in ai/handoff/current.md: read it before acting on the handoff)";

const PRIMER = [
  "meto 2.0 project.",
  "- Slices (one file each, with a Status line): ai/slices/",
  "- Decisions: ai/context/decisions.md. Domain words: ai/context/glossary.md.",
  "- Agent memory: .claude/agent-memory/ (read your own folder before you start).",
  "- Loop: /meto:grill, /meto:spec, /meto:slices, /meto:cook, /meto:pr, /meto:retro.",
  "- New work: pick the path yourself and say it in one line. Small, clear fix: do it now, test-first. Open questions: start meto:grill (it goes on to spec and slices). Clear work in several pieces: meto:slices, then offer /meto:cook. Open a PR only when asked.",
  "- A handoff file (ai/HANDOFF-*.md) is a plan: run meto:slices on it before building, so the tester checks the work.",
  "- When the last slice of a spec or epic is done, run meto:retro once for it.",
  "- Run `meto status` for the slice board: what is ready, blocked, in progress or done.",
  "- Agents: meto:developer builds a slice, meto:tester scores it, meto:epic runs an epic.",
  "- Before the session ends, overwrite ai/handoff/current.md for the next session. Only its start is shown here (about 600 bytes): put what matters most first.",
];

// Only for a policy with a reader (meto policy shows it); a policy that can't be read adds nothing.
const READER_LINE =
  "- Facts from a long file or log: `meto read` first, then only the lines it names. Its answer is a draft; not for a file you will edit.";

function hasReader() {
  try {
    return Boolean(policySettings()?.get("reader"));
  } catch {
    return false;
  }
}

const bytes = (str) => Buffer.byteLength(str, "utf8");

/** The longest start of `line` that fits in `limit` bytes, never splitting a character. */
function cutLine(line, limit) {
  let out = "";
  let used = 0;
  for (const ch of line) {
    const n = bytes(ch);
    if (used + n > limit) break;
    out += ch;
    used += n;
  }
  return out;
}

/** The handoff as printable text that fits in `budget` bytes (newlines included), or null when missing, empty or unreadable. */
function readHandoff(file, budget) {
  try {
    let text = readFileSync(file, "utf8");
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    text = text.replace(/\r\n?/g, "\n");
    if (text.trim() === "") return null;
    const lines = text.replace(/\n+$/, "").split("\n");
    // Each printed line costs its bytes plus one newline.
    const whole = lines.reduce((sum, l) => sum + bytes(l) + 1, 0);
    if (whole <= budget) return lines.join("\n");
    let left = budget - bytes(POINTER) - 1;
    const kept = [];
    for (const l of lines) {
      const cost = bytes(l) + 1;
      if (cost > left) break;
      kept.push(l);
      left -= cost;
    }
    if (kept.length === 0) {
      const first = cutLine(lines[0], Math.max(0, left - 1));
      if (first !== "") kept.push(first);
    }
    return [...kept, POINTER].join("\n");
  } catch {
    return null;
  }
}

try {
  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  if (existsSync(join(root, "ai", "slices"))) {
    const primer = hasReader() ? [...PRIMER, READER_LINE] : PRIMER;
    const out = [...primer];
    const base = [...primer, "", HEADER].join("\n") + "\n";
    const handoff = readHandoff(join(root, "ai", "handoff", "current.md"), MAX_OUTPUT_BYTES - bytes(base));
    if (handoff !== null) out.push("", HEADER, handoff);
    process.stdout.write(out.join("\n") + "\n");
  }
} catch {
  // never fail the session
}
process.exitCode = 0;
