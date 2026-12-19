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
      expect(await runMove([id, "in-progress", "--agent", "meto:developer"], root)).toBe(0);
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
});
