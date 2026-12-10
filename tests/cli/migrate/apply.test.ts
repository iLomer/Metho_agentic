import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { applyMigration, MigrationApplyError } from "../../../src/cli/migrate/apply.js";
import { isArchivedCode, planMigration } from "../../../src/cli/migrate/plan.js";
import { isLegacyProject } from "../../../src/cli/legacy.js";
import { commitAll, copyFixture, treeHash } from "../../helpers/fixture-project.js";

let root: string;
let cleanup: () => Promise<void>;

beforeEach(async () => {
  ({ root, cleanup } = await copyFixture("meto-apply-"));
  commitAll(root);
});
afterEach(async () => {
  await cleanup();
});

const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });

describe("applyMigration", () => {
  it("writes slices, archives the column files and renames the guidelines with git mv", async () => {
    expect(await isLegacyProject(root)).toBe(true);
    const plan = await planMigration(root);
    await applyMigration(root, plan);
    expect(await isLegacyProject(root)).toBe(false);
    for (const w of plan.writes) expect(await readFile(join(root, w.path), "utf8")).toBe(w.content);
    // A code file is moved into the archive and then renamed to .txt: its archive path is a later move's source.
    const renamedLater = new Set(plan.moves.map((m) => m.from));
    for (const m of plan.moves) {
      expect(existsSync(join(root, m.from))).toBe(false);
      expect(existsSync(join(root, m.to))).toBe(!renamedLater.has(m.to));
    }
    expect(git("status", "--porcelain")).toMatch(/R {2}ai\/workflows\/code-guidelines\.md -> ai\/workflows\/code-standards\.md/);
  });

  it("leaves no code file in the archive, with git mv and a rename", async () => {
    const hooks = join(root, ".claude/skills/meto/hooks");
    await mkdir(join(root, ".claude/skills/meto/types"), { recursive: true });
    await mkdir(hooks, { recursive: true });
    await writeFile(join(hooks, "meto.ts"), "code");
    await writeFile(join(hooks, "board.test.ts"), "test");
    await writeFile(join(hooks, "hooks.json"), "{}");
    await writeFile(join(root, ".claude/skills/meto/types/index.d.ts"), "types");
    commitAll(root);
    await applyMigration(root, await planMigration(root));
    const a = join(root, "ai/archive/meto-0.x");
    const skill = join(a, ".claude/skills/meto");
    expect(await readFile(join(skill, "hooks/meto.ts.txt"), "utf8")).toBe("code");
    expect(existsSync(join(skill, "hooks/board.test.ts.txt"))).toBe(true);
    expect(existsSync(join(skill, "types/index.d.ts.txt"))).toBe(true);
    expect(await readFile(join(skill, "hooks/hooks.json"), "utf8")).toBe("{}");
    expect(existsSync(join(a, ".claude/workflows/meto-swarm.js.txt"))).toBe(true);
    expect(existsSync(join(a, ".claude/workflows/meto-swarm.js"))).toBe(false);
    expect(existsSync(join(skill, "hooks/meto.ts"))).toBe(false);
    expect((await planMigration(root)).nothingToDo).toBe(true);
    expect(git("status", "--porcelain")).toMatch(/hooks\/meto\.ts\.txt/);
    const walk = async (rel: string): Promise<string[]> => {
      const out: string[] = [];
      for (const e of await readdir(join(root, rel), { withFileTypes: true })) {
        const p = `${rel}/${e.name}`;
        if (e.isDirectory()) out.push(...(await walk(p)));
        else out.push(p);
      }
      return out;
    };
    expect((await walk("ai/archive/meto-0.x")).filter(isArchivedCode)).toEqual([]);
  });

  it("renames an untracked code file inside a folder moved with git mv", async () => {
    await writeFile(join(root, ".claude/skills/meto/extra.ts"), "new");
    await applyMigration(root, await planMigration(root));
    expect(await readFile(join(root, "ai/archive/meto-0.x/.claude/skills/meto/extra.ts.txt"), "utf8")).toBe("new");
    expect(existsSync(join(root, "ai/archive/meto-0.x/.claude/skills/meto/extra.ts"))).toBe(false);
  });

  it("renames an untracked code file too", async () => {
    await mkdir(join(root, "ai/archive/meto-0.x/x"), { recursive: true });
    await writeFile(join(root, "ai/archive/meto-0.x/x/meto.ts"), "code");
    await applyMigration(root, await planMigration(root));
    expect(await readFile(join(root, "ai/archive/meto-0.x/x/meto.ts.txt"), "utf8")).toBe("code");
  });

  it("never overwrites a slice file that appears after planning", async () => {
    const plan = await planMigration(root);
    const target = plan.writes[0].path;
    await mkdir(dirname(join(root, target)), { recursive: true });
    await writeFile(join(root, target), "x");
    const lines: string[] = [];
    await applyMigration(root, plan, (l) => lines.push(l));
    expect(await readFile(join(root, target), "utf8")).toBe("x");
    expect(lines.join("\n")).toContain("kept (already there)");
  });

  it("stops at the first failure, undoes nothing and says what was not done", async () => {
    const plan = await planMigration(root);
    const blocked = plan.moves[1];
    await mkdir(dirname(join(root, blocked.to)), { recursive: true });
    await writeFile(join(root, blocked.to), "mine");
    const before = await treeHash(root);
    const error = await applyMigration(root, plan).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MigrationApplyError);
    const failure = error as MigrationApplyError;
    expect(failure.done.length).toBe(plan.writes.length + 1);
    expect(failure.notDone.length).toBeGreaterThan(0);
    expect(await readFile(join(root, blocked.to), "utf8")).toBe("mine");
    expect(existsSync(join(root, blocked.from))).toBe(true);
    expect(await treeHash(root)).not.toBe(before);
    expect(existsSync(join(root, plan.writes[0].path))).toBe(true);
  });
});
