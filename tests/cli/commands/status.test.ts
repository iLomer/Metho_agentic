import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatStatus, readStatus, runStatus } from "../../../src/cli/commands/status.js";

const slice = (id: string, status: string, extra = "") => `# ${id} — Title of ${id}\n**Status:** ${status}\n${extra}`;

let root: string;
let out: string[];
let err: string[];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "meto-status-"));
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
  await rm(root, { recursive: true, force: true });
});

async function project(): Promise<void> {
  await mkdir(join(root, "ai/slices/done"), { recursive: true });
  await mkdir(join(root, "ai/swarm"), { recursive: true });
  await writeFile(join(root, "ai/slices/slice-001.md"), slice("slice-001", "backlog"));
  await writeFile(join(root, "ai/slices/slice-002.md"), slice("slice-002", "todo"));
  await writeFile(join(root, "ai/slices/slice-005.md"), slice("slice-005", "todo"));
  await writeFile(
    join(root, "ai/slices/slice-003.md"),
    slice("slice-003", "in-progress", "**Agent:** meto:epic (E5) · started 2026-12-09T14:02\n"),
  );
  await writeFile(
    join(root, "ai/slices/slice-004.md"),
    slice("slice-004", "blocked", "**Blocker:** needs src/x.ts (E2)\n"),
  );
  for (let i = 10; i < 15; i++) await writeFile(join(root, `ai/slices/done/slice-0${i}.md`), slice(`slice-0${i}`, "done"));
}

describe("status command", () => {
  it("--json prints only the JSON and returns 0", async () => {
    await project();
    const code = await runStatus(["--json"], root);
    expect(code).toBe(0);
    expect(out.join("")).toBe(JSON.stringify(await readStatus(root), null, 2) + "\n");
    expect(err).toEqual([]);
  });

  it("lists a 0.x column file that came back with a merge under Problems", async () => {
    await project();
    await mkdir(join(root, "ai/tasks"), { recursive: true });
    await writeFile(join(root, "ai/tasks/tasks-todo.md"), "## [slice-020] -- From an old branch\n");
    expect(await runStatus([], root)).toBe(0);
    expect(out.join("")).toContain(
      "Problems:\n  ai/tasks/tasks-todo.md: 0.x column file next to ai/slices/; run meto-cli migrate to convert new blocks",
    );
  });

  it("--json prints JSON even with no slices", async () => {
    expect(await runStatus(["--json"], root)).toBe(0);
    expect(JSON.parse(out.join("")).version).toBe(2);
  });

  it("formats in-progress, blocked, counts, ready and epics", async () => {
    await project();
    await writeFile(
      join(root, "ai/swarm/domain-map.md"),
      "## Epic Domains\n\n| ID | Name | Owns | Shared |\n|---|---|---|---|\n| E5 | Epic five | `src/e5/` | - |\n",
    );
    const text = formatStatus(await readStatus(root));
    expect(text).toContain("in progress  slice-003  meto:epic (E5) · started 2026-12-09T14:02");
    expect(text).toContain("blocked      slice-004  needs src/x.ts (E2)");
    expect(text).toContain("backlog 1 · todo 2 · in progress 1 · testing 0 · blocked 1 · done 5");
    expect(text).toContain("ready        slice-002, slice-005");
    expect(text).toMatch(/E5 .*Epic five.*complete/);
    expect(text).not.toContain("Problems:");
  });

  it("shows - for an in-progress slice without an agent", () => {
    const status = {
      version: 2,
      counts: { backlog: 0, todo: 0, "in-progress": 1, testing: 0, blocked: 0, done: 0 },
      ready: [],
      inProgress: [{ id: "slice-009", agent: null }],
      blocked: [],
      epics: [],
      unowned: { ready: [], testing: [] },
      runTogether: [],
      models: {},
      problems: ["something is off"],
    } as const;
    const text = formatStatus(status as never);
    expect(text).toContain("in progress  slice-009  -");
    expect(text).toContain("Problems:");
    expect(text).toContain("something is off");
  });

  it("shows testing slices and the run together set", async () => {
    await project();
    await writeFile(join(root, "ai/slices/slice-007.md"), slice("slice-007", "testing", "**Epic:** E3\n"));
    await writeFile(join(root, "ai/slices/slice-006.md"), slice("slice-006", "testing"));
    await writeFile(join(root, "ai/slices/slice-008.md"), slice("slice-008", "todo", "**Epic:** E5\n"));
    await writeFile(join(root, "ai/slices/slice-009.md"), slice("slice-009", "todo", "**Epic:** E3\n"));
    await writeFile(
      join(root, "ai/swarm/domain-map.md"),
      "## Epic Domains\n\n| ID | Name | Owns | Shared |\n|---|---|---|---|\n| E3 | Three | `src/e3/` | - |\n| E5 | Five | `src/e5/` | - |\n",
    );
    const text = formatStatus(await readStatus(root));
    expect(text).toContain("testing      slice-006, slice-007");
    expect(text).toContain("run together  E3, E5");
  });

  it("prints the empty message when there are no slices", async () => {
    expect(await runStatus([], root)).toBe(0);
    expect(out.join("")).toBe(
      "No slices yet. Open Claude Code and describe the work you want done.\n",
    );
  });

  describe("from a subfolder", () => {
    const git = (cwd: string) => execFileSync("git", ["init", "-q"], { cwd });

    it("reports the slices of the project above the current folder", async () => {
      git(root);
      await project();
      await mkdir(join(root, "src/deep"), { recursive: true });
      expect(await runStatus(["--json"], join(root, "src/deep"))).toBe(0);
      expect(JSON.parse(out.join("")).counts.todo).toBe(2);
    });

    it("finds a project that lives in a subfolder of the repo, but not from a sibling", async () => {
      git(root);
      const app = join(root, "packages/app");
      await mkdir(join(app, "ai/slices"), { recursive: true });
      await mkdir(join(app, "src"), { recursive: true });
      await mkdir(join(root, "packages/other"), { recursive: true });
      await writeFile(join(app, "ai/slices/slice-001.md"), slice("slice-001", "todo"));
      expect(await runStatus(["--json"], join(app, "src"))).toBe(0);
      expect(JSON.parse(out.join("")).counts.todo).toBe(1);
      out.length = 0;
      expect(await runStatus(["--json"], join(root, "packages/other"))).toBe(0);
      expect(JSON.parse(out.join("")).counts.todo).toBe(0);
    });

    it("does not search upward without git", async () => {
      await project();
      await mkdir(join(root, "src"), { recursive: true });
      expect(await runStatus(["--json"], join(root, "src"))).toBe(0);
      expect(JSON.parse(out.join("")).counts.todo).toBe(0);
    });
  });

  it("returns 0 with problems and rejects unknown flags", async () => {
    await mkdir(join(root, "ai/slices"), { recursive: true });
    await writeFile(join(root, "ai/slices/slice-001.md"), slice("slice-001", "todo", "**Blocked by:** slice-099\n"));
    expect(await runStatus([], root)).toBe(0);
    expect(out.join("")).toContain("Problems:");
    out.length = 0;
    expect(await runStatus(["--bogus"], root)).toBe(1);
    expect(err.join("")).toBe("unknown option: --bogus\n");
    expect(out).toEqual([]);
  });
  describe("hand edits", () => {
    const history = "\nCommits: abc1234\n\n## History\n- Round 1: gate PASS; score PASS\n";

    it("flags a slice in testing with no commits, in text and --json", async () => {
      await mkdir(join(root, "ai/slices"), { recursive: true });
      await writeFile(join(root, "ai/slices/slice-001.md"), slice("slice-001", "testing"));
      const status = await readStatus(root);
      expect(status.problems).toEqual(["slice-001 is in testing but has no Commits line"]);
      expect(formatStatus(status)).toContain("Problems:\n  slice-001 is in testing");
      expect(await runStatus(["--json"], root)).toBe(0);
      expect(JSON.parse(out.join("")).problems).toHaveLength(1);
    });

    it("flags a done slice with History but no passing gate or score", async () => {
      await mkdir(join(root, "ai/slices/done"), { recursive: true });
      await writeFile(join(root, "ai/slices/done/slice-001.md"), slice("slice-001", "done", history));
      expect((await readStatus(root)).problems).toEqual([
        "slice-001 is done but has no gate PASS for its last commit and a passing score in round 1",
      ]);
    });

    it("accepts a done slice whose last round has a gate for its last commit and a passing score", async () => {
      await mkdir(join(root, "ai/slices/done"), { recursive: true });
      await mkdir(join(root, "ai/rubric"), { recursive: true });
      await writeFile(join(root, "ai/slices/done/slice-001.md"), slice("slice-001", "done", history));
      await writeFile(join(root, "ai/rubric/slice-001-gate-1.md"), "GATE: PASS\nCOMMIT: abc1234def\n");
      await writeFile(join(root, "ai/rubric/slice-001-score-1.md"), "Result: CONDITIONAL PASS\n");
      expect((await readStatus(root)).problems).toEqual([]);
    });

    it("flags a gate that passed a different commit", async () => {
      await mkdir(join(root, "ai/slices/done"), { recursive: true });
      await mkdir(join(root, "ai/rubric"), { recursive: true });
      await writeFile(join(root, "ai/slices/done/slice-001.md"), slice("slice-001", "done", history));
      await writeFile(join(root, "ai/rubric/slice-001-gate-1.md"), "GATE: PASS\nCOMMIT: ffff999\n");
      await writeFile(join(root, "ai/rubric/slice-001-score-1.md"), "Result: PASS\n");
      expect((await readStatus(root)).problems).toHaveLength(1);
    });

    it("does not flag a done slice from before the change (Validated line, no History)", async () => {
      await mkdir(join(root, "ai/slices/done"), { recursive: true });
      const old = "Validated: 2026-12-01 | Result: PASS\n";
      await writeFile(join(root, "ai/slices/done/slice-001.md"), slice("slice-001", "done", old));
      expect((await readStatus(root)).problems).toEqual([]);
    });
  });
});
