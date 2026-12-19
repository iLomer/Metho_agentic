import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkUnreviewed } from "../../src/cli/doctor/unreviewed.js";

let root: string;
const git = (...args: string[]): string => execFileSync("git", args, { cwd: root, encoding: "utf8" });

async function put(rel: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, rel)), { recursive: true });
  await writeFile(join(root, rel), text);
}
const commit = (message: string): void => {
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", message);
};
const slice = (id: string, status: string, extra = ""): Promise<void> =>
  put(`ai/slices/${id}.md`, `# ${id} — T\n**Status:** ${status}\n${extra}`);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "meto-unrev-"));
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  git("init", "-q");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("checkUnreviewed", () => {
  it("reports a slice still waiting to be built although code commits name it", async () => {
    await slice("A-001", "todo");
    commit("docs: slices");
    await put("src/a.ts", "x");
    commit("feat: signup form (A-001)");
    const found = await checkUnreviewed(root);
    expect(found).toHaveLength(1);
    expect(found[0].problem).toContain("A-001");
    expect(found[0].means).toContain("tester");
  });

  it("reports a backlog slice too, and several in one finding", async () => {
    await slice("A-001", "todo");
    await slice("A-002", "backlog");
    commit("docs: slices");
    await put("src/a.ts", "x");
    commit("feat: both (A-001, A-002)");
    const found = await checkUnreviewed(root);
    expect(found).toHaveLength(1);
    expect(found[0].problem).toContain("A-001, A-002");
  });

  it("is quiet when only files under ai/ were committed", async () => {
    await slice("A-001", "todo");
    commit("docs: slices A-001");
    expect(await checkUnreviewed(root)).toEqual([]);
  });

  it("does not mistake A-0011 for A-001", async () => {
    await slice("A-001", "todo");
    await put("src/a.ts", "x");
    commit("feat: A-0011 and XA-001");
    expect(await checkUnreviewed(root)).toEqual([]);
  });

  it("is quiet for slices meto's agents built: in testing, with recorded commits, or back after a failed round", async () => {
    await slice("A-001", "testing");
    await slice("A-002", "todo", "\nCommits: abc1234\n");
    await slice("A-003", "todo", "\n## History\n- Round 1: gate FAIL (ai/rubric/A-003-gate-1.md)\n");
    await put("src/a.ts", "x");
    commit("feat: A-001 A-002 A-003");
    expect(await checkUnreviewed(root)).toEqual([]);
  });

  it("does not count the commit that wrote the slice file, also when it holds other code", async () => {
    await slice("A-001", "todo");
    await put("src/a.ts", "x");
    commit("fix: a typo; docs: slice A-001, an outline button");
    expect(await checkUnreviewed(root)).toEqual([]);
    await put("src/b.ts", "x");
    commit("feat: the outline button (A-001)");
    expect(await checkUnreviewed(root)).toHaveLength(1);
  });

  it("does not count commits from before the slice file existed", async () => {
    await put("src/a.ts", "x");
    commit("fix: typo; docs: plan A-001");
    await slice("A-001", "todo");
    commit("chore: migrate");
    expect(await checkUnreviewed(root)).toEqual([]);
  });

  it("works when the slice file is not in git", async () => {
    await put(".gitignore", "ai/\n");
    await put("src/a.ts", "x");
    await slice("A-001", "todo");
    commit("feat: form (A-001)");
    expect(await checkUnreviewed(root)).toHaveLength(1);
  });

  it("does not count a commit that only changes text files, or one that was reverted", async () => {
    await slice("A-001", "todo");
    commit("docs: slices");
    await put("README.md", "x");
    commit("docs: how A-001 will work");
    await put("src/a.ts", "x");
    commit("feat: form (A-001)");
    await put("src/a.ts", "y");
    commit('Revert "feat: form (A-001)"');
    expect(await checkUnreviewed(root)).toEqual([]);
  });

  it("counts work that was reverted and then landed again", async () => {
    await slice("A-001", "todo");
    commit("docs: slices");
    for (const [text, subject] of [["x", "feat: form (A-001)"], ["y", 'Revert "feat: form (A-001)"'], ["z", "feat: form (A-001)"]]) {
      await put("src/a.ts", text);
      commit(subject);
    }
    expect(await checkUnreviewed(root)).toHaveLength(1);
  });

  it("does not count a slice only mentioned in a commit's body", async () => {
    await slice("A-002", "todo");
    await put("src/a.ts", "x");
    commit("feat: form (A-009)\n\nThe e-mail part is left for A-002.");
    expect(await checkUnreviewed(root)).toEqual([]);
  });

  it("is quiet for a slice an agent returned", async () => {
    await slice("A-001", "todo", "\nINTERRUPTED: run stopped\n");
    await slice("A-002", "backlog", "\nNEEDS RE-SLICING: too big\n");
    await put("src/a.ts", "x");
    commit("feat: A-001, A-002");
    expect(await checkUnreviewed(root)).toEqual([]);
  });

  it("is quiet without commits and outside git", async () => {
    await slice("A-001", "todo");
    expect(await checkUnreviewed(root)).toEqual([]);
    await rm(join(root, ".git"), { recursive: true, force: true });
    expect(await checkUnreviewed(root)).toEqual([]);
  });
});
