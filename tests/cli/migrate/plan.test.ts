import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdir, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { isArchivedCode, planMigration } from "../../../src/cli/migrate/plan.js";
import type { MigrationPlan } from "../../../src/cli/migrate/plan.js";
import { migrateSettings } from "../../../src/cli/migrate/settings.js";
import { parseSliceFile } from "../../../src/cli/slices/parse.js";
import { readSlices } from "../../../src/cli/slices/read.js";
import { buildStatus } from "../../../src/cli/slices/state.js";
import { parseColumnFile } from "../../../src/cli/migrate/columns.js";
import type { OldBlock } from "../../../src/cli/migrate/columns.js";
import { sliceFileId } from "../../../src/cli/migrate/convert.js";
import { INSTALL_COMMANDS } from "../../../src/cli/plugin-ref.js";
import { copyFixture, FIXTURE } from "../../helpers/fixture-project.js";

const A = "ai/archive/meto-0.x/";
const ARCHIVED_RULES_NOTE =
  "Archived agent and rule files may hold rules you added for this project (build commands, things never to do). meto 2.0 agents read CLAUDE.md and .claude/rules/, not the archive: copy what you still need into a rule file such as .claude/rules/project.md.";
const CLAUDE_MD_NOTE =
  "CLAUDE.md sections meto 0.x wrote. The plugin covers meto's part; read each section before removing it and keep any project rules in it (or move them to .claude/rules/):";

let base: string;
let root: string;
let cleanup: () => Promise<void>;

beforeEach(async () => {
  ({ base, root, cleanup } = await copyFixture("meto-plan-"));
});

afterEach(async () => {
  await cleanup();
});

async function listFiles(dir: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(join(dir, rel), { withFileTypes: true })) {
    if (e.name === ".git") continue;
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await listFiles(dir, p)));
    else out.push(`${p}:${await readFile(join(dir, p), "utf8")}`);
  }
  return out.sort();
}

const write = (plan: MigrationPlan, path: string) => plan.writes.find((w) => w.path === path)?.content;

async function apply(dir: string, plan: MigrationPlan): Promise<void> {
  for (const w of plan.writes) {
    await mkdir(dirname(join(dir, w.path)), { recursive: true });
    await writeFile(join(dir, w.path), w.content);
  }
  for (const m of plan.moves) {
    await mkdir(dirname(join(dir, m.to)), { recursive: true });
    await rename(join(dir, m.from), join(dir, m.to));
  }
  if (plan.settings) await writeFile(join(dir, ".claude/settings.json"), plan.settings.content);
}

/** A project holding only the given column files. */
async function board(name: string, columns: Record<string, string[]>): Promise<string> {
  const dir = join(base, name);
  await mkdir(join(dir, "ai/tasks"), { recursive: true });
  for (const [column, lines] of Object.entries(columns)) {
    await writeFile(join(dir, `ai/tasks/tasks-${column}.md`), lines.join("\n") + "\n");
  }
  return dir;
}

describe("planMigration on the 0.x fixture", () => {
  it("writes one slice per converted block, open and done", async () => {
    const plan = await planMigration(root);
    expect(plan.writes.map((w) => w.path).sort()).toEqual([
      "ai/slices/Lom_Slice-0301b.md",
      "ai/slices/done/slice-012.md",
      "ai/slices/done/slice-013.md",
      "ai/slices/slice-001.md",
      "ai/slices/slice-002.md",
      "ai/slices/slice-004.md",
      "ai/slices/slice-005.md",
      "ai/slices/slice-006.md",
      "ai/slices/slice-017-follow-up-2.md",
    ]);
    const status = (p: string) => parseSliceFile(write(plan, p)!, p, p.includes("/done/"));
    expect(status("ai/slices/slice-001.md").slice.status).toBe("backlog");
    expect(status("ai/slices/slice-004.md").slice.status).toBe("todo");
    expect(status("ai/slices/slice-017-follow-up-2.md").slice.status).toBe("in-progress");
    expect(status("ai/slices/slice-006.md").slice.status).toBe("testing");
    expect(status("ai/slices/done/slice-013.md").slice.status).toBe("done");
    for (const w of plan.writes) expect(status(w.path).problems).toEqual([]);
    expect(write(plan, "ai/slices/done/slice-013.md")).toContain("## not a heading\nnpm run import\n```\n\nDone.\n");
    expect(write(plan, "ai/slices/slice-017-follow-up-2.md")).toContain("0.x ID: `slice-017 follow-up 2`");
  });

  it("converts a duplicate id from its most advanced open column and reports both places", async () => {
    const plan = await planMigration(root);
    expect(plan.problems).toContain(
      "duplicate slice-002 at ai/tasks/tasks-todo.md:5, ai/tasks/tasks-backlog.md:17; converted from ai/tasks/tasks-todo.md:5; dependencies differ between copies; check slice-002",
    );
    const s = parseSliceFile(write(plan, "ai/slices/slice-002.md")!, "ai/slices/slice-002.md", false).slice;
    expect([s.status, s.epic]).toEqual(["todo", "E2"]);
    expect(write(plan, "ai/slices/slice-002.md")).toContain("Same id as the one in the backlog file.");
    expect(plan.problems).toContain('ai/tasks/tasks-backlog.md:29: cannot read slice heading "## [] -- nothing"');
  });

  it("carries each block body over verbatim", async () => {
    const plan = await planMigration(root);
    const first = new Map<string, OldBlock>();
    for (const c of ["in-testing", "in-progress", "todo", "backlog", "done"]) {
      const file = `ai/tasks/tasks-${c}.md`;
      for (const b of parseColumnFile(await readFile(join(root, file), "utf8"), file).blocks) {
        if (!first.has(sliceFileId(b.id))) first.set(sliceFileId(b.id), b);
      }
    }
    expect(plan.writes).toHaveLength(first.size);
    for (const w of plan.writes) {
      const b = first.get(w.path.split("/").pop()!.replace(/\.md$/, ""))!;
      let after = w.content.split("\n## From 0.x\n")[1];
      if (sliceFileId(b.id) !== b.id) {
        const idLine = "0.x ID: `" + b.id + "`\n\n";
        expect(after.startsWith(idLine)).toBe(true);
        after = after.slice(idLine.length);
      }
      expect(after).toBe(b.body + "\n");
    }
  });

  it("turns Depends on, Needs and an inverted Blocks into Blocked by", async () => {
    const plan = await planMigration(root);
    const blockedBy = (p: string) => parseSliceFile(write(plan, p)!, p, false).slice.blockedBy;
    expect(blockedBy("ai/slices/slice-005.md")).toEqual(["slice-004", "slice-006"]);
    expect(blockedBy("ai/slices/slice-017-follow-up-2.md")).toEqual(["slice-004"]);
    expect(blockedBy("ai/slices/Lom_Slice-0301b.md")).toEqual([]);
    expect(write(plan, "ai/slices/slice-001.md")).toContain("**Blocked by:** None");
  });

  it("archives the retired 0.x files and renames the code guidelines", async () => {
    const plan = await planMigration(root);
    const archived = [
      "ai/tasks/tasks-backlog.md",
      "ai/tasks/tasks-todo.md",
      "ai/tasks/tasks-in-progress.md",
      "ai/tasks/tasks-in-testing.md",
      "ai/tasks/tasks-done.md",
      "ai/backlog/epics.md",
      "ai/swarm/SWARM_AWARENESS.md",
      ".claude/agents/pm-agent.md",
      ".claude/agents/developer-agent.md",
      ".claude/agents/tester-agent.md",
      ".claude/agents/epic-agent-E1.md",
      ".claude/skills/meto",
      ".claude/skills/meto-rubric",
      ".claude/skills/meto-swarm-guide",
      ".claude/workflows/meto-swarm.js",
    ];
    expect(plan.moves).toEqual([
      ...archived.map((p) => ({ from: p, to: A + p })),
      { from: "ai/workflows/code-guidelines.md", to: "ai/workflows/code-standards.md" },
      { from: `${A}.claude/workflows/meto-swarm.js`, to: `${A}.claude/workflows/meto-swarm.js.txt` },
    ]);
    const moved = plan.moves.map((m) => m.from).join("\n");
    for (const kept of ["community-manager-agent", "growth-agent", "publish-content", ".claude/agent-memory", "domain-map", "decisions", "ai/rubric", "ai/handoff"]) {
      expect(moved).not.toContain(kept);
    }
  });

  it("renames archived code files to .txt, after the archive moves", async () => {
    const hooks = join(root, ".claude/skills/meto/hooks");
    await mkdir(hooks, { recursive: true });
    await mkdir(join(root, ".claude/skills/meto/types"), { recursive: true });
    await writeFile(join(hooks, "meto.ts"), "x");
    await writeFile(join(hooks, "board.test.ts"), "x");
    await writeFile(join(hooks, "hooks.json"), "{}");
    await writeFile(join(root, ".claude/skills/meto/types/index.d.ts"), "x");
    const plan = await planMigration(root);
    const skill = `${A}.claude/skills/meto`;
    const textMoves = plan.moves.filter((m) => m.to.endsWith(".txt"));
    expect(textMoves).toEqual([
      { from: `${skill}/hooks/board.test.ts`, to: `${skill}/hooks/board.test.ts.txt` },
      { from: `${skill}/hooks/meto.ts`, to: `${skill}/hooks/meto.ts.txt` },
      { from: `${skill}/types/index.d.ts`, to: `${skill}/types/index.d.ts.txt` },
      { from: `${A}.claude/workflows/meto-swarm.js`, to: `${A}.claude/workflows/meto-swarm.js.txt` },
    ]);
    const firstText = plan.moves.findIndex((m) => m.to.endsWith(".txt"));
    expect(plan.moves.slice(firstText).every((m) => m.to.endsWith(".txt"))).toBe(true);
    expect(plan.moves.some((m) => m.to.endsWith("hooks.json.txt"))).toBe(false);
    expect(plan.notes).toContain("Archived code files get .txt added (4 files), so lint, tests and type checks skip them.");
  });

  it("renames code left in an earlier archive, and is then done", async () => {
    const dir = await board("rerun", {});
    await mkdir(join(dir, A, "x"), { recursive: true });
    await writeFile(join(dir, A, "x/meto.ts"), "x");
    await writeFile(join(dir, A, "x/notes.md"), "x");
    const plan = await planMigration(dir);
    expect(plan.moves).toEqual([{ from: `${A}x/meto.ts`, to: `${A}x/meto.ts.txt` }]);
    expect(plan.notes).toContain("Archived code files get .txt added (1 file), so lint, tests and type checks skip them.");
    expect(plan.nothingToDo).toBe(false);
    await apply(dir, plan);
    expect((await planMigration(dir)).nothingToDo).toBe(true);
  });

  it("a re-run with only archive fixes left skips the rename and install notes", async () => {
    const dir = await board("rerun-notes", {});
    await mkdir(join(dir, "ai/slices"), { recursive: true });
    await mkdir(join(dir, A, ".claude/workflows"), { recursive: true });
    await writeFile(join(dir, A, ".claude/workflows/meto-swarm.js"), "x");
    const plan = await planMigration(dir);
    expect(plan.moves).toEqual([
      { from: `${A}.claude/workflows/meto-swarm.js`, to: `${A}.claude/workflows/meto-swarm.js.txt` },
    ]);
    expect(plan.notes).not.toContain("Renamed agents and commands:");
    expect(plan.notes).not.toContain("Install the plugin:");
  });

  it("a first migrate still prints the rename and install notes", async () => {
    const plan = await planMigration(root);
    expect(plan.notes).toContain("Renamed agents and commands:");
    expect(plan.notes).toContain("Install the plugin:");
  });

  it("does not overwrite an existing .txt", async () => {
    const dir = await board("collide", {});
    await mkdir(join(dir, A), { recursive: true });
    await writeFile(join(dir, A, "a.ts"), "x");
    await writeFile(join(dir, A, "a.ts.txt"), "y");
    const plan = await planMigration(dir);
    expect(plan.moves).toEqual([]);
    expect(plan.nothingToDo).toBe(true);
    expect(plan.problems).toContain(`${A}a.ts: ${A}a.ts.txt already exists; not renamed`);
  });

  it("does not follow a linked folder when renaming code", async () => {
    const outside = join(base, "shared");
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, "meto.ts"), "x");
    await rm(join(root, ".claude/skills/meto"), { recursive: true });
    try {
      await symlink(outside, join(root, ".claude/skills/meto"), process.platform === "win32" ? "junction" : "dir");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") return;
      throw error;
    }
    await mkdir(join(root, A, "old"), { recursive: true });
    await symlink(outside, join(root, A, "old/linked"), process.platform === "win32" ? "junction" : "dir");
    const plan = await planMigration(root);
    expect(plan.moves.filter((m) => m.to.endsWith("meto.ts.txt"))).toEqual([]);
    expect(plan.moves.some((m) => m.to === `${A}.claude/skills/meto`)).toBe(true);
    expect(plan.notes).toContain(`${A}.claude/skills/meto: archived as a link; its code files are not renamed`);
  });

  it("reports a .txt clash inside a folder archived in this run", async () => {
    const dir = join(root, ".claude/skills/meto");
    await writeFile(join(dir, "a.ts"), "x");
    await writeFile(join(dir, "A.ts.txt"), "y");
    const plan = await planMigration(root);
    const skill = `${A}.claude/skills/meto`;
    expect(plan.moves.some((m) => m.from === `${skill}/a.ts`)).toBe(false);
    expect(plan.problems).toContain(`${skill}/a.ts: ${skill}/a.ts.txt already exists; not renamed`);
  });

  it("archives a returning code file next to its earlier .txt as -2", async () => {
    await mkdir(join(root, A, ".claude/workflows"), { recursive: true });
    await writeFile(join(root, A, ".claude/workflows/meto-swarm.js.txt"), "old");
    const plan = await planMigration(root);
    expect(plan.moves).toContainEqual({ from: ".claude/workflows/meto-swarm.js", to: `${A}.claude/workflows/meto-swarm-2.js` });
    expect(plan.moves).toContainEqual({
      from: `${A}.claude/workflows/meto-swarm-2.js`,
      to: `${A}.claude/workflows/meto-swarm-2.js.txt`,
    });
  });

  it("says file for one and files for more", async () => {
    const dir = await board("one", {});
    await mkdir(join(dir, A), { recursive: true });
    await writeFile(join(dir, A, "a.ts"), "x");
    expect((await planMigration(dir)).notes).toContain("Archived code files get .txt added (1 file), so lint, tests and type checks skip them.");
  });

  it("migrates settings.json", async () => {
    const plan = await planMigration(root);
    const fixture = await readFile(join(root, ".claude/settings.json"), "utf8");
    expect(plan.settings).toEqual({ ...migrateSettings(fixture, { firstMigrate: true }), before: fixture });
    expect(plan.settings!.changes).toContain("removed CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS (it kept idle teammates alive)");
    expect(plan.nothingToDo).toBe(false);
  });

  it("notes prefixes, CLAUDE.md headings, group headings, free text, prose epics, renames and install commands", async () => {
    const plan = await planMigration(root);
    const n = plan.notes;
    const i = n.indexOf("Slice prefixes in use: slice (7), Lom_Slice (1)");
    expect(i).toBeGreaterThanOrEqual(0);
    expect(n[i + 1]).toBe("Set your own prefix: git config meto.slicePrefix <your prefix>");
    expect(n).toContain("  ## The Board");
    expect(n).toContain("  ### meto mod (`.claude/skills/meto/`)");
    expect(n.join("\n")).not.toContain("Our deploy notes");
    expect(n).toContain(
      'ai/tasks/tasks-todo.md:12: group heading "## Login polish (D012) -- slice-004, slice-005" names open slices slice-004, slice-005; it is not copied into them and stays in the archived column file',
    );
    expect(n).toContain('Lom_Slice-0301b: "Depends on: the next iOS build" is not a slice ID; it stays in the body, not in Blocked by');
    expect(n).toContain('slice-005: epic "E5 then E3" read as E5');
    for (const r of [
      "@meto-developer → @meto:developer",
      "@meto-tester → @meto:tester",
      "@meto-epic-<ID> → @meto:epic",
      "@meto-pm → /meto:grill, /meto:spec, /meto:slices",
      "/meto-swarm → /meto:cook",
      "/meto-board → meto-cli status",
      "/meto-slice → meto-cli slice",
    ]) {
      expect(n).toContain(`  ${r}`);
    }
    for (const c of INSTALL_COMMANDS) expect(n).toContain(`  ${c}`);
  });

  it("names the prefix set in git config", async () => {
    execFileSync("git", ["config", "meto.slicePrefix", "Lom_Slice"], { cwd: root });
    const n = (await planMigration(root)).notes;
    expect(n[n.indexOf("Slice prefixes in use: slice (7), Lom_Slice (1)") + 1]).toBe(
      "Your prefix: Lom_Slice (git config meto.slicePrefix)",
    );
  });

  it("reads only; it never writes", async () => {
    const before = await listFiles(root);
    await planMigration(root);
    expect(await listFiles(root)).toEqual(before);
  });
});

describe("planMigration on a project that is partly there", () => {
  it("keeps a slice file that exists, open or done, and says nothing when 2.0 is ahead of 0.x", async () => {
    await mkdir(join(root, "ai/slices/done"), { recursive: true });
    await writeFile(join(root, "ai/slices/slice-001.md"), "# slice-001 — mine\n**Status:** backlog\n");
    await writeFile(join(root, "ai/slices/done/slice-004.md"), "# slice-004 — mine\n");
    const plan = await planMigration(root);
    const paths = plan.writes.map((w) => w.path);
    expect(paths).not.toContain("ai/slices/slice-001.md");
    expect(paths).not.toContain("ai/slices/slice-004.md");
    expect(plan.notes.filter((n) => n.includes("kept (already there)"))).toEqual([]);
    expect(plan.problems.filter((p) => /^slice-00[14]:/.test(p))).toEqual([]);
  });

  it("archives next to an earlier archive as -2, -3", async () => {
    const at = (p: string) => join(root, A, p);
    await mkdir(dirname(at("ai/tasks/tasks-todo.md")), { recursive: true });
    await writeFile(at("ai/tasks/tasks-todo.md"), "old");
    await writeFile(at("ai/tasks/tasks-todo-2.md"), "older");
    await writeFile(at("ai/tasks/tasks-done.md"), "old");
    await mkdir(at(".claude/skills/meto"), { recursive: true });
    const plan = await planMigration(root);
    const to = (from: string) => plan.moves.find((m) => m.from === from)?.to;
    expect(to("ai/tasks/tasks-todo.md")).toBe(`${A}ai/tasks/tasks-todo-3.md`);
    expect(to("ai/tasks/tasks-done.md")).toBe(`${A}ai/tasks/tasks-done-2.md`);
    expect(to(".claude/skills/meto")).toBe(`${A}.claude/skills/meto-2`);
    expect(to("ai/tasks/tasks-backlog.md")).toBe(`${A}ai/tasks/tasks-backlog.md`);
  });

  it("points a kept slice at its column file's -2 archive", async () => {
    await mkdir(join(root, "ai/slices"), { recursive: true });
    await writeFile(join(root, "ai/slices/slice-002.md"), "# slice-002 — mine\n");
    await mkdir(join(root, A, "ai/tasks"), { recursive: true });
    await writeFile(join(root, A, "ai/tasks/tasks-todo.md"), "old");
    const plan = await planMigration(root);
    expect(plan.problems.filter((p) => p.startsWith("slice-002:"))).toEqual([]);
    expect(plan.problems).toContain(
      "duplicate slice-002 at ai/tasks/tasks-todo.md:5, ai/tasks/tasks-backlog.md:17; kept existing slice file ai/slices/slice-002.md; dependencies differ between copies; check slice-002",
    );
  });

  it("reports ids that share a file name, a slice blocked by itself, and an epic with no E<n>", async () => {
    const dir = join(base, "edge");
    await mkdir(join(dir, "ai/tasks"), { recursive: true });
    const md = [
      "## [x 1] -- First",
      "**Epic:** Accounts | **Needs:** x 1, y-2",
      "",
      "## [x-1] -- Same file name",
      "",
      "## [Y-2] -- Case only",
      "",
      "## [y-2] -- Case only too",
      "",
      "## [y-2] -- Again",
      "**Model:** gpt-4",
      "",
    ].join("\n");
    await writeFile(join(dir, "ai/tasks/tasks-todo.md"), md);
    const plan = await planMigration(dir);
    expect(plan.writes.map((w) => w.path)).toEqual(["ai/slices/Y-2.md", "ai/slices/x-1.md"]);
    expect(plan.problems).toEqual([
      "ai/tasks/tasks-todo.md:4: x-1 and x 1 both become x-1.md; only x 1 is converted",
      "ai/tasks/tasks-todo.md:8: y-2 and Y-2 both become y-2.md; only Y-2 is converted",
      "duplicate y-2 at ai/tasks/tasks-todo.md:8, ai/tasks/tasks-todo.md:10; not converted: file-name clash with Y-2",
    ]);
    expect(write(plan, "ai/slices/x-1.md")).toContain("**Blocked by:** y-2\n");
    expect(plan.notes).toContain("x-1: blocked by itself in 0.x; left out of Blocked by");
    expect(plan.notes).toContain('x-1: epic "Accounts" names no E<n>; the slice has no Epic');
  });

  it("does not rename the code guidelines over existing code standards", async () => {
    await writeFile(join(root, "ai/workflows/code-standards.md"), "mine");
    const plan = await planMigration(root);
    expect(plan.moves.some((m) => m.from === "ai/workflows/code-guidelines.md")).toBe(false);
    expect(plan.notes).toContain(
      "ai/workflows/code-standards.md already exists; ai/workflows/code-guidelines.md stays where it is",
    );
  });

  it("reports settings.json that is not JSON and leaves it alone", async () => {
    await writeFile(join(root, ".claude/settings.json"), "{ nope");
    const plan = await planMigration(root);
    expect(plan.settings).toBeUndefined();
    expect(plan.problems.some((p) => p.startsWith(".claude/settings.json: not valid JSON"))).toBe(true);
  });

  it("reports settings.json whose permissions.allow is not an array and leaves it alone", async () => {
    await writeFile(join(root, ".claude/settings.json"), JSON.stringify({ permissions: { allow: "Read" } }));
    const plan = await planMigration(root);
    expect(plan.settings).toBeUndefined();
    expect(plan.problems.some((p) => p.startsWith(".claude/settings.json:") && p.includes("permissions.allow"))).toBe(true);
  });

  it("needs nothing for a folder with no 0.x columns and migrated settings", async () => {
    const dir = join(base, "migrated");
    await mkdir(join(dir, ".claude"), { recursive: true });
    const fixture = await readFile(join(FIXTURE, ".claude/settings.json"), "utf8");
    await writeFile(join(dir, ".claude/settings.json"), migrateSettings(fixture, { firstMigrate: true }).content);
    const plan = await planMigration(dir);
    expect(plan).toMatchObject({ writes: [], moves: [], problems: [], nothingToDo: true });
    expect(plan.settings).toBeUndefined();
  });

  it("needs nothing for an empty folder, with no settings.json", async () => {
    const dir = join(base, "empty");
    await mkdir(dir);
    expect(await planMigration(dir)).toEqual({ writes: [], moves: [], notes: [], problems: [], nothingToDo: true });
  });

  it("flags only a 0.x done block whose 2.0 slice file is open", async () => {
    const dir = await board("rerun", {
      done: ["## [d-1] -- Done in 0.x, open in 2.0", "", "## [d-2] -- Done in both", ""],
      todo: ["## [t-1] -- Todo in 0.x, testing in 2.0", ""],
    });
    await mkdir(join(dir, "ai/slices/done"), { recursive: true });
    await writeFile(join(dir, "ai/slices/d-1.md"), "# d-1 — Open\n**Status:** todo\n");
    await writeFile(join(dir, "ai/slices/done/d-2.md"), "# d-2 — Done\n");
    await writeFile(join(dir, "ai/slices/t-1.md"), "# t-1 — Ahead\n**Status:** testing\n");
    const plan = await planMigration(dir);
    expect(plan.writes).toEqual([]);
    expect(plan.problems).toEqual([
      `d-1: 0.x says done but ai/slices/d-1.md says todo; compare with ${A}ai/tasks/tasks-done.md and update the slice file`,
    ]);
    expect(plan.notes.filter((n) => /kept|^(d-[12]|t-1):/.test(n))).toEqual([]);
  });

  it("gives a done slice no epic, model or dependency notes", async () => {
    const dir = await board("done-notes", {
      done: ["## [d-1] -- Finished", "**Epic:** Accounts | **Model:** gpt-4 | **Depends on:** the old API", "", "Done."],
    });
    const plan = await planMigration(dir);
    expect(plan.writes.map((w) => w.path)).toEqual(["ai/slices/done/d-1.md"]);
    expect(plan.notes.filter((n) => n.startsWith("d-1:"))).toEqual([]);
  });

  it("has nothing to do once the plan is applied", async () => {
    await apply(root, await planMigration(root));
    expect((await planMigration(root)).nothingToDo).toBe(true);
  });
});

describe("planMigration never drops a 0.x link silently", () => {
  const blocker = ["## [n-1] -- Blocker", "**Blocks:** t-1, z-9", "**Model:** gpt-4", "", "Build the API."];

  it("inverts Blocks into a todo slice, which status then does not list as ready", async () => {
    const dir = await board("invert", {
      todo: ["## [t-1] -- Target", "**Depends on:** none", "", "## [u-1] -- Free", ""],
      "in-progress": blocker,
    });
    const plan = await planMigration(dir);
    await apply(dir, plan);
    const set = await readSlices(dir);
    expect(set.problems).toEqual([]);
    expect(set.open.find((s) => s.id === "t-1")?.blockedBy).toEqual(["n-1"]);
    expect(set.open.find((s) => s.id === "n-1")?.status).toBe("in-progress");
    expect(buildStatus(set, []).ready).toEqual(["u-1"]);
    expect(plan.notes).toContain('n-1: model "gpt-4" not understood, left out (kept in the 0.x text)');
    expect(write(plan, "ai/slices/n-1.md")!.split("## From 0.x")[0]).not.toContain("**Model:**");
  });

  it("notes a Blocks target whose slice file already exists, or that is not on the board", async () => {
    const dir = await board("kept-target", { todo: ["## [t-1] -- Target", ""], "in-progress": blocker });
    await mkdir(join(dir, "ai/slices"), { recursive: true });
    await writeFile(join(dir, "ai/slices/t-1.md"), "# t-1 — Target\n**Status:** todo\n**Blocked by:** None\n");
    const plan = await planMigration(dir);
    expect(plan.writes.map((w) => w.path)).toEqual(["ai/slices/n-1.md"]);
    expect(plan.notes).toContain("t-1: 0.x says n-1 blocks it; t-1.md already exists, add n-1 to its Blocked by");
    expect(plan.notes).toContain("z-9: 0.x says n-1 blocks it; z-9 is not on the 0.x board, check it");
  });

  it("notes a 2.0-only target that lacks the blocker, and stays quiet once it is listed", async () => {
    const dir = await board("listed", { "in-progress": blocker });
    await mkdir(join(dir, "ai/slices"), { recursive: true });
    await writeFile(join(dir, "ai/slices/z-9.md"), "# z-9 — Only in 2.0\n**Status:** todo\n**Blocked by:** None\n");
    expect((await planMigration(dir)).notes).toContain(
      "z-9: 0.x says n-1 blocks it; z-9.md already exists, add n-1 to its Blocked by",
    );
    await writeFile(join(dir, "ai/slices/z-9.md"), "# z-9 — Only in 2.0\n**Status:** todo\n**Blocked by:** n-1\n");
    expect((await planMigration(dir)).notes.filter((n) => n.startsWith("z-9:"))).toEqual([]);
  });
});

describe("planMigration notes user rule files it leaves alone", () => {
  it("notes 0.x mentions in rule files and code-guidelines.md mentions, and changes nothing", async () => {
    const dir = join(base, "rules");
    await mkdir(join(dir, ".claude/rules"), { recursive: true });
    const rules: Record<string, string> = {
      "board.md": "Move the block from tasks-todo.md to tasks-in-progress.md.\n",
      "pm.md": "Ask @meto-pm for a new slice.\n",
      "style.md": "Follow ai/workflows/code-guidelines.md.\n",
      "own.md": "Use tabs.\n",
      "notes.txt": "tasks-done.md\n",
    };
    for (const [name, text] of Object.entries(rules)) await writeFile(join(dir, ".claude/rules", name), text);
    await writeFile(join(dir, "CLAUDE.md"), "# Project\n\nSee ai/workflows/code-guidelines.md.\n");
    const before = await listFiles(dir);
    const plan = await planMigration(dir);
    const old = (f: string) =>
      `.claude/rules/${f}: written for meto 0.x (column files / 0.x agents); 2.0 agents will read it too. Archive it to ai/archive/meto-0.x/.claude/rules/ or update it.`;
    const guide = (f: string) =>
      `${f}: mentions code-guidelines.md, which migrate renames to ai/workflows/code-standards.md; update the reference.`;
    expect(plan.notes).toEqual([guide("CLAUDE.md"), old("board.md"), old("pm.md"), guide(".claude/rules/style.md")]);
    expect(plan.problems).toEqual([]);
    expect(plan.moves).toEqual([]);
    expect(await listFiles(dir)).toEqual(before);
  });

  it("archives .claude/rules files that carry the 0.x agent marker", async () => {
    const dir = join(base, "rules-marker");
    await mkdir(join(dir, ".claude/rules"), { recursive: true });
    await writeFile(join(dir, ".claude/rules/agent-developer.md"), "<!-- agent: meto-developer -->\nBuild slices. See code-guidelines.md.\n");
    const plan = await planMigration(dir);
    expect(plan.moves).toEqual([
      { from: ".claude/rules/agent-developer.md", to: `${A}.claude/rules/agent-developer.md` },
    ]);
    expect(plan.notes.join("\n")).not.toContain("written for meto 0.x");
    expect(plan.notes.join("\n")).not.toContain("code-guidelines.md");
    expect(plan.notes.filter((n) => n === ARCHIVED_RULES_NOTE)).toHaveLength(1);
  });

  it("keeps a rule file without the marker and notes its 0.x mentions", async () => {
    const dir = join(base, "rules-keep");
    await mkdir(join(dir, ".claude/rules"), { recursive: true });
    await writeFile(join(dir, ".claude/rules/team.md"), "Update tasks-todo.md when you start.\n");
    const plan = await planMigration(dir);
    expect(plan.moves).toEqual([]);
    expect(plan.notes).toEqual([
      ".claude/rules/team.md: written for meto 0.x (column files / 0.x agents); 2.0 agents will read it too. Archive it to ai/archive/meto-0.x/.claude/rules/ or update it.",
    ]);
  });

  it("keeps the community agent and notes its 0.x references", async () => {
    const dir = join(base, "community");
    await mkdir(join(dir, ".claude/agents"), { recursive: true });
    await writeFile(join(dir, ".claude/agents/community-manager-agent.md"), "Read ai/tasks/ and ask @meto-pm.\n");
    const plan = await planMigration(dir);
    expect(plan.moves).toEqual([]);
    expect(plan.notes).toEqual([
      ".claude/agents/community-manager-agent.md: kept (meto 2.0 has no community agent). It still mentions meto 0.x files or agents (ai/tasks/, @meto-pm): update them.",
    ]);
  });

  it("does not note a community agent with no 0.x references", async () => {
    const dir = join(base, "community-clean");
    await mkdir(join(dir, ".claude/agents"), { recursive: true });
    await writeFile(join(dir, ".claude/agents/community-manager-agent.md"), "Draft posts.\n");
    expect((await planMigration(dir)).notes).toEqual([]);
  });

  it("says archived agent and rule files may hold project rules, once", async () => {
    const plan = await planMigration(root);
    expect(plan.notes.filter((n) => n === ARCHIVED_RULES_NOTE)).toHaveLength(1);
    const dir = await board("no-agents", { todo: ["## n-1 — N"] });
    expect((await planMigration(dir)).notes).not.toContain(ARCHIVED_RULES_NOTE);
  });

  it("asks to read CLAUDE.md sections before removing them", async () => {
    const n = (await planMigration(root)).notes;
    const i = n.indexOf(CLAUDE_MD_NOTE);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(n[i + 1]).toMatch(/^ {2}##/);
  });

  it("warns when a gitleaks ignore file names ai/tasks/ files", async () => {
    const dir = await board("gitleaks", { done: ["## n-1 — N"] });
    await mkdir(join(dir, ".github"), { recursive: true });
    await writeFile(join(dir, ".github/gitleaksignore"), "abc:ai/tasks/tasks-done.md:generic-api-key:46\n");
    await writeFile(join(dir, ".gitleaksignore"), "abc:src/a.ts:generic-api-key:1\n");
    const notes = (await planMigration(dir)).notes;
    expect(notes).toContain(
      ".github/gitleaksignore: names files under ai/tasks/, which migrate moves. gitleaks fingerprints include the path, so findings ignored there will be reported again from their new paths (ai/slices/ and ai/archive/meto-0.x/). Run gitleaks after migrating and add the new fingerprints.",
    );
    expect(notes.filter((x) => x.includes("gitleaks fingerprints"))).toHaveLength(1);
  });

  it("does not warn about gitleaks when nothing moves from ai/tasks/", async () => {
    const dir = join(base, "gitleaks-quiet");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, ".gitleaksignore"), "abc:ai/tasks/tasks-done.md:generic-api-key:46\n");
    expect((await planMigration(dir)).notes).toEqual([]);
  });
  it("reports a rule file it cannot read", async () => {
    const dir = join(base, "rules-unreadable");
    await mkdir(join(dir, ".claude/rules/folder.md"), { recursive: true });
    const plan = await planMigration(dir);
    expect(plan.problems).toEqual([expect.stringMatching(/^\.claude\/rules\/folder\.md: cannot read file \(E[A-Z]+\)$/)]);
  });
});

describe("isArchivedCode", () => {
  it.each(["a.ts", "a.d.ts", "a.tsx", "a.mjs", "a.sh", "a.py", "package.json", "tsconfig.base.json", "x/y/meto.ts"])("%s is code", (p) => {
    expect(isArchivedCode(p)).toBe(true);
  });
  it.each(["a.md", "hooks.json", "a.ts.txt", "README"])("%s is not code", (p) => {
    expect(isArchivedCode(p)).toBe(false);
  });
});
