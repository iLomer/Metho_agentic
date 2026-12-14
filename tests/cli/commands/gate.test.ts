import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runGate } from "../../../src/cli/commands/gate.js";

const OK = 'node -e "process.exit(0)"';
const BAD = 'node -e "console.log(\'boom line\'); process.exit(3)"';
const HANG = 'node -e "setTimeout(() => {}, 30000)"';
const SLICE = "T-0001";

let base: string;
let root: string;
let out: string;
let err: string;

async function setup(gate: string[], sliceText: string | undefined): Promise<void> {
  await mkdir(join(root, "ai/workflows"), { recursive: true });
  await mkdir(join(root, "ai/slices"), { recursive: true });
  await writeFile(
    join(root, "ai/workflows/definition-of-done.md"),
    `# DoD\n\n## Gate\n${gate.join("\n")}\n\n## Protected paths\nai/workflows/definition-of-done.md\n`,
  );
  if (sliceText !== undefined) await writeFile(join(root, `ai/slices/${SLICE}.md`), sliceText);
}

const slice = (extra = ""): string => `# ${SLICE} — Thing\n**Status:** testing\n\n## Body\n\n${extra}`;

function commit(): string {
  execFileSync("git", ["add", "-A"], { cwd: root });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "x", "--allow-empty"], { cwd: root });
  return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
}

const gateFile = (round = 1): Promise<string> => readFile(join(root, `ai/rubric/${SLICE}-gate-${round}.md`), "utf8");

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "meto-gate-"));
  root = join(base, "project");
  await mkdir(root);
  await writeFile(join(base, "gitconfig"), "");
  vi.stubEnv("GIT_CONFIG_GLOBAL", join(base, "gitconfig"));
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  execFileSync("git", ["init", "-q"], { cwd: root });
  out = "";
  err = "";
  vi.spyOn(process.stdout, "write").mockImplementation((s) => ((out += String(s)), true));
  vi.spyOn(process.stderr, "write").mockImplementation((s) => ((err += String(s)), true));
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  // A killed process may still hold the folder for a moment on Windows.
  await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe("meto gate", () => {
  it("passes when every command exits 0", { timeout: 60_000 }, async () => {
    await setup([OK, OK], slice());
    const sha = commit();
    await writeFile(join(root, `ai/slices/${SLICE}.md`), slice(`Commits: ${sha}\n`));
    const code = await runGate([SLICE], root);
    expect(code).toBe(0);
    expect(out).toContain("GATE: PASS");
    const lines = (await gateFile()).split(/\r?\n/);
    expect(lines[0]).toBe("GATE: PASS");
    expect(lines[1]).toBe(`COMMIT: ${sha}`);
    expect(lines).toContain("## Summary");
    expect((await gateFile()).match(/exit 0/g)).toHaveLength(2);
  });

  it("fails at the first failing command, marks the rest not run and keeps the output end", { timeout: 60_000 }, async () => {
    await setup([OK, BAD, OK], slice());
    const sha = commit();
    await writeFile(join(root, `ai/slices/${SLICE}.md`), slice(`Commits: ${sha}\n`));
    const code = await runGate([SLICE], root);
    expect(code).toBe(1);
    expect(out).toContain("GATE: FAIL");
    const text = await gateFile();
    expect(text.split(/\r?\n/)[0]).toBe("GATE: FAIL");
    expect(text).toContain("exit 3");
    expect(text).toContain("not run");
    expect(text).toContain("boom line");
  });

  it("records a command past the time limit as timed out", { timeout: 60_000 }, async () => {
    await setup([HANG], slice());
    const sha = commit();
    await writeFile(join(root, `ai/slices/${SLICE}.md`), slice(`Commits: ${sha}\n`));
    const code = await runGate([SLICE, "--timeout", "1"], root);
    expect(code).toBe(1);
    const text = await gateFile();
    expect(text.split(/\r?\n/)[0]).toBe("GATE: FAIL");
    expect(text).toContain("timed out");
  });

  it("names the file for the current round from the History", { timeout: 60_000 }, async () => {
    await setup([OK], slice());
    const sha = commit();
    await writeFile(
      join(root, `ai/slices/${SLICE}.md`),
      slice(`Commits: ${sha}\n\n## History\n- Round 1: gate FAIL; score FAIL\n`),
    );
    expect(await runGate([SLICE], root)).toBe(0);
    expect(existsSync(join(root, `ai/rubric/${SLICE}-gate-2.md`))).toBe(true);
    expect(existsSync(join(root, `ai/rubric/${SLICE}-gate-1.md`))).toBe(false);
  });

  it("after a new budget the next gate file is round 4 and earlier files stay untouched", { timeout: 60_000 }, async () => {
    await setup([OK], slice());
    const sha = commit();
    const history = "- Round 1: gate FAIL\n- Round 2: gate FAIL\n- Round 3: gate FAIL\n- New budget\n";
    await writeFile(join(root, `ai/slices/${SLICE}.md`), slice(`Commits: ${sha}\n\n## History\n${history}`));
    await mkdir(join(root, "ai/rubric"), { recursive: true });
    await writeFile(join(root, `ai/rubric/${SLICE}-gate-1.md`), "GATE: FAIL\nCOMMIT: old\n");
    expect(await runGate([SLICE], root)).toBe(0);
    expect(existsSync(join(root, `ai/rubric/${SLICE}-gate-4.md`))).toBe(true);
    expect(await gateFile(1)).toBe("GATE: FAIL\nCOMMIT: old\n");
  });

  it("a second run on the same commit after a pass runs nothing", { timeout: 60_000 }, async () => {
    await setup([OK], slice());
    const sha = commit();
    await writeFile(join(root, `ai/slices/${SLICE}.md`), slice(`Commits: ${sha}\n`));
    expect(await runGate([SLICE], root)).toBe(0);
    const first = await gateFile();
    // A command that would fail if it ran.
    await writeFile(join(root, "ai/workflows/definition-of-done.md"), `## Gate\n${BAD}\n`);
    out = "";
    expect(await runGate([SLICE], root)).toBe(0);
    expect(out).toContain("GATE: PASS");
    expect(out).toContain("already");
    expect(await gateFile()).toBe(first);
  });

  it("errors without a Commits line, and for an unknown slice, writing no file", async () => {
    await setup([OK], slice());
    expect(await runGate([SLICE], root)).toBe(1);
    expect(err).toContain("Commits");
    err = "";
    expect(await runGate(["T-9999"], root)).toBe(1);
    expect(err).toContain("T-9999");
    expect(existsSync(join(root, "ai/rubric"))).toBe(false);
  });
});

describe("meto gate guards", () => {
  const withCommits = async (sha: string): Promise<void> => {
    await writeFile(join(root, `ai/slices/${SLICE}.md`), slice(`Commits: ${sha}\n`));
  };

  it("refuses when a tracked file outside ai/ is modified, naming it and writing nothing", { timeout: 60_000 }, async () => {
    await setup([OK], slice());
    await writeFile(join(root, "app.ts"), "a\n");
    const sha = commit();
    await withCommits(sha);
    await writeFile(join(root, "app.ts"), "b\n");
    await writeFile(join(root, "new.ts"), "n\n");
    expect(await runGate([SLICE], root)).toBe(1);
    expect(err).toContain("app.ts");
    expect(err).toContain("new.ts");
    expect(existsSync(join(root, "ai/rubric"))).toBe(false);
  });

  it("is not stopped by changes only under ai/", { timeout: 60_000 }, async () => {
    await setup([OK], slice());
    const sha = commit();
    await withCommits(sha);
    await writeFile(join(root, "ai/notes.md"), "x\n");
    expect(await runGate([SLICE], root)).toBe(0);
  });

  it("fails naming the definition of done when a commit edited it, though commands pass", { timeout: 60_000 }, async () => {
    await setup([OK], slice());
    commit();
    await writeFile(join(root, "ai/workflows/definition-of-done.md"), `# DoD\n\n## Gate\n${OK}\n\n## Protected paths\nai/workflows/definition-of-done.md\n\nmore\n`);
    const sha = commit();
    await withCommits(sha);
    expect(await runGate([SLICE], root)).toBe(1);
    expect(out).toContain("GATE: FAIL");
    const text = await gateFile();
    expect(text.split(/\r?\n/)[0]).toBe("GATE: FAIL");
    expect(text).toContain("ai/workflows/definition-of-done.md");
  });

  it("fails on an edited protected path, not on a new file under the pattern", { timeout: 60_000 }, async () => {
    await setup([OK], slice());
    await writeFile(
      join(root, "ai/workflows/definition-of-done.md"),
      `# DoD\n\n## Gate\n${OK}\n\n## Protected paths\nai/workflows/definition-of-done.md\nlocked/**\n`,
    );
    await mkdir(join(root, "locked"));
    await writeFile(join(root, "locked/a.txt"), "1\n");
    commit();
    await writeFile(join(root, "locked/b.txt"), "new\n");
    const added = commit();
    await withCommits(added);
    expect(await runGate([SLICE], root)).toBe(0);
    await rm(join(root, "ai/rubric"), { recursive: true });
    await writeFile(join(root, "locked/a.txt"), "2\n");
    const edited = commit();
    await withCommits(edited);
    expect(await runGate([SLICE], root)).toBe(1);
    const text = await gateFile();
    expect(text).toContain("GATE: FAIL");
    expect(text).toContain("locked/a.txt");
  });

  it("with no Gate section prints a suggestion from package.json and changes no file", { timeout: 60_000 }, async () => {
    await setup([OK], slice());
    await writeFile(join(root, "ai/workflows/definition-of-done.md"), "# DoD\n\nNothing here.\n");
    await writeFile(join(root, "package.json"), JSON.stringify({ scripts: { typecheck: "tsc", build: "x", test: "vitest", dev: "y" } }));
    const sha = commit();
    await withCommits(sha);
    expect(await runGate([SLICE], root)).toBe(1);
    expect(err).toContain("## Gate");
    expect(err).toContain("npm run typecheck");
    expect(err).toContain("npm run build");
    expect(err).toContain("npm test");
    expect(err).not.toContain("dev");
    expect(err).toContain("ai/workflows/definition-of-done.md");
    expect(existsSync(join(root, "ai/rubric"))).toBe(false);
    expect(await readFile(join(root, "ai/workflows/definition-of-done.md"), "utf8")).toBe("# DoD\n\nNothing here.\n");
  });
});
