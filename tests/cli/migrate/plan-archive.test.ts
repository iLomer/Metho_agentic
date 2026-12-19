import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { planMigration } from "../../../src/cli/migrate/plan.js";
import type { MigrationPlan } from "../../../src/cli/migrate/plan.js";
import { copyFixture } from "../../helpers/fixture-project.js";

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

describe("planMigration archives code on the 0.x fixture", () => {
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

  it("does not follow a linked folder when renaming code", async ({ skip }) => {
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
    // Windows can refuse to follow a junction a restricted account made; the plan then says "cannot check".
    const followed = await stat(join(root, ".claude/skills/meto")).then(() => true, () => false);
    skip(!followed, "this account cannot follow folder links");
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
});
