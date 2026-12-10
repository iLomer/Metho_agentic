import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runGit } from "../../../src/cli/git.js";
import { execFileSync } from "node:child_process";
import {
  defaultSliceSources,
  formatSliceId,
  highestSliceNumber,
  reserveSliceIds,
  runSlice,
  type SliceSources,
} from "../../../src/cli/commands/slice.js";

describe("highestSliceNumber", () => {
  it("finds the max and width for the exact prefix only", () => {
    expect(highestSliceNumber(["Lom_Slice-0589", "Lom_Slice-0593", "slice-120", "XLom_Slice-0999"], "Lom_Slice")).toEqual({
      max: 593,
      width: 4,
    });
  });
  it("defaults width by prefix when nothing matches", () => {
    expect(highestSliceNumber([], "slice")).toEqual({ max: 0, width: 3 });
    expect(highestSliceNumber([], "T")).toEqual({ max: 0, width: 4 });
  });
});

describe("formatSliceId", () => {
  it("pads to width and never truncates", () => {
    expect(formatSliceId(594, 4, "Lom_Slice")).toBe("Lom_Slice-0594");
    expect(formatSliceId(12345, 4, "T")).toBe("T-12345");
  });
});

const fake = (local: string[], remote: string[] | undefined, reserved: number): SliceSources & { saved: number[] } => {
  const saved: number[] = [];
  return {
    saved,
    localNames: async () => local,
    remoteNames: async () => remote,
    reserved: async () => reserved,
    saveReserved: async (_r, _p, n) => {
      saved.push(n);
    },
  };
};

describe("reserveSliceIds", () => {
  it("uses the max of local and remote and saves the reservation", async () => {
    const f = fake(["Lom_Slice-0593"], ["Lom_Slice-0595"], 0);
    const r = await reserveSliceIds("x", 2, "Lom_Slice", f);
    expect(r).toEqual({ ids: ["Lom_Slice-0596", "Lom_Slice-0597"], checkedOrigin: true });
    expect(f.saved).toEqual([597]);
  });
  it("falls back to local only when origin is unreachable", async () => {
    const f = fake(["Lom_Slice-0593"], undefined, 0);
    const r = await reserveSliceIds("x", 2, "Lom_Slice", f);
    expect(r).toEqual({ ids: ["Lom_Slice-0594", "Lom_Slice-0595"], checkedOrigin: false });
  });
  it("a higher reservation wins", async () => {
    const f = fake(["Lom_Slice-0593"], ["Lom_Slice-0595"], 600);
    const r = await reserveSliceIds("x", 1, "Lom_Slice", f);
    expect(r.ids).toEqual(["Lom_Slice-0601"]);
  });
  it("uses the widest width seen", async () => {
    const f = fake(["T-0001"], ["T-00002"], 0);
    expect((await reserveSliceIds("x", 1, "T", f)).ids).toEqual(["T-00003"]);
  });
});

describe("runSlice", () => {
  let root: string;
  let out: string[];
  let err: string[];
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "meto-slice-"));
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

  it("reserves in a git repo without origin and remembers prefix and reservation", async () => {
    execFileSync("git", ["init", "-q"], { cwd: root });
    expect(await runSlice(["2", "--prefix", "T"], root)).toBe(0);
    expect(out.join("")).toBe("T-0001, T-0002\n");
    expect(err.join("")).toMatch(/origin/i);
    expect(execFileSync("git", ["config", "--get", "meto.slicePrefix"], { cwd: root, encoding: "utf8" }).trim()).toBe("T");
    out.length = 0;
    expect(await runSlice(["1"], root)).toBe(0);
    expect(out.join("")).toBe("T-0003\n");
  });

  it("sees existing slice files, including done/", async () => {
    execFileSync("git", ["init", "-q"], { cwd: root });
    await mkdir(join(root, "ai/slices/done"), { recursive: true });
    await writeFile(join(root, "ai/slices/done/slice-007.md"), "x");
    expect(await runSlice(["1"], root)).toBe(0);
    expect(out.join("")).toBe("slice-008\n");
  });

  it("reserves against the project's ai/slices when run from a subfolder", async () => {
    execFileSync("git", ["init", "-q"], { cwd: root });
    await mkdir(join(root, "ai/slices"), { recursive: true });
    await mkdir(join(root, "src/deep"), { recursive: true });
    await writeFile(join(root, "ai/slices/slice-007.md"), "x");
    expect(await runSlice(["1"], join(root, "src/deep"))).toBe(0);
    expect(out.join("")).toBe("slice-008\n");
  });

  it("shares reservations between worktrees of one repo", async () => {
    const main = join(root, "main");
    const wt = join(root, "wt");
    await mkdir(main);
    git(main, "init", "-q", "--initial-branch=main");
    await writeFile(join(main, "README.md"), "x");
    git(main, "add", "-A");
    git(main, "commit", "-q", "-m", "seed");
    git(main, "worktree", "add", "-q", "-b", "other", wt);
    expect(await runSlice(["2"], main)).toBe(0);
    expect(await runSlice(["2"], wt)).toBe(0);
    const [fromMain, fromWt] = out.map((l) => l.trim().split(", "));
    expect(fromMain).toEqual(["slice-001", "slice-002"]);
    expect(fromWt).toEqual(["slice-003", "slice-004"]);
  });

  it("works outside git without writing anything", async () => {
    expect(await runSlice(["1"], root)).toBe(0);
    expect(out.join("")).toBe("slice-001\n");
    expect(err.join("")).toMatch(/origin/i);
    expect(await runSlice(["1"], root)).toBe(0);
    expect(out.join("")).toBe("slice-001\nslice-001\n");
  });

  it.each([["0"], ["abc"], ["51"]])("rejects count %s", async (c) => {
    expect(await runSlice([c], root)).toBe(1);
    expect(err.join("")).toContain("count must be a whole number from 1 to 50");
  });

  it("rejects a bad prefix", async () => {
    expect(await runSlice(["1", "--prefix", "1x"], root)).toBe(1);
    expect(err.join("")).toContain("prefix must start with a letter and use only letters, digits and _");
  });
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

describe("runGit timeout", () => {
  it("rejects when the command blocks past the timeout", async () => {
    const dir = await mkdtemp(join(tmpdir(), "meto-hang-"));
    try {
      const started = Date.now();
      await expect(runGit(["hash-object", "--stdin"], dir, 200)).rejects.toThrow(/timed out after 200 ms/);
      expect(Date.now() - started).toBeLessThan(5000);
    } finally {
      // On Windows the killed git can hold the folder for a moment after the rejection.
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe("default remoteNames", () => {
  let base: string;
  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), "meto-remote-"));
  });
  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  async function setup(): Promise<{ bare: string; work: string }> {
    const bare = join(base, "origin.git");
    const seed = join(base, "seed");
    const work = join(base, "work");
    await mkdir(seed);
    await mkdir(work);
    git(base, "init", "-q", "--bare", "--initial-branch=main", bare);
    git(seed, "init", "-q", "--initial-branch=main");
    await mkdir(join(seed, "ai/slices/done"), { recursive: true });
    await writeFile(join(seed, "ai/slices/P-0005.md"), "x");
    await writeFile(join(seed, "ai/slices/done/P-0007.md"), "x");
    await writeFile(join(seed, "ai/slices/notes.txt"), "x");
    git(seed, "add", "-A");
    git(seed, "commit", "-q", "-m", "seed");
    git(seed, "push", "-q", bare, "main");
    git(work, "init", "-q", "--initial-branch=main");
    git(work, "remote", "add", "origin", bare);
    return { bare, work };
  }

  it("fetches origin and returns base names without .md (origin/HEAD missing, falls back to origin/main)", async () => {
    const { work } = await setup();
    const names = await defaultSliceSources.remoteNames(work);
    expect(names?.sort()).toEqual(["P-0005", "P-0007"]);
  });

  it("uses origin/HEAD when set", async () => {
    const { work } = await setup();
    git(work, "fetch", "-q", "origin");
    git(work, "remote", "set-head", "origin", "main");
    expect((await defaultSliceSources.remoteNames(work))?.sort()).toEqual(["P-0005", "P-0007"]);
  });

  it("returns undefined when origin is unreachable or absent", async () => {
    const { work } = await setup();
    git(work, "remote", "set-url", "origin", join(base, "missing.git"));
    expect(await defaultSliceSources.remoteNames(work)).toBeUndefined();
    const bare = await mkdtemp(join(base, "norigin-"));
    git(bare, "init", "-q");
    expect(await defaultSliceSources.remoteNames(bare)).toBeUndefined();
  });

  it("runSlice counts remote ids", async () => {
    const { work } = await setup();
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const r = await reserveSliceIds(work, 1, "P");
    vi.restoreAllMocks();
    expect(r).toEqual({ ids: ["P-0008"], checkedOrigin: true });
  });
});
