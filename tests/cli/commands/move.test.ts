import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { runGate } from "../../../src/cli/commands/gate.js";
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

const donePath = (id: string): string => join(root, `ai/slices/done/${id}.md`);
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

  describe("testing to done", () => {
    it("moves a slice with a gate PASS on its last commit and a PASS or CONDITIONAL PASS score into done/", async () => {
      await put("T-1", "testing", "Commits: abc1234, def5678\n");
      await gate("T-1", 1, "PASS", "def5678");
      await score("T-1", 1, "PASS");
      await put("T-2", "testing", "Commits: 1111111\n\n## History\n- Round 1: gate FAIL (ai/rubric/T-2-gate-1.md)\n");
      await gate("T-2", 2, "PASS", "1111111");
      await score("T-2", 2, "CONDITIONAL PASS");
      commitAll();

      expect(await runMove(["T-1", "done"], root)).toBe(0);
      expect(err).toBe("");
      expect(git("log", "-1", "--format=%s")).toBe("chore(T-1): done");
      expect(await runMove(["T-2", "done"], root)).toBe(0);
      expect(err).toBe("");

      for (const [id, round, result] of [
        ["T-1", 1, "PASS"],
        ["T-2", 2, "CONDITIONAL PASS"],
      ] as const) {
        expect(existsSync(slicePath(id))).toBe(false);
        const text = await readFile(donePath(id), "utf8");
        const lines = text.split(/\r?\n/);
        expect(headerValue(text, "Status")).toBe("done");
        expect(lines.find((l) => l.startsWith("Validated:"))).toMatch(
          new RegExp(`^Validated: \\d{4}-\\d{2}-\\d{2} \\| Result: ${result} \\| Score: ai/rubric/${id}-score-${round}\\.md$`),
        );
        expect(lines).toContain(`- Round ${round}: gate PASS (ai/rubric/${id}-gate-${round}.md); score ${result} (ai/rubric/${id}-score-${round}.md)`);
        expect(lines.indexOf("## History")).toBeGreaterThan(lines.findIndex((l) => l.startsWith("Validated:")));
      }
    });

    it("commits the slice file at both paths plus the gate and score files, and nothing else", async () => {
      await put("T-1", "testing", "Commits: def5678\n");
      await writeFile(join(root, "other.txt"), "x");
      commitAll();
      await gate("T-1", 1, "PASS", "def5678");
      await score("T-1", 1, "PASS");
      await writeFile(join(root, "other.txt"), "changed");
      await writeFile(join(root, "staged.txt"), "x");
      git("add", "staged.txt");
      const before = commitCount();

      expect(await runMove(["T-1", "done"], root)).toBe(0);
      expect(commitCount()).toBe(before + 1);
      const files = git("show", "--name-only", "--no-renames", "--format=", "HEAD").split(/\r?\n/).filter(Boolean).sort();
      expect(files).toEqual(["ai/rubric/T-1-gate-1.md", "ai/rubric/T-1-score-1.md", "ai/slices/T-1.md", "ai/slices/done/T-1.md"]);
      expect(git("status", "--porcelain", "--", "ai")).toBe("");
      expect(git("diff", "--cached", "--name-only")).toBe("staged.txt");
    });

    it("moves an untracked slice file into done/ on disk and commits nothing when ai/ is ignored", async () => {
      await writeFile(join(root, ".gitignore"), "ai/\n");
      await put("T-1", "testing", "Commits: def5678\n");
      await gate("T-1", 1, "PASS", "def5678");
      await score("T-1", 1, "PASS");
      commitAll();
      const before = commitCount();
      expect(await runMove(["T-1", "done"], root)).toBe(0);
      expect(err).toBe("");
      expect(existsSync(slicePath("T-1"))).toBe(false);
      expect(headerValue(await readFile(donePath("T-1"), "utf8"), "Status")).toBe("done");
      expect(commitCount()).toBe(before);
    });

    const refused: { name: string; files: () => Promise<void>; says: string[] }[] = [
      { name: "no gate file", files: () => score("T-1", 1, "PASS"), says: ["no gate file", "ai/rubric/T-1-gate-1.md"] },
      {
        name: "a gate FAIL",
        files: async () => {
          await gate("T-1", 1, "FAIL", "def5678");
          await score("T-1", 1, "PASS");
        },
        says: ["GATE: FAIL", "ai/rubric/T-1-gate-1.md"],
      },
      {
        name: "a gate PASS for an older commit",
        files: async () => {
          await gate("T-1", 1, "PASS", "abc1234");
          await score("T-1", 1, "PASS");
        },
        says: ["abc1234", "def5678"],
      },
      {
        name: "a FAIL score",
        files: async () => {
          await gate("T-1", 1, "PASS", "def5678");
          await score("T-1", 1, "FAIL");
        },
        says: ["Result: FAIL", "ai/rubric/T-1-score-1.md"],
      },
      { name: "no score", files: () => gate("T-1", 1, "PASS", "def5678"), says: ["no score file", "ai/rubric/T-1-score-1.md"] },
    ];

    for (const c of refused) {
      it(`is refused with ${c.name}, naming the reason and changing nothing`, async () => {
        await put("T-1", "testing", "Commits: abc1234, def5678\n");
        await c.files();
        commitAll();
        const before = commitCount();
        expect(await runMove(["T-1", "done"], root)).toBe(1);
        for (const s of c.says) expect(err).toContain(s);
        expect(await read("T-1")).toBe(sliceText("T-1", "testing", "Commits: abc1234, def5678\n"));
        expect(existsSync(donePath("T-1"))).toBe(false);
        expect(commitCount()).toBe(before);
      });
    }
  });

  describe("testing to todo", () => {
    it("after a gate FAIL ends the round: History gains a line and the next gate run is the next round", { timeout: 60_000 }, async () => {
      await putFile("ai/workflows/definition-of-done.md", `# DoD\n\n## Gate\nnode -e "process.exit(0)"\n`);
      await put("T-1", "testing", "Commits: abc1234\n");
      commitAll();
      const sha = git("rev-parse", "--short", "HEAD");
      await put("T-1", "testing", `Commits: ${sha}\n`);
      await gate("T-1", 1, "FAIL", sha);
      commitAll();

      expect(await runMove(["T-1", "todo"], root)).toBe(0);
      expect(err).toBe("");
      const text = await read("T-1");
      expect(headerValue(text, "Status")).toBe("todo");
      expect(text.split(/\r?\n/)).toContain("- Round 1: gate FAIL (ai/rubric/T-1-gate-1.md)");
      expect(git("log", "-1", "--format=%s")).toBe("chore(T-1): todo");

      expect(await runGate(["T-1"], root)).toBe(0);
      expect(existsSync(join(root, "ai/rubric/T-1-gate-2.md"))).toBe(true);
    });

    it("after a FAIL score ends the round and commits the slice file with the gate and score files", async () => {
      await put("T-1", "testing", "Commits: abc1234\n");
      commitAll();
      await gate("T-1", 1, "PASS", "abc1234");
      await score("T-1", 1, "FAIL");

      expect(await runMove(["T-1", "todo"], root)).toBe(0);
      expect(err).toBe("");
      const text = await read("T-1");
      expect(headerValue(text, "Status")).toBe("todo");
      expect(text.split(/\r?\n/)).toContain("- Round 1: gate PASS (ai/rubric/T-1-gate-1.md); score FAIL (ai/rubric/T-1-score-1.md)");
      expect(lastFiles().sort()).toEqual(["ai/rubric/T-1-gate-1.md", "ai/rubric/T-1-score-1.md", "ai/slices/T-1.md"]);
    });

    it("is refused when the round has neither a gate FAIL nor a FAIL score", async () => {
      await put("T-1", "testing", "Commits: abc1234\n");
      await gate("T-1", 1, "PASS", "abc1234");
      await score("T-1", 1, "PASS");
      commitAll();
      const before = commitCount();
      expect(await runMove(["T-1", "todo"], root)).toBe(1);
      expect(err).toContain("ai/rubric/T-1-gate-1.md");
      expect(await read("T-1")).toBe(sliceText("T-1", "testing", "Commits: abc1234\n"));
      expect(commitCount()).toBe(before);
    });
  });

  describe("the round limit", () => {
    /** Builds and fails one round: todo -> in-progress -> testing, a gate FAIL, then the move back to todo. */
    async function failRound(id: string, round: number, extra: string[] = []): Promise<number> {
      expect(await runMove([id, "in-progress"], root)).toBe(0);
      expect(await runMove([id, "testing"], root)).toBe(0);
      await gate(id, round, "FAIL", "abc1234");
      return runMove([id, "todo", ...extra], root);
    }

    const roundLines = (text: string): string[] => text.split(/\r?\n/).filter((l) => l.startsWith("- Round ") || l === "- New budget");

    it("the third failed round sets blocked with the --question text as the Blocker", async () => {
      await put("T-1", "todo", "Commits: abc1234\n");
      commitAll();
      for (const round of [1, 2]) {
        expect(await failRound("T-1", round)).toBe(0);
        expect(headerValue(await read("T-1"), "Status")).toBe("todo");
      }
      expect(await failRound("T-1", 3, ["--question", "Which API key should the client use?"])).toBe(0);
      expect(err).toBe("");

      const text = await read("T-1");
      expect(headerValue(text, "Status")).toBe("blocked");
      expect(headerValue(text, "Blocker")).toBe("Which API key should the client use?");
      expect(roundLines(text)).toEqual([
        "- Round 1: gate FAIL (ai/rubric/T-1-gate-1.md)",
        "- Round 2: gate FAIL (ai/rubric/T-1-gate-2.md)",
        "- Round 3: gate FAIL (ai/rubric/T-1-gate-3.md)",
      ]);
      expect(git("log", "-1", "--format=%s")).toBe("chore(T-1): blocked");
    });

    it("without --question, the Blocker says the round limit was reached and names the last gate and score files", async () => {
      await put(
        "T-1",
        "testing",
        "Commits: abc1234\n\n## History\n- Round 1: gate FAIL (ai/rubric/T-1-gate-1.md)\n- Round 2: gate FAIL (ai/rubric/T-1-gate-2.md)\n",
      );
      await gate("T-1", 3, "PASS", "abc1234");
      await score("T-1", 3, "FAIL");
      commitAll();
      expect(await runMove(["T-1", "todo"], root)).toBe(0);

      const text = await read("T-1");
      expect(headerValue(text, "Status")).toBe("blocked");
      const blocker = headerValue(text, "Blocker") ?? "";
      expect(blocker).toContain("round limit");
      expect(blocker).toContain("ai/rubric/T-1-gate-3.md");
      expect(blocker).toContain("ai/rubric/T-1-score-3.md");
    });

    it("blocked to todo after the round limit starts a new budget: rounds 4, 5 and 6 fail before blocking again", async () => {
      const used = "- Round 1: gate FAIL (a)\n- Round 2: gate FAIL (b)\n- Round 3: gate FAIL (c)\n";
      await put("T-1", "blocked", `Commits: abc1234\n\n## History\n${used}`);
      commitAll();

      expect(await runMove(["T-1", "todo"], root)).toBe(0);
      expect(roundLines(await read("T-1")).slice(3)).toEqual(["- New budget"]);
      for (const round of [4, 5]) {
        expect(await failRound("T-1", round)).toBe(0);
        expect(headerValue(await read("T-1"), "Status")).toBe("todo");
      }
      expect(await failRound("T-1", 6)).toBe(0);
      expect(err).toBe("");

      const text = await read("T-1");
      expect(headerValue(text, "Status")).toBe("blocked");
      expect(roundLines(text).slice(3)).toEqual([
        "- New budget",
        "- Round 4: gate FAIL (ai/rubric/T-1-gate-4.md)",
        "- Round 5: gate FAIL (ai/rubric/T-1-gate-5.md)",
        "- Round 6: gate FAIL (ai/rubric/T-1-gate-6.md)",
      ]);
    });

    it("blocked to todo before the round limit keeps the budget", async () => {
      await put("T-1", "blocked", "Commits: abc1234\n\n## History\n- Round 1: gate FAIL (a)\n");
      commitAll();
      expect(await runMove(["T-1", "todo"], root)).toBe(0);
      expect(roundLines(await read("T-1"))).toEqual(["- Round 1: gate FAIL (a)"]);
    });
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
