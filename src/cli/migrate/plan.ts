/** Reads a 0.x project and plans its move to meto 2.0. Reads only; `migrate` applies the plan. */
import { lstat, readdir, readFile, stat } from "node:fs/promises";
import { join, posix } from "node:path";
import { parseColumnFile } from "./columns.js";
import type { ColumnParse, OldBlock } from "./columns.js";
import { blockedByFrom, epicFrom, modelFrom, renderSlice, sliceFileId } from "./convert.js";
import { migrateSettings } from "./settings.js";
import { redundantHeadings } from "./claude-md.js";
import { runGit } from "../git.js";
import { INSTALL_COMMANDS } from "../plugin-ref.js";
import { parseSliceFile } from "../slices/parse.js";
import type { SliceStatus } from "../slices/types.js";

export interface MigrationPlan {
  /** Relative paths, forward slashes. */
  writes: { path: string; content: string }[];
  moves: { from: string; to: string }[];
  /** Shown to the user after the change list. */
  notes: string[];
  problems: string[];
  /** No writes, no moves and no settings change. */
  nothingToDo: boolean;
  /** The new `.claude/settings.json`, present only when something in it changes. */
  settings?: { content: string; changes: string[]; before?: string };
}

export const ARCHIVE = "ai/archive/meto-0.x";

/** Column files in the order a duplicate id is taken from: the most advanced open column first, done last. */
const COLUMNS: { file: string; status: SliceStatus }[] = [
  { file: "ai/tasks/tasks-in-testing.md", status: "testing" },
  { file: "ai/tasks/tasks-in-progress.md", status: "in-progress" },
  { file: "ai/tasks/tasks-todo.md", status: "todo" },
  { file: "ai/tasks/tasks-backlog.md", status: "backlog" },
  { file: "ai/tasks/tasks-done.md", status: "done" },
];

/** Board order, for the archive moves. */
const BOARD_ORDER = ["backlog", "todo", "in-progress", "in-testing", "done"].map((c) => `ai/tasks/tasks-${c}.md`);

const RETIRED_BEFORE_EPIC_AGENTS = [
  "ai/backlog/epics.md",
  "ai/swarm/SWARM_AWARENESS.md",
  ".claude/agents/pm-agent.md",
  ".claude/agents/developer-agent.md",
  ".claude/agents/tester-agent.md",
];
const RETIRED_AFTER_EPIC_AGENTS = [
  ".claude/skills/meto",
  ".claude/skills/meto-rubric",
  ".claude/skills/meto-swarm-guide",
  ".claude/workflows/meto-swarm.js",
];

const COMMUNITY_AGENT = ".claude/agents/community-manager-agent.md";
const RULE_AGENT_MARKER = "<!-- agent: meto-";
const GITLEAKS_FILES = [".gitleaksignore", ".github/gitleaksignore", ".github/.gitleaksignore"];

const ARCHIVED_RULES_NOTE =
  "Archived agent and rule files may hold rules you added for this project (build commands, things never to do). meto 2.0 agents read CLAUDE.md and .claude/rules/, not the archive: copy what you still need into a rule file such as .claude/rules/project.md.";
const CLAUDE_MD_NOTE =
  "CLAUDE.md sections meto 0.x wrote. The plugin covers meto's part; read each section before removing it and keep any project rules in it (or move them to .claude/rules/):";

const OLD_GUIDELINES = "ai/workflows/code-guidelines.md";
const CODE_STANDARDS = "ai/workflows/code-standards.md";

const RENAMES = [
  "@meto-developer → @meto:developer",
  "@meto-tester → @meto:tester",
  "@meto-epic-<ID> → @meto:epic",
  "@meto-pm → /meto:grill, /meto:spec, /meto:slices",
  "/meto-swarm → /meto:cook",
  "/meto-board → meto-cli status",
  "/meto-slice → meto-cli slice",
];

const DEPENDENCY_FIELDS: { key: string; label: string }[] = [
  { key: "depends on", label: "Depends on" },
  { key: "needs", label: "Needs" },
];


/** At most this many archived copies of one path (`<name>-2` … `<name>-1000`). */
const MAX_ARCHIVE_COPIES = 1000;

const errCode = (error: unknown) => (error as NodeJS.ErrnoException).code;
const errText = (error: unknown) => errCode(error) ?? (error as Error).message;
const isMissing = (error: unknown) => errCode(error) === "ENOENT" || errCode(error) === "ENOTDIR";

/** What is at `rel`. A path that cannot be checked is an error, which callers treat as there, so it is never overwritten. */
type Probe = "missing" | "file" | "dir" | { error: string };

async function probe(root: string, rel: string): Promise<Probe> {
  try {
    return (await stat(join(root, rel))).isDirectory() ? "dir" : "file";
  } catch (error) {
    return isMissing(error) ? "missing" : { error: errText(error) };
  }
}

async function readText(root: string, rel: string, problems: string[]): Promise<string | undefined> {
  try {
    return await readFile(join(root, rel), "utf8");
  } catch (error) {
    if (!isMissing(error)) problems.push(`${rel}: cannot read file (${errText(error)})`);
    return undefined;
  }
}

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

async function planMoves(root: string, notes: string[], problems: string[]): Promise<{ from: string; to: string }[]> {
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

/** A 2.0 slice file for `fileId`, open or done, when one is there (or cannot be checked). */
async function existingSlice(
  root: string,
  fileId: string,
  problems: string[],
): Promise<{ path: string; inDone: boolean } | undefined> {
  for (const [path, inDone] of [
    [`ai/slices/${fileId}.md`, false],
    [`ai/slices/done/${fileId}.md`, true],
  ] as const) {
    const p = await probe(root, path);
    if (typeof p === "object") problems.push(`${path}: cannot check (${p.error}); treated as there`);
    if (p !== "missing") return { path, inDone };
  }
  return undefined;
}

/** The status the existing slice file at `path` gives; undefined (with a problem) when it cannot be read. */
async function existingStatus(root: string, path: string, inDone: boolean, problems: string[]): Promise<SliceStatus | undefined> {
  const text = await readText(root, path, problems);
  return text === undefined ? undefined : parseSliceFile(text, path, inDone).slice.status;
}

/** Whether the existing slice file at `path` already lists `blocker` in its Blocked by. */
async function listsBlocker(root: string, path: string, inDone: boolean, blocker: string): Promise<boolean> {
  try {
    return parseSliceFile(await readFile(join(root, path), "utf8"), path, inDone).slice.blockedBy.includes(blocker);
  } catch {
    return false;
  }
}

interface Chosen {
  block: OldBlock;
  status: SliceStatus;
  fileId: string;
  blockedBy: string[];
  /** Set when a 2.0 slice file is already there: the block is not written. */
  existing?: { path: string; inDone: boolean };
  /** Shown only when the slice is written. */
  notes: string[];
}

interface Duplicate {
  id: string;
  where: string[];
  /** Depends on, Needs or Blocks text differs between the copies. */
  differs: boolean;
  /** The id whose file name this one clashes with; it is then not converted. */
  clashWith?: string;
}

const LINK_KEYS = ["depends on", "needs", "blocks"];

/** One block per id, from the first column in COLUMNS order. File-name clashes are problems; duplicates are returned for reporting. */
function chooseBlocks(
  parses: { file: string; status: SliceStatus; parse: ColumnParse }[],
  problems: string[],
): { chosen: Chosen[]; duplicates: Duplicate[] } {
  const byId = new Map<string, { block: OldBlock; status: SliceStatus }[]>();
  for (const { status, parse } of parses) {
    for (const block of parse.blocks) {
      const list = byId.get(block.id) ?? [];
      list.push({ block, status });
      byId.set(block.id, list);
    }
  }
  const chosen: Chosen[] = [];
  const duplicates: Duplicate[] = [];
  const byFileName = new Map<string, string>();
  for (const [id, list] of byId) {
    const where = list.map(({ block }) => `${block.file}:${block.line}`);
    const fileId = sliceFileId(id);
    const clash = byFileName.get(fileId.toLowerCase());
    if (list.length > 1) {
      const links = list.map(({ block }) => LINK_KEYS.map((k) => block.fields.get(k)?.trim() ?? "").join("\n"));
      duplicates.push({ id, where, differs: new Set(links).size > 1, clashWith: clash });
    }
    if (clash !== undefined) {
      problems.push(`${where[0]}: ${id} and ${clash} both become ${fileId}.md; only ${clash} is converted`);
      continue;
    }
    byFileName.set(fileId.toLowerCase(), id);
    chosen.push({ ...list[0], fileId, blockedBy: [], notes: [] });
  }
  return { chosen, duplicates };
}

function duplicateProblem(d: Duplicate, chosen: Chosen[]): string {
  const c = chosen.find((x) => x.block.id === d.id);
  const outcome =
    d.clashWith !== undefined
      ? `not converted: file-name clash with ${d.clashWith}`
      : c?.existing
        ? `kept existing slice file ${c.existing.path}`
        : `converted from ${d.where[0]}`;
  const differs = d.differs ? `; dependencies differ between copies; check ${d.id}` : "";
  return `duplicate ${d.id} at ${d.where.join(", ")}; ${outcome}${differs}`;
}

/**
 * Fills `blockedBy` from Depends on and Needs, then inverts Blocks into the
 * open slices it names. A Blocks target this plan does not write (its slice
 * file exists, or it is not on the board) gets a note, so no link is lost.
 */
async function linkBlocks(root: string, chosen: Chosen[], knownIds: Set<string>, notes: string[], problems: string[]): Promise<void> {
  for (const c of chosen) {
    for (const { key, label } of DEPENDENCY_FIELDS) {
      const raw = c.block.fields.get(key);
      if (raw === undefined) continue;
      const { ids, freeText } = blockedByFrom(raw, knownIds);
      if (freeText) {
        c.notes.push(
          ids.length === 0
            ? `${c.fileId}: "${label}: ${raw}" is not a slice ID; it stays in the body, not in Blocked by`
            : `${c.fileId}: "${label}: ${raw}" has text besides slice IDs; that text stays in the body, not in Blocked by`,
        );
      }
      for (const id of ids.map(sliceFileId)) {
        if (id === c.fileId) c.notes.push(`${c.fileId}: blocked by itself in 0.x; left out of Blocked by`);
        else if (!c.blockedBy.includes(id)) c.blockedBy.push(id);
      }
    }
  }
  const byFileId = new Map(chosen.map((c) => [c.fileId, c]));
  for (const c of chosen) {
    const raw = c.block.fields.get("blocks");
    if (raw === undefined) continue;
    for (const id of blockedByFrom(raw, knownIds).ids.map(sliceFileId)) {
      const target = byFileId.get(id);
      if (id === c.fileId || target?.status === "done") continue;
      if (target && !target.existing) {
        if (!target.blockedBy.includes(c.fileId)) target.blockedBy.push(c.fileId);
        continue;
      }
      if (c.status === "done") continue; // A done blocker holds nothing up.
      const existing = target?.existing ?? (await existingSlice(root, id, problems));
      if (existing === undefined) {
        notes.push(`${id}: 0.x says ${c.fileId} blocks it; ${id} is not on the 0.x board, check it`);
      } else if (!existing.inDone && !(await listsBlocker(root, existing.path, existing.inDone, c.fileId))) {
        notes.push(`${id}: 0.x says ${c.fileId} blocks it; ${id}.md already exists, add ${c.fileId} to its Blocked by`);
      }
    }
  }
}

function epicNote(c: Chosen): string | undefined {
  const raw = c.block.fields.get("epic")?.trim();
  if (raw === undefined) return undefined;
  const epic = epicFrom(raw);
  if (epic !== undefined) return raw === epic ? undefined : `${c.fileId}: epic "${raw}" read as ${epic}`;
  if (/^(none\b|-$|n\/a$|$)/i.test(raw)) return undefined;
  return `${c.fileId}: epic "${raw}" names no E<n>; the slice has no Epic`;
}

function modelNote(c: Chosen): string | undefined {
  const raw = c.block.fields.get("model")?.trim();
  if (raw === undefined || raw === "" || modelFrom(raw) !== undefined) return undefined;
  return `${c.fileId}: model "${raw}" not understood, left out (kept in the 0.x text)`;
}

/** The id text before the last `-<digits><optional letter>`, counted once per id, most used first. */
function prefixCounts(ids: Iterable<string>): string | undefined {
  const counts = new Map<string, number>();
  for (const id of ids) {
    const m = /^(.+)-\d+[a-z]?$/.exec(id);
    if (m) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
  }
  if (counts.size === 0) return undefined;
  const sorted = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return `Slice prefixes in use: ${sorted.map(([p, n]) => `${p} (${n})`).join(", ")}`;
}

const OLD_RULE_MARKERS = [
  "<!-- agent: meto-",
  "tasks-todo.md",
  "tasks-in-progress.md",
  "tasks-in-testing.md",
  "tasks-done.md",
  "tasks-backlog.md",
  "@meto-developer",
  "@meto-tester",
  "@meto-pm",
];

const guidelinesNote = (file: string) =>
  `${file}: mentions code-guidelines.md, which migrate renames to ${CODE_STANDARDS}; update the reference.`;

/**
 * Notes for `.claude/rules/*.md` files written for 0.x and for mentions of
 * code-guidelines.md in CLAUDE.md and the rule files. These are the user's
 * files: migrate never moves or edits them.
 */
async function ruleNotes(
  root: string,
  claudeMd: string | undefined,
  archived: Map<string, string>,
  problems: string[],
): Promise<string[]> {
  const notes: string[] = [];
  if (claudeMd?.includes("code-guidelines.md")) notes.push(guidelinesNote("CLAUDE.md"));
  let names: string[] = [];
  try {
    names = (await readdir(join(root, ".claude/rules"))).filter((n) => n.endsWith(".md")).sort();
  } catch (error) {
    if (!isMissing(error)) problems.push(`.claude/rules: cannot read folder (${errText(error)})`);
  }
  for (const name of names) {
    const rel = `.claude/rules/${name}`;
    if (archived.has(rel)) continue;
    const text = await readText(root, rel, problems);
    if (text === undefined) continue;
    if (OLD_RULE_MARKERS.some((m) => text.includes(m))) {
      notes.push(
        `${rel}: written for meto 0.x (column files / 0.x agents); 2.0 agents will read it too. Archive it to ${ARCHIVE}/.claude/rules/ or update it.`,
      );
    }
    if (text.includes("code-guidelines.md")) notes.push(guidelinesNote(rel));
  }
  return notes;
}

/** A note when the community agent, which migrate keeps, still points at 0.x files or agents. */
async function communityNote(root: string, problems: string[]): Promise<string | undefined> {
  const text = await readText(root, COMMUNITY_AGENT, problems);
  if (text === undefined) return undefined;
  const found = ["ai/tasks/", ...OLD_RULE_MARKERS].filter((m) => text.includes(m));
  return found.length === 0
    ? undefined
    : `${COMMUNITY_AGENT}: kept (meto 2.0 has no community agent). It still mentions meto 0.x files or agents (${found.join(", ")}): update them.`;
}

async function prefixNote(root: string): Promise<string> {
  let prefix = "";
  try {
    prefix = await runGit(["config", "--get", "meto.slicePrefix"], root);
  } catch {
    // Not set, or not a git repo.
  }
  return prefix !== ""
    ? `Your prefix: ${prefix} (git config meto.slicePrefix)`
    : "Set your own prefix: git config meto.slicePrefix <your prefix>";
}

export async function planMigration(root: string): Promise<MigrationPlan> {
  const problems: string[] = [];
  const notes: string[] = [];
  const moveNotes: string[] = [];
  const linkNotes: string[] = [];

  const parses: { file: string; status: SliceStatus; parse: ColumnParse }[] = [];
  for (const { file, status } of COLUMNS) {
    const md = await readText(root, file, problems);
    if (md === undefined) continue;
    const parse = parseColumnFile(md, file);
    problems.push(...parse.problems);
    parses.push({ file, status, parse });
  }

  const moves = await planMoves(root, moveNotes, problems);
  const archivedAs = new Map(moves.map((m) => [m.from, m.to]));

  const knownIds = new Set(parses.flatMap((p) => p.parse.blocks.map((b) => b.id)));
  const { chosen, duplicates } = chooseBlocks(parses, problems);
  for (const c of chosen) c.existing = await existingSlice(root, c.fileId, problems);
  problems.push(...duplicates.map((d) => duplicateProblem(d, chosen)));
  await linkBlocks(root, chosen, knownIds, linkNotes, problems);

  const writes: { path: string; content: string }[] = [];
  for (const c of chosen) {
    if (c.existing) {
      // Only 0.x done vs 2.0 open is flagged: cook would rebuild finished work. 2.0 running ahead of a stale 0.x column is normal (R30).
      const now = c.status === "done" ? await existingStatus(root, c.existing.path, c.existing.inDone, problems) : undefined;
      if (now !== undefined && now !== "done") {
        const archive = archivedAs.get(c.block.file) ?? c.block.file;
        problems.push(
          `${c.fileId}: 0.x says ${c.status} but ${c.existing.path} says ${now}; compare with ${archive} and update the slice file`,
        );
      }
      continue;
    }
    const path = c.status === "done" ? `ai/slices/done/${c.fileId}.md` : `ai/slices/${c.fileId}.md`;
    writes.push({ path, content: renderSlice(c.block, c.status, c.blockedBy) });
    // A done slice is history: its epic, model and dependencies no longer steer anything.
    if (c.status !== "done") notes.push(...c.notes, ...[epicNote(c), modelNote(c)].filter((n): n is string => n !== undefined));
  }
  writes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  notes.push(...linkNotes);

  const openIds = new Set(chosen.filter((c) => c.status !== "done").map((c) => c.fileId));
  for (const { file, parse } of parses) {
    for (const g of parse.groups) {
      const named = blockedByFrom(g.heading, knownIds).ids.map(sliceFileId).filter((id) => openIds.has(id));
      if (named.length === 0) continue;
      notes.push(
        `${file}:${g.line}: group heading "${g.heading}" names open slices ${named.join(", ")}; it is not copied into them and stays in the archived column file`,
      );
    }
  }
  notes.push(...moveNotes);

  const prefixes = prefixCounts(knownIds);
  if (prefixes) notes.push(prefixes, await prefixNote(root));

  const claudeMd = await readText(root, "CLAUDE.md", problems);
  const headings = claudeMd === undefined ? [] : redundantHeadings(claudeMd);
  if (headings.length > 0) {
    notes.push(CLAUDE_MD_NOTE, ...headings.map((h) => `  ${h}`));
  }
  const community = await communityNote(root, problems);
  if (community !== undefined) notes.push(community);
  if (moves.some((m) => m.from.startsWith(".claude/agents/") || m.from.startsWith(".claude/rules/"))) notes.push(ARCHIVED_RULES_NOTE);
  notes.push(...(await ruleNotes(root, claudeMd, archivedAs, problems)));
  if (moves.some((m) => m.from.startsWith("ai/tasks/"))) {
    for (const file of GITLEAKS_FILES) {
      if ((await readText(root, file, problems))?.includes("ai/tasks/")) {
        notes.push(
          `${file}: names files under ai/tasks/, which migrate moves. gitleaks fingerprints include the path, so findings ignored there will be reported again from their new paths (ai/slices/ and ai/archive/meto-0.x/). Run gitleaks after migrating and add the new fingerprints.`,
        );
      }
    }
  }

  // Only a first migrate (it writes slices or moves column files) adds settings and needs the notes.
  const firstMigrate =
    writes.some((w) => w.path.startsWith("ai/slices/")) || moves.some((m) => m.from.startsWith("ai/tasks/"));

  let settings: MigrationPlan["settings"];
  const settingsText = await readText(root, ".claude/settings.json", problems);
  if (settingsText !== undefined) {
    try {
      const migrated = migrateSettings(settingsText, { firstMigrate });
      if (migrated.changes.length > 0) settings = { ...migrated, before: settingsText };
    } catch (error) {
      problems.push(`.claude/settings.json: ${(error as Error).message.replace(/^settings\.json is /, "")}; left as it is`);
    }
  }

  const nothingToDo = writes.length === 0 && moves.length === 0 && settings === undefined;
  if (!nothingToDo && firstMigrate) {
    notes.push("Renamed agents and commands:", ...RENAMES.map((r) => `  ${r}`));
    notes.push("Install the plugin:", ...INSTALL_COMMANDS.map((c) => `  ${c}`));
  }

  const plan: MigrationPlan = { writes, moves, notes, problems, nothingToDo };
  if (settings) plan.settings = settings;
  return plan;
}
