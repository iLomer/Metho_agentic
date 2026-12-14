import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { existsSync } from "node:fs";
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
});
