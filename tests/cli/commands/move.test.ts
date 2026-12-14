import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runMove } from "../../../src/cli/commands/move.js";

let base: string;

let root: string;

let out: string;

let err: string;

const git = (...args: string[]): string => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

const slicePath = (id: string): string => join(root, `ai/slices/${id}.md`);

const read = (id: string): Promise<string> => readFile(slicePath(id), "utf8");

const commitCount = (): number => Number(git("rev-list", "--count", "HEAD"));

const lastFiles = (): string[] => git("show", "--name-only", "--format=", "HEAD").split(/\r?\n/).filter(Boolean);

function sliceText(id: string, status: string, extra = "", blockedBy = "none"): string {
  return `# ${id} — Thing\n**Status:** ${status}\n**Blocked by:** ${blockedBy}\n\n## Body\n\n${extra}`;
}

async function put(id: string, status: string, extra = "", blockedBy = "none"): Promise<void> {
  await writeFile(slicePath(id), sliceText(id, status, extra, blockedBy));
}

function commitAll(): void {
  git("add", "-A");
  git("commit", "-q", "-m", "setup", "--allow-empty");
}

async function putFile(rel: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, rel)), { recursive: true });
  await writeFile(join(root, rel), text);
}

/** A gate file as `meto gate` writes it, for the slice's round. */
const gate = (id: string, round: number, result: "PASS" | "FAIL", commit: string): Promise<void> =>
  putFile(`ai/rubric/${id}-gate-${round}.md`, `GATE: ${result}\nCOMMIT: ${commit}\n\n## Summary\n- gate ${result}\n`);

/** A score file in the rubric's shape, for the slice's round. */
const score = (id: string, round: number, result: string): Promise<void> =>
  putFile(`ai/rubric/${id}-score-${round}.md`, `Result: ${result}\n\n## Summary\n- scored ${result}\n`);

const headerValue = (text: string, key: string): string | undefined =>
  new RegExp(`^\\*\\*${key}:\\*\\* (.*)$`, "m").exec(text)?.[1];

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "meto-move-"));
  root = join(base, "project");
  await mkdir(root);
  await writeFile(join(base, "gitconfig"), "");
  vi.stubEnv("GIT_CONFIG_GLOBAL", join(base, "gitconfig"));
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  git("init", "-q");
  git("config", "user.name", "t");
  git("config", "user.email", "t@t");
  await mkdir(join(root, "ai/slices/done"), { recursive: true });
  out = "";
  err = "";
  vi.spyOn(process.stdout, "write").mockImplementation((s) => ((out += String(s)), true));
  vi.spyOn(process.stderr, "write").mockImplementation((s) => ((err += String(s)), true));
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe("meto move", () => {
  const allowed: { name: string; from: string; to: string; args: string[]; extra?: string; expect: string[] }[] = [
    { name: "backlog to todo", from: "backlog", to: "todo", args: [], expect: ["**Status:** todo"] },
    {
      name: "todo to in-progress with an agent",
      from: "todo",
      to: "in-progress",
      args: ["--agent", "meto:developer"],
      expect: ["**Status:** in-progress", "**Agent:** meto:developer"],
    },
    { name: "in-progress to testing", from: "in-progress", to: "testing", args: [], extra: "Commits: abc1234\n", expect: ["**Status:** testing"] },
    {
      name: "in-progress to backlog with a reason",
      from: "in-progress",
      to: "backlog",
      args: ["--reason", "too big"],
      expect: ["**Status:** backlog", "NEEDS RE-SLICING: too big"],
    },
    { name: "todo to blocked", from: "todo", to: "blocked", args: ["--blocker", "needs a key"], expect: ["**Status:** blocked", "**Blocker:** needs a key"] },
    {
      name: "in-progress to blocked",
      from: "in-progress",
      to: "blocked",
      args: ["--blocker", "broken dep"],
      expect: ["**Status:** blocked", "**Blocker:** broken dep"],
    },
    {
      name: "testing to blocked",
      from: "testing",
      to: "blocked",
      args: ["--blocker", "which API?"],
      extra: "Commits: abc1234\n",
      expect: ["**Status:** blocked", "**Blocker:** which API?"],
    },
    { name: "blocked to todo", from: "blocked", to: "todo", args: [], expect: ["**Status:** todo"] },
  ];

  for (const c of allowed) {
    it(`${c.name} writes the file and commits only the slice file`, async () => {
      await put("T-1", c.from, c.extra);
      await writeFile(join(root, "other.txt"), "x");
      commitAll();
      const before = commitCount();
      const code = await runMove(["T-1", c.to, ...c.args], root);
      expect(err).toBe("");
      expect(code).toBe(0);
      const text = await read("T-1");
      for (const line of c.expect) expect(text).toContain(line);
      expect(commitCount()).toBe(before + 1);
      expect(lastFiles()).toEqual(["ai/slices/T-1.md"]);
      expect(git("log", "-1", "--format=%s")).toBe(`chore(T-1): ${c.to}`);
    });
  }

  it("in-progress to todo with a reason clears the Agent line, records the reason and leaves History alone", async () => {
    const history = "## History\n- Round 1: gate FAIL | gate: ai/rubric/T-1-gate-1.md | score: none\n";
    await writeFile(
      slicePath("T-1"),
      `# T-1 — Thing\n**Status:** in-progress\n**Agent:** meto:developer · started 2026-12-14T10:00:00Z\n**Blocked by:** none\n\n## Body\n\nbuilt a bit\n\n${history}`,
    );
    commitAll();
    const before = commitCount();
    expect(await runMove(["T-1", "todo", "--reason", "run interrupted"], root)).toBe(0);
    expect(err).toBe("");
    const text = await read("T-1");
    expect(headerValue(text, "Status")).toBe("todo");
    expect(text).not.toContain("**Agent:**");
    expect(text).toContain("INTERRUPTED: run interrupted");
    expect(text.endsWith(history)).toBe(true);
    expect(commitCount()).toBe(before + 1);
    expect(lastFiles()).toEqual(["ai/slices/T-1.md"]);
  });

  it("refuses in-progress to todo without a reason and changes nothing", async () => {
    await put("T-1", "in-progress");
    commitAll();
    const before = commitCount();
    expect(await runMove(["T-1", "todo"], root)).toBe(1);
    expect(err).toContain("--reason");
    expect(await read("T-1")).toBe(sliceText("T-1", "in-progress"));
    expect(commitCount()).toBe(before);
  });

  it("refuses todo to in-progress while a blocker is not done, naming it", async () => {
    await put("T-1", "todo", "", "T-2");
    await put("T-2", "in-progress");
    commitAll();
    const before = commitCount();
    const code = await runMove(["T-1", "in-progress"], root);
    expect(code).toBe(1);
    expect(err).toContain("T-2");
    expect(await read("T-1")).toBe(sliceText("T-1", "todo", "", "T-2"));
    expect(commitCount()).toBe(before);
  });

  it("allows todo to in-progress once the blocker is done", async () => {
    await put("T-1", "todo", "", "T-2");
    await writeFile(join(root, "ai/slices/done/T-2.md"), sliceText("T-2", "done"));
    commitAll();
    expect(await runMove(["T-1", "in-progress"], root)).toBe(0);
    expect(await read("T-1")).toContain("**Status:** in-progress");
  });

  it("refuses in-progress to testing with no Commits line", async () => {
    await put("T-1", "in-progress");
    commitAll();
    const before = commitCount();
    const code = await runMove(["T-1", "testing"], root);
    expect(code).toBe(1);
    expect(err).toContain("Commits");
    expect(await read("T-1")).toBe(sliceText("T-1", "in-progress"));
    expect(commitCount()).toBe(before);
  });

  it("refuses moves that need a flag without it", async () => {
    await put("T-1", "in-progress");
    commitAll();
    expect(await runMove(["T-1", "backlog"], root)).toBe(1);
    expect(err).toContain("--reason");
    err = "";
    expect(await runMove(["T-1", "blocked"], root)).toBe(1);
    expect(err).toContain("--blocker");
    expect(await read("T-1")).toBe(sliceText("T-1", "in-progress"));
  });

  it("refuses a move out of done and any move not in the table, changing nothing", async () => {
    await writeFile(join(root, "ai/slices/done/T-9.md"), sliceText("T-9", "done"));
    await put("T-1", "backlog");
    await put("T-2", "todo");
    await put("T-3", "testing", "Commits: abc1234\n");
    commitAll();
    const before = commitCount();
    for (const args of [
      ["T-9", "todo"],
      ["T-1", "done"],
      ["T-1", "in-progress"],
      ["T-2", "testing"],
      ["T-3", "todo"],
      ["T-3", "done"],
      ["T-2", "nonsense"],
      ["T-404", "todo"],
    ]) {
      err = "";
      expect(await runMove(args, root), args.join(" ")).toBe(1);
      expect(err).not.toBe("");
    }
    expect(await read("T-1")).toBe(sliceText("T-1", "backlog"));
    expect(await read("T-2")).toBe(sliceText("T-2", "todo"));
    expect(await read("T-3")).toBe(sliceText("T-3", "testing", "Commits: abc1234\n"));
    expect(commitCount()).toBe(before);
  });

  it("does not sweep in files staged by someone else", async () => {
    await put("T-1", "backlog");
    commitAll();
    await writeFile(join(root, "staged.txt"), "x");
    git("add", "staged.txt");
    expect(await runMove(["T-1", "todo"], root)).toBe(0);
    expect(lastFiles()).toEqual(["ai/slices/T-1.md"]);
    expect(git("diff", "--cached", "--name-only")).toBe("staged.txt");
  });


  it("updates the file but commits nothing when the slice file is gitignored", async () => {
    await writeFile(join(root, ".gitignore"), "ai/\n");
    await put("T-1", "backlog");
    commitAll();
    const before = commitCount();
    expect(await runMove(["T-1", "todo"], root)).toBe(0);
    expect(await read("T-1")).toContain("**Status:** todo");
    expect(commitCount()).toBe(before);
  });
});
