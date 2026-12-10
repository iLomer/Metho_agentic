import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fsp from "node:fs/promises";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSlices } from "../../../src/cli/slices/read.js";
import { buildStatus } from "../../../src/cli/slices/state.js";

const slice = (id: string, status = "todo") => `# ${id} — Title of ${id}\n**Status:** ${status}\n`;

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "meto-read-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("readSlices", () => {
  it("reads open and done slices sorted by id, ignoring non-.md files", async () => {
    await mkdir(join(root, "ai/slices/done"), { recursive: true });
    await writeFile(join(root, "ai/slices/slice-002.md"), slice("slice-002"));
    await writeFile(join(root, "ai/slices/slice-001.md"), slice("slice-001"));
    await writeFile(join(root, "ai/slices/.gitkeep"), "");
    await writeFile(join(root, "ai/slices/notes.txt"), "x");
    await writeFile(join(root, "ai/slices/done/slice-000.md"), slice("slice-000", "done"));
    await writeFile(join(root, "ai/slices/done/.gitkeep"), "");
    const set = await readSlices(root);
    expect(set.open.map((s) => s.id)).toEqual(["slice-001", "slice-002"]);
    expect(set.done.map((s) => s.id)).toEqual(["slice-000"]);
    expect(set.done[0].status).toBe("done");
    expect(set.problems).toEqual([]);
  });

  it("an unreadable slice file becomes a problem", async () => {
    await mkdir(join(root, "ai/slices"), { recursive: true });
    await writeFile(join(root, "ai/slices/slice-001.md"), slice("slice-001"));
    await writeFile(join(root, "ai/slices/slice-002.md"), slice("slice-002"));
    const real = (await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises")).readFile;
    vi.mocked(fsp.readFile).mockImplementation(((path: unknown, ...rest: unknown[]) => {
      if (String(path).replace(/\\/g, "/").endsWith("slice-002.md")) return Promise.reject(Object.assign(new Error("denied"), { code: "EACCES" }));
      return (real as (...a: unknown[]) => unknown)(path, ...rest);
    }) as never);
    try {
      const set = await readSlices(root);
      expect(set.open.map((s) => s.id)).toEqual(["slice-001"]);
      expect(set.problems).toEqual(["ai/slices/slice-002.md: cannot read file (EACCES)"]);
    } finally {
      vi.mocked(fsp.readFile).mockImplementation(real as never);
    }
  });

  it("reports a 0.x column file next to ai/slices/", async () => {
    await mkdir(join(root, "ai/slices"), { recursive: true });
    await mkdir(join(root, "ai/tasks"), { recursive: true });
    await writeFile(join(root, "ai/slices/slice-001.md"), slice("slice-001"));
    await writeFile(join(root, "ai/tasks/tasks-todo.md"), "## [slice-009] -- Back from a merge\n");
    await writeFile(join(root, "ai/tasks/tasks-done.md"), "");
    await writeFile(join(root, "ai/tasks/notes.md"), "mine");
    expect((await readSlices(root)).problems).toEqual([
      "ai/tasks/tasks-done.md: 0.x column file next to ai/slices/; run meto-cli migrate to convert new blocks",
      "ai/tasks/tasks-todo.md: 0.x column file next to ai/slices/; run meto-cli migrate to convert new blocks",
    ]);
  });

  it("says nothing about column files when there is no ai/slices/", async () => {
    await mkdir(join(root, "ai/tasks"), { recursive: true });
    await writeFile(join(root, "ai/tasks/tasks-todo.md"), "## [slice-009] -- Not migrated yet\n");
    expect((await readSlices(root)).problems).toEqual([]);
  });

  it("returns empty sets when ai/slices is missing", async () => {
    expect(await readSlices(root)).toEqual({ open: [], done: [], problems: [] });
  });

  it("reports an id present in both folders, and the open copy wins", async () => {
    await mkdir(join(root, "ai/slices/done"), { recursive: true });
    await writeFile(join(root, "ai/slices/slice-004.md"), slice("slice-004"));
    await writeFile(join(root, "ai/slices/done/slice-004.md"), slice("slice-004", "done"));
    const set = await readSlices(root);
    expect(set.problems).toContain("slice-004 is in ai/slices/ and ai/slices/done/");
    expect(set.open.map((s) => s.id)).toEqual(["slice-004"]);
    expect(set.done).toEqual([]);
  });

  it("stores file as a forward-slash project-relative path", async () => {
    await mkdir(join(root, "ai/slices/done"), { recursive: true });
    await writeFile(join(root, "ai/slices/slice-001.md"), slice("slice-001"));
    await writeFile(join(root, "ai/slices/done/slice-002.md"), slice("slice-002", "done"));
    const set = await readSlices(root);
    expect(set.open[0].file).toBe("ai/slices/slice-001.md");
    expect(set.done[0].file).toBe("ai/slices/done/slice-002.md");
  });

  it("collects per-file parse problems", async () => {
    await mkdir(join(root, "ai/slices"), { recursive: true });
    await writeFile(join(root, "ai/slices/slice-001.md"), "no title here\n");
    const set = await readSlices(root);
    expect(set.open).toHaveLength(1);
    expect(set.problems.length).toBeGreaterThan(0);
  });

  describe("hand-edited statuses never become ready", () => {
    const write = async (id: string, header: string) => {
      await mkdir(join(root, "ai/slices"), { recursive: true });
      await writeFile(join(root, `ai/slices/${id}.md`), `# ${id} — T\n${header}\n`);
    };

    it("a done slice left in ai/slices/ counts as done and satisfies its dependants", async () => {
      await write("slice-001", "**Status:** done");
      await write("slice-002", "**Status:** todo\n**Blocked by:** slice-001");
      const set = await readSlices(root);
      expect(set.open.map((s) => s.id)).toEqual(["slice-002"]);
      expect(set.done.map((s) => [s.id, s.status])).toEqual([["slice-001", "done"]]);
      const out = buildStatus(set, []);
      expect(out.counts.done).toBe(1);
      expect(out.ready).toEqual(["slice-002"]);
      expect(out.ready).not.toContain("slice-001");
      expect(out.problems).toContain("ai/slices/slice-001.md: status is done but the file is not in ai/slices/done/; move it there");
    });

    it("'in progress' with a space is in progress, not ready", async () => {
      await write("slice-003", "**Status:** in progress");
      const set = await readSlices(root);
      expect(set.open[0]!.status).toBe("in-progress");
      const out = buildStatus(set, []);
      expect(out.ready).toEqual([]);
      expect(out.inProgress.map((s) => s.id)).toEqual(["slice-003"]);
    });

    it("'**Status**: in-progress' is in progress, not ready", async () => {
      await write("slice-004", "**Status**: in-progress");
      const set = await readSlices(root);
      expect(set.open[0]!.status).toBe("in-progress");
      expect(buildStatus(set, []).ready).toEqual([]);
    });

    it("a missing status is backlog, not ready", async () => {
      await write("slice-005", "");
      const set = await readSlices(root);
      expect(set.open[0]!.status).toBe("backlog");
      expect(buildStatus(set, []).ready).toEqual([]);
    });

    it("an unknown status is backlog, not ready", async () => {
      await write("slice-006", "**Status:** finished");
      const set = await readSlices(root);
      expect(set.open[0]!.status).toBe("backlog");
      expect(buildStatus(set, []).ready).toEqual([]);
    });
  });
});
