import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { runMigrate } from "../../../src/cli/commands/migrate.js";
import { readStatus } from "../../../src/cli/commands/status.js";
import { readSlices } from "../../../src/cli/slices/read.js";
import { planMigration } from "../../../src/cli/migrate/plan.js";
import { commitAll, copyFixture, FIXTURE, treeHash } from "../../helpers/fixture-project.js";

let root: string;
let base: string;
let cleanup: () => Promise<void>;
let out: string[];
let err: string[];

const A = "ai/archive/meto-0.x/";
const text = () => out.join("");
const piped = () => false;

beforeEach(async () => {
  ({ base, root, cleanup } = await copyFixture("meto-migrate-"));
  commitAll(root);
  out = [];
  err = [];
  vi.spyOn(process.stdout, "write").mockImplementation((s: string | Uint8Array) => {
    out.push(String(s));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((s: string | Uint8Array) => {
    err.push(String(s));
    return true;
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
});

const same = async (rel: string) => expect(await readFile(join(root, rel))).toEqual(await readFile(join(FIXTURE, rel)));

describe("runMigrate", () => {
  it("-y applies like --yes", async () => {
    expect(await runMigrate(["-y"], root, piped)).toBe(0);
    expect(text()).toContain("Migrated.");
  });

  it("says to restart Claude Code after the plugin install", async () => {
    await runMigrate(["--yes"], root, piped);
    expect(text()).toContain("Restart Claude Code now");
  });

  it("--check prints the change list and writes nothing", async () => {
    const before = await treeHash(root);
    expect(await runMigrate(["--check"], root, piped)).toBe(0);
    expect(await treeHash(root)).toBe(before);
    expect(text()).toContain("Slices");
    expect(text()).toContain(`Moved to ${A}`);
    expect(text()).toContain("Renamed");
    expect(text()).toContain("ai/slices/slice-001.md");
  });

  it("prints the sections in order: Slices, Moved, Renamed, settings.json, Problems, notes", async () => {
    await runMigrate(["--check"], root, piped);
    const t = text();
    const at = ["Slices\n", `Moved to ${A}\n`, "Renamed\n", "settings.json\n", "Problems\n", "Notes\n"].map((h) => t.indexOf(h));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("--yes migrates and leaves the user's own files alone", async () => {
    const plan = await planMigration(root);
    expect(await runMigrate(["--yes"], root, piped)).toBe(0);

    const set = await readSlices(root);
    expect(set.open.map((s) => s.id.replace(/ /g, "-")).sort()).toEqual([
      "Lom_Slice-0301b",
      "slice-001",
      "slice-002",
      "slice-004",
      "slice-005",
      "slice-006",
      "slice-017-follow-up-2",
    ]);
    expect((await readStatus(root)).counts.done).toBe(2);

    for (const rel of ["ai/context/decisions.md", "ai/handoff/current.md", "ai/rubric/slice-001-score.md", "ai/swarm/domain-map.md", "CLAUDE.md", ".claude/agent-memory/meto-developer/MEMORY.md", ".claude/agent-memory/meto-epic-E1/MEMORY.md"]) {
      await same(rel);
    }
    const status = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" });
    expect(status).toMatch(/R {2}ai\/workflows\/code-guidelines\.md -> ai\/workflows\/code-standards\.md/);
    const renamedLater = new Set(plan.moves.map((x) => x.from));
    for (const m of plan.moves.filter((x) => x.to.startsWith(A))) {
      expect(existsSync(join(root, m.from))).toBe(false);
      expect(existsSync(join(root, m.to))).toBe(!renamedLater.has(m.to));
    }
    expect(existsSync(join(root, `${A}.claude/workflows/meto-swarm.js.txt`))).toBe(true);
    await expect(readFile(join(root, `${A}ai/backlog/epics.md`))).resolves.toEqual(await readFile(join(FIXTURE, "ai/backlog/epics.md")));
    for (const col of ["backlog", "todo", "in-progress", "in-testing", "done"]) {
      expect(existsSync(join(root, `${A}ai/tasks/tasks-${col}.md`))).toBe(true);
      expect(existsSync(join(root, `ai/tasks/tasks-${col}.md`))).toBe(false);
    }
  });

  it("a second run is a no-op", async () => {
    await runMigrate(["--yes"], root, piped);
    const before = await treeHash(root);
    out = [];
    expect(await runMigrate(["--yes"], root, piped)).toBe(0);
    expect(text()).toContain("Nothing to migrate.");
    expect(await treeHash(root)).toBe(before);
  });

  it("an old 0.x branch merged after migration converts only the new blocks", async () => {
    await runMigrate(["--yes"], root, piped);
    const existingId = "slice-001";
    const existing = await readFile(join(root, `ai/slices/${existingId}.md`), "utf8");
    const firstArchive = await readFile(join(root, `${A}ai/tasks/tasks-todo.md`), "utf8");
    await mkdir(join(root, "ai/tasks"), { recursive: true });
    await writeFile(
      join(root, "ai/tasks/tasks-todo.md"),
      `# Tasks Todo\n\n---\n\n## [${existingId}] -- Changed text\n**Epic:** E1 | **Size:** S\n\nDifferent body.\n\n---\n\n## [slice-050] -- New one\n**Epic:** E1 | **Size:** S\n\nBody 50.\n`,
    );
    out = [];
    expect(await runMigrate(["--yes"], root, piped)).toBe(0);
    expect(await readFile(join(root, `ai/slices/${existingId}.md`), "utf8")).toBe(existing);
    expect(existsSync(join(root, "ai/slices/slice-050.md"))).toBe(true);
    expect(text()).not.toContain(`${existingId}: 0.x says`);
    expect(text()).not.toContain("kept (already there)");
    expect(existsSync(join(root, `${A}ai/tasks/tasks-todo-2.md`))).toBe(true);
    expect(await readFile(join(root, `${A}ai/tasks/tasks-todo.md`), "utf8")).toBe(firstArchive);
  });

  it("a re-run after a merge reports a block that moved to done in 0.x while its slice file says todo", async () => {
    await runMigrate(["--yes"], root, piped);
    const before = await readFile(join(root, "ai/slices/slice-004.md"), "utf8");
    await mkdir(join(root, "ai/tasks"), { recursive: true });
    await writeFile(
      join(root, "ai/tasks/tasks-done.md"),
      "# Tasks Done\n\n---\n\n## [slice-004] — Show the password rules\n**Epic:** E2 | **Size:** S\n\nDone on the old branch.\n",
    );
    out = [];
    expect(await runMigrate(["--yes"], root, piped)).toBe(0);
    expect(text()).toContain(
      `slice-004: 0.x says done but ai/slices/slice-004.md says todo; compare with ${A}ai/tasks/tasks-done-2.md and update the slice file`,
    );
    expect(await readFile(join(root, "ai/slices/slice-004.md"), "utf8")).toBe(before);
  });

  it("a re-run after a merge says nothing about a block whose status matches its slice file", async () => {
    await runMigrate(["--yes"], root, piped);
    await mkdir(join(root, "ai/tasks"), { recursive: true });
    await writeFile(
      join(root, "ai/tasks/tasks-todo.md"),
      "# Tasks Todo\n\n---\n\n## [slice-004] — Show the password rules\n**Epic:** E2 | **Size:** S\n\nStill todo.\n",
    );
    out = [];
    expect(await runMigrate(["--yes"], root, piped)).toBe(0);
    expect(text()).not.toContain("slice-004:");
    expect(text()).not.toContain("kept (already there)");
  });

  it("without a terminal and without --yes or --check it refuses", async () => {
    const before = await treeHash(root);
    expect(await runMigrate([], root, piped)).toBe(1);
    expect(err.join("")).toContain("migrate needs a terminal to confirm; run with --yes to apply or --check to preview");
    expect(await treeHash(root)).toBe(before);
  });

  it("keeps an existing slice file", async () => {
    await mkdir(join(root, "ai/slices"), { recursive: true });
    await writeFile(join(root, "ai/slices/slice-001.md"), "x");
    expect(await runMigrate(["--yes"], root, piped)).toBe(0);
    expect(await readFile(join(root, "ai/slices/slice-001.md"), "utf8")).toBe("x");
    expect(text()).not.toContain("kept (already there)");
    expect(text()).not.toContain("slice-001: 0.x says");
  });

  it("a declined confirmation changes nothing", async () => {
    const before = await treeHash(root);
    expect(await runMigrate([], root, () => true, async () => false)).toBe(1);
    expect(err.join("")).toContain("Cancelled");
    expect(await treeHash(root)).toBe(before);
  });

  it("does not write settings.json when it changed since the plan", async () => {
    const plan = await planMigration(root);
    await writeFile(join(root, ".claude/settings.json"), "{}\n");
    const { applyMigration } = await import("../../../src/cli/migrate/apply.js");
    await expect(applyMigration(root, plan)).rejects.toThrow(/settings.json changed since the plan; run meto-cli migrate again/);
    expect(await readFile(join(root, ".claude/settings.json"), "utf8")).toBe("{}\n");
  });

  it("rejects an unknown flag", async () => {
    expect(await runMigrate(["--force"], root, piped)).toBe(1);
    expect(err.join("")).toContain("unknown option: --force");
  });

  it("a folder that is not a 0.x project says there is nothing to migrate", async () => {
    const empty = join(base, "empty");
    await mkdir(empty);
    expect(await runMigrate(["--yes"], empty, piped)).toBe(0);
    expect(text()).toContain("Nothing to migrate.");
  });
});
