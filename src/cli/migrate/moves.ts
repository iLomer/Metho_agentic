import { lstat, readdir, readFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { ARCHIVE, errText, isMissing, probe, readText } from "./probe.js";

export const BOARD_ORDER = ["backlog", "todo", "in-progress", "in-testing", "done"].map((c) => `ai/tasks/tasks-${c}.md`);

export const RETIRED_BEFORE_EPIC_AGENTS = [
  "ai/backlog/epics.md",
  "ai/swarm/SWARM_AWARENESS.md",
  ".claude/agents/pm-agent.md",
  ".claude/agents/developer-agent.md",
  ".claude/agents/tester-agent.md",
];
export const RETIRED_AFTER_EPIC_AGENTS = [
  ".claude/skills/meto",
  ".claude/skills/meto-rubric",
  ".claude/skills/meto-swarm-guide",
  ".claude/workflows/meto-swarm.js",
];

export const COMMUNITY_AGENT = ".claude/agents/community-manager-agent.md";
const RULE_AGENT_MARKER = "<!-- agent: meto-";

const OLD_GUIDELINES = "ai/workflows/code-guidelines.md";
export const CODE_STANDARDS = "ai/workflows/code-standards.md";

const MAX_ARCHIVE_COPIES = 1000;

/** `ai/archive/meto-0.x/<rel>`, or `<name>-2<ext>`, `-3`, … when that is taken; undefined (with a problem) when none can be used. */
async function archiveTarget(root: string, rel: string, isDir: boolean, problems: string[]): Promise<string | undefined> {
  const target = `${ARCHIVE}/${rel}`;
  const ext = isDir ? "" : posix.extname(target);
  const stem = target.slice(0, target.length - ext.length);
  for (let n = 1; n <= MAX_ARCHIVE_COPIES; n++) {
    const candidate = n === 1 ? target : `${stem}-${n}${ext}`;
    const p = await probe(root, candidate);
    // A code file is archived as `<name>.txt`, so a `.txt` already there takes its name.
    const textTaken = !isDir && isArchivedCode(candidate) && (await probe(root, `${candidate}.txt`)) !== "missing";
    if (p === "missing" && !textTaken) return candidate;
    if (p === "missing") continue;
    if (typeof p === "object") {
      problems.push(`${candidate}: cannot check (${p.error}); ${rel} is not archived`);
      return undefined;
    }
  }
  problems.push(`${rel}: ${ARCHIVE} already holds ${MAX_ARCHIVE_COPIES} copies of it; not archived`);
  return undefined;
}

const CODE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".sh", ".ps1", ".py"];

/** Whether a file is code a linter, test runner or compiler would pick up (including package.json and tsconfig*.json). */
export function isArchivedCode(path: string): boolean {
  const name = posix.basename(path.replace(/\\/g, "/")).toLowerCase();
  return CODE_EXTENSIONS.some((e) => name.endsWith(e)) || name === "package.json" || /^tsconfig.*\.json$/.test(name);
}

/** Every file under `rel` (forward slashes, sorted), not following symlinks. A folder that cannot be read is a problem. */
async function listFiles(root: string, rel: string, problems: string[]): Promise<string[]> {
  const out: string[] = [];
  let entries;
  try {
    entries = await readdir(join(root, rel), { withFileTypes: true });
  } catch (error) {
    if (!isMissing(error)) problems.push(`${rel}: cannot read folder (${errText(error)}); code files in it are not renamed`);
    return out;
  }
  for (const e of entries) {
    const path = `${rel}/${e.name}`;
    if (e.isDirectory()) out.push(...(await listFiles(root, path, problems)));
    else if (e.isFile()) out.push(path);
  }
  return out.sort();
}

/** Whether `rel` is a symbolic link or junction. */
async function isLink(root: string, rel: string): Promise<boolean> {
  try {
    return (await lstat(join(root, rel))).isSymbolicLink();
  } catch {
    return false;
  }
}

/** `.txt` moves for the code files archived by `archiveMoves` and for those left in the archive by an earlier run. */
async function planTextMoves(
  root: string,
  archiveMoves: { from: string; to: string }[],
  notes: string[],
  problems: string[],
): Promise<{ from: string; to: string }[]> {
  /** An archived code file candidate, with the lower-cased names of every file archived alongside it. */
  const found: { path: string; siblings: Set<string> }[] = [];
  const add = (files: string[]) => {
    const siblings = new Set(files.map((f) => f.toLowerCase()));
    for (const path of files) found.push({ path, siblings });
  };
  for (const m of archiveMoves) {
    if (!m.to.startsWith(`${ARCHIVE}/`)) continue;
    if (await isLink(root, m.from)) {
      notes.push(`${m.to}: archived as a link; its code files are not renamed`);
    } else if ((await probe(root, m.from)) === "dir") {
      const prefix = m.from.length + 1;
      add((await listFiles(root, m.from, problems)).map((f) => `${m.to}/${f.slice(prefix)}`));
    } else add([m.to]);
  }
  if (!(await isLink(root, ARCHIVE))) add(await listFiles(root, ARCHIVE, problems));
  const moves: { from: string; to: string }[] = [];
  const seen = new Set<string>();
  for (const { path: from, siblings } of found) {
    if (!isArchivedCode(from) || seen.has(from)) continue;
    seen.add(from);
    const to = `${from}.txt`;
    const p = siblings.has(to.toLowerCase()) ? "file" : await probe(root, to);
    if (p === "missing") moves.push({ from, to });
    else problems.push(typeof p === "object" ? `${to}: cannot check (${p.error}); ${from} not renamed` : `${from}: ${to} already exists; not renamed`);
  }
  return moves;
}

/** The `.claude/rules/*.md` files (sorted) that carry the 0.x agent marker: they are 0.x agent files, not rules. */
async function markedRuleFiles(root: string): Promise<string[]> {
  // Read errors are reported by `ruleNotes`, which reads the same files.
  const ignored: string[] = [];
  let names: string[] = [];
  try {
    names = (await readdir(join(root, ".claude/rules"))).filter((n) => n.endsWith(".md")).sort();
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of names) {
    const rel = `.claude/rules/${name}`;
    if ((await readText(root, rel, ignored))?.includes(RULE_AGENT_MARKER)) out.push(rel);
  }
  return out;
}

export async function planMoves(root: string, notes: string[], problems: string[]): Promise<{ from: string; to: string }[]> {
  let epicAgents: string[] = [];
  try {
    epicAgents = (await readdir(join(root, ".claude/agents")))
      .filter((n) => n.startsWith("epic-agent") && n.endsWith(".md"))
      .sort()
      .map((n) => `.claude/agents/${n}`);
  } catch (error) {
    if (!isMissing(error)) problems.push(`.claude/agents: cannot read folder (${errText(error)})`);
  }
  const moves: { from: string; to: string }[] = [];
  for (const from of [...BOARD_ORDER, ...RETIRED_BEFORE_EPIC_AGENTS, ...epicAgents, ...RETIRED_AFTER_EPIC_AGENTS]) {
    const p = await probe(root, from);
    if (p === "missing") continue;
    if (typeof p === "object") {
      problems.push(`${from}: cannot check (${p.error}); not archived`);
      continue;
    }
    const to = await archiveTarget(root, from, p === "dir", problems);
    if (to !== undefined) moves.push({ from, to });
  }
  for (const rel of await markedRuleFiles(root)) {
    const to = await archiveTarget(root, rel, false, problems);
    if (to !== undefined) moves.push({ from: rel, to });
  }
  const guidelines = await probe(root, OLD_GUIDELINES);
  if (typeof guidelines === "object") problems.push(`${OLD_GUIDELINES}: cannot check (${guidelines.error}); not renamed`);
  else if (guidelines !== "missing") {
    if ((await probe(root, CODE_STANDARDS)) === "missing") moves.push({ from: OLD_GUIDELINES, to: CODE_STANDARDS });
    else notes.push(`${CODE_STANDARDS} already exists; ${OLD_GUIDELINES} stays where it is`);
  }
  const textMoves = await planTextMoves(root, moves, notes, problems);
  if (textMoves.length > 0) {
    moves.push(...textMoves);
    notes.push(`Archived code files get .txt added (${textMoves.length} ${textMoves.length === 1 ? "file" : "files"}), so lint, tests and type checks skip them.`);
  }
  return moves;
}
