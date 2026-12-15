import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isArchivedCode, planMigration } from "../../../src/cli/migrate/plan.js";
import type { MigrationPlan } from "../../../src/cli/migrate/plan.js";
import { migrateSettings } from "../../../src/cli/migrate/settings.js";
import { readSlices } from "../../../src/cli/slices/read.js";
import { buildStatus } from "../../../src/cli/slices/state.js";
import { copyFixture, FIXTURE } from "../../helpers/fixture-project.js";

const A = "ai/archive/meto-0.x/";

let base: string;

let root: string;

let cleanup: () => Promise<void>;

beforeEach(async () => {
  ({ base, root, cleanup } = await copyFixture("meto-plan-"));
});

afterEach(async () => {
  await cleanup();
});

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


describe("isArchivedCode", () => {
  it.each(["a.ts", "a.d.ts", "a.tsx", "a.mjs", "a.sh", "a.py", "package.json", "tsconfig.base.json", "x/y/meto.ts"])("%s is code", (p) => {
    expect(isArchivedCode(p)).toBe(true);
  });
  it.each(["a.md", "hooks.json", "a.ts.txt", "README"])("%s is not code", (p) => {
    expect(isArchivedCode(p)).toBe(false);
  });
});
