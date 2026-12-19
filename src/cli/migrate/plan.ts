/** Reads a 0.x project and plans its move to meto 2.0. Reads only; `migrate` applies the plan. */
import { parseColumnFile } from "./columns.js";
import type { ColumnParse } from "./columns.js";
import { blockedByFrom, renderSlice, sliceFileId } from "./convert.js";
import { chooseBlocks, duplicateProblem, epicNote, existingSlice, existingStatus, linkBlocks, modelNote } from "./blocks.js";
import { isArchivedCode, planMoves } from "./moves.js";
import { ARCHIVE, readText } from "./probe.js";
import { communityNote, ruleNotes } from "./rule-notes.js";
import { migrateSettings } from "./settings.js";
import { redundantHeadings } from "./claude-md.js";
import { runGit } from "../git.js";
import { INSTALL_COMMANDS, RESTART_NOTE } from "../plugin-ref.js";
import type { SliceStatus } from "../slices/types.js";

export { ARCHIVE, isArchivedCode };
const GITLEAKS_FILES = [".gitleaksignore", ".github/gitleaksignore", ".github/.gitleaksignore"];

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


/** Column files in the order a duplicate id is taken from: the most advanced open column first, done last. */
const COLUMNS: { file: string; status: SliceStatus }[] = [
  { file: "ai/tasks/tasks-in-testing.md", status: "testing" },
  { file: "ai/tasks/tasks-in-progress.md", status: "in-progress" },
  { file: "ai/tasks/tasks-todo.md", status: "todo" },
  { file: "ai/tasks/tasks-backlog.md", status: "backlog" },
  { file: "ai/tasks/tasks-done.md", status: "done" },
];

/** Board order, for the archive moves. */


const ARCHIVED_RULES_NOTE =
  "Archived agent and rule files may hold rules you added for this project (build commands, things never to do). meto 2.0 agents read CLAUDE.md and .claude/rules/, not the archive: copy what you still need into a rule file such as .claude/rules/project.md.";
const CLAUDE_MD_NOTE =
  "CLAUDE.md sections meto 0.x wrote. The plugin covers meto's part; read each section before removing it and keep any project rules in it (or move them to .claude/rules/):";


const RENAMES = [
  "@meto-developer → @meto:developer",
  "@meto-tester → @meto:tester",
  "@meto-epic-<ID> → @meto:epic",
  "@meto-pm → /meto:grill, /meto:spec, /meto:slices",
  "/meto-swarm → /meto:cook",
  "/meto-board → meto-cli status",
  "/meto-slice → meto-cli slice",
];



/** At most this many archived copies of one path (`<name>-2` … `<name>-1000`). */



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
    notes.push("Install the plugin:", ...INSTALL_COMMANDS.map((c) => `  ${c}`), `  ${RESTART_NOTE}`);
  }

  const plan: MigrationPlan = { writes, moves, notes, problems, nothingToDo };
  if (settings) plan.settings = settings;
  return plan;
}