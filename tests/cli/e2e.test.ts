import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { commitAll, copyFixture, treeHash } from "../helpers/fixture-project.js";
import { statusDigest } from "../../src/cli/slices/digest.js";
import { MIGRATE_HINT, REMOVED_COMMANDS } from "../../src/cli/legacy.js";

const CLI = fileURLToPath(new URL("../../dist/cli/index.js", import.meta.url));
const SPAWN_TIMEOUT = 20_000;
const TEST_TIMEOUT = 60_000;

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

function meto(args: string[], cwd: string): Run {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: "utf8",
    timeout: SPAWN_TIMEOUT,
  });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "meto-e2e-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("meto-cli binary", () => {
  for (const args of [["init", "--help"], ["status", "--help"], ["slice", "-h"], ["migrate", "--help"]]) {
    it(`${args.join(" ")} prints the help and writes nothing`, () => {
      const run = meto(args, dir);
      expect(run.code).toBe(0);
      expect(run.stdout).toContain("Usage: meto-cli <command>");
      expect(run.stderr).toBe("");
      expect(readdirSync(dir)).toEqual([]);
    });
  }

  it("init, status --json and slice work in a fresh folder", { timeout: TEST_TIMEOUT }, async () => {
    const init = meto(["init", "--name", "demo", "--stack", "nodejs-cli", "--yes"], dir);
    expect(init.stderr).toBe("");
    expect(init.code).toBe(0);
    expect(existsSync(join(dir, "ai/slices/done/.gitkeep"))).toBe(true);

    await writeFile(join(dir, "ai/slices/slice-001.md"), "# slice-001 — First slice\n**Status:** todo\n");
    const status = meto(["status", "--json"], dir);
    expect(status.code).toBe(0);
    const json = JSON.parse(status.stdout);
    expect(json.version).toBe(2);
    expect(json.ready).toEqual(["slice-001"]);
    expect(json.problems).toEqual([]);
    expect(json.digest).toBe(statusDigest(json));

    // An epic and a non-ASCII blocker: the digest must survive the print and parse round trip.
    await writeFile(
      join(dir, "ai/swarm/domain-map.md"),
      "## Epic Domains\n\n| Epic ID | Epic Name | Owns | Shared With |\n|---|---|---|---|\n| E1 | One | src/one/ | none |\n",
    );
    await writeFile(join(dir, "ai/slices/slice-001.md"), "# slice-001 — First slice\n**Status:** todo\n**Epic:** E1\n");
    await writeFile(
      join(dir, "ai/slices/slice-002.md"),
      "# slice-002 — Second\n**Status:** blocked\n**Blocker:** needs a call — see `spec`\n",
    );
    const rich = JSON.parse(meto(["status", "--json"], dir).stdout);
    expect(rich.epics[0].owns).toEqual(["src/one/"]);
    expect(rich.blocked[0].blocker).toBe("needs a call — see `spec`");
    expect(rich.digest).toBe(statusDigest(rich));

    const slice = meto(["slice", "2", "--prefix", "T"], dir);
    expect(slice.code).toBe(0);
    expect(slice.stdout).toContain("T-0001, T-0002");
  });

  it("status from a subfolder of a fresh init finds the project", { timeout: TEST_TIMEOUT }, async () => {
    const init = meto(["init", "--name", "demo", "--stack", "nodejs-cli", "--yes"], dir);
    expect(init.code).toBe(0);
    await mkdir(join(dir, "src/deep"), { recursive: true });
    const status = meto(["status"], join(dir, "src/deep"));
    expect(status.code).toBe(0);
    expect(status.stdout).toBe("No slices yet. Open Claude Code and describe the work you want done.\n");
  });

  it("audit is removed",{ timeout: TEST_TIMEOUT }, () => {
    const run = meto(["audit"], dir);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain(REMOVED_COMMANDS.audit);
  });

  it("init in a 0.x project points to migrate", { timeout: TEST_TIMEOUT }, async () => {
    await mkdir(join(dir, "ai/tasks"), { recursive: true });
    await writeFile(join(dir, "ai/tasks/tasks-todo.md"), "# Todo\n");
    const run = meto(["init", "--yes"], dir);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain(MIGRATE_HINT);
    expect(existsSync(join(dir, "CLAUDE.md"))).toBe(false);
  });

  it("init <dir> refuses a 0.x project and writes nothing there", { timeout: TEST_TIMEOUT }, async () => {
    const legacy = join(dir, "legacy");
    await mkdir(join(legacy, "ai/tasks"), { recursive: true });
    await writeFile(join(legacy, "ai/tasks/tasks-todo.md"), "# Todo\n");
    const run = meto(["init", "legacy", "--name", "x", "--stack", "go", "--yes"], dir);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain(MIGRATE_HINT);
    expect(existsSync(join(legacy, "ai/slices"))).toBe(false);
    expect(existsSync(join(legacy, ".claude"))).toBe(false);
  });

  it("init ../new from inside a 0.x project sets up the new folder", { timeout: TEST_TIMEOUT }, async () => {
    const legacy = join(dir, "legacy");
    await mkdir(join(legacy, "ai/tasks"), { recursive: true });
    await writeFile(join(legacy, "ai/tasks/tasks-todo.md"), "# Todo\n");
    const run = meto(["init", "../fresh", "--name", "x", "--stack", "go", "--yes"], legacy);
    expect(run.stderr).toBe("");
    expect(run.code).toBe(0);
    expect(existsSync(join(dir, "fresh/ai/slices/done/.gitkeep"))).toBe(true);
    expect(existsSync(join(legacy, "ai/slices"))).toBe(false);
  });

  it("init without a terminal needs --name and --stack, or --yes", { timeout: TEST_TIMEOUT }, async () => {
    for (const args of [["init", "--name", "a"], ["init", "--stack", "go"]]) {
      const run = meto(args, dir);
      expect(run.code).toBe(1);
      expect(run.stderr).toContain("meto: pass --name and --stack, or --yes");
    }
    expect(existsSync(join(dir, "CLAUDE.md"))).toBe(false);
    expect(existsSync(join(dir, "-y"))).toBe(false);
  });

  it("--version prints the package version", { timeout: TEST_TIMEOUT }, () => {
    const run = meto(["--version"], dir);
    expect(run.code).toBe(0);
    expect(run.stdout.trim()).toBe("2.1.1");
  });

  it("--help lists the three commands", { timeout: TEST_TIMEOUT }, () => {
    const run = meto(["--help"], dir);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("init");
    expect(run.stdout).toContain("status [--json]");
    expect(run.stdout).toContain("slice [count] [--prefix P]");
    expect(run.stdout).toContain("describe the work you want done");
    expect(run.stdout).not.toContain("/meto:grill");
  });

  it("an unknown command given --help is still an unknown command", { timeout: TEST_TIMEOUT }, () => {
    const run = meto(["bogus", "--help"], dir);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("unknown command: bogus");
    expect(run.stdout).toBe("");
  });

  it("doctor runs here in a 0.x project and says to migrate", { timeout: TEST_TIMEOUT }, async () => {
    await mkdir(join(dir, "ai/tasks"), { recursive: true });
    await writeFile(join(dir, "ai/tasks/tasks-todo.md"), "# Todo\n");
    const run = meto(["doctor"], dir);
    expect(run.code).toBe(1);
    expect(run.stdout).toContain("This is a meto 0.x project.");
    expect(run.stderr).toBe("");
    expect(meto(["--help"], dir).stdout).toContain("doctor");
  });

  it("--help names -y next to --yes", { timeout: TEST_TIMEOUT }, () => {
    const run = meto(["--help"], dir);
    expect(run.stdout).toContain("init [folder] [--name N] [--stack S] [--yes, -y]");
    expect(run.stdout).toContain("migrate [--check] [--yes, -y]");
  });

  it("an unknown command prints the help on stderr", { timeout: TEST_TIMEOUT }, () => {
    const run = meto(["bogus"], dir);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("unknown command: bogus");
    expect(run.stderr).toContain("status [--json]");
    expect(run.stdout).toBe("");
  });

  it("migrate --check changes nothing; after migrate --yes status runs the 2.0 status", { timeout: TEST_TIMEOUT }, async () => {
    const project = await copyFixture("meto-e2e-migrate-");
    try {
      commitAll(project.root);
      const before = await treeHash(project.root);
      const check = meto(["migrate", "--check"], project.root);
      expect(check.code).toBe(0);
      expect(check.stdout).toContain("Slices");
      expect(await treeHash(project.root)).toBe(before);

      const yes = meto(["migrate", "--yes"], project.root);
      expect(yes.code).toBe(0);
      const status = meto(["status"], project.root);
      expect(status.code).toBe(0);
      expect(status.stdout).toMatch(/^backlog \d+ \u00b7 todo \d+ \u00b7 in progress \d+ \u00b7 testing \d+ \u00b7 blocked \d+ \u00b7 done \d+/);
      expect(status.stderr).not.toContain(MIGRATE_HINT);
    } finally {
      await project.cleanup();
    }
  });

  it("gate runs the Gate commands and writes the gate file", { timeout: TEST_TIMEOUT }, async () => {
    const init = meto(["init", "--name", "demo", "--stack", "nodejs-cli", "--yes"], dir);
    expect(init.code).toBe(0);
    await writeFile(
      join(dir, "ai/workflows/definition-of-done.md"),
      '## Gate\nnode -e "process.exit(0)"\n\n## Protected paths\nai/workflows/definition-of-done.md\n',
    );
    await writeFile(join(dir, "ai/slices/slice-001.md"), "# slice-001 — First\n**Status:** testing\n\nCommits: abc1234\n");
    spawnSync("git", ["add", "-A"], { cwd: dir });
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"], { cwd: dir });
    const run = meto(["gate", "slice-001"], dir);
    expect(run.stderr).toBe("");
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("GATE: PASS");
    expect(existsSync(join(dir, "ai/rubric/slice-001-gate-1.md"))).toBe(true);
    expect(meto(["--help"], dir).stdout).toContain("gate <slice>");
  });

  it("move takes a slice from todo to in-progress", { timeout: TEST_TIMEOUT }, async () => {
    const init = meto(["init", "--name", "demo", "--stack", "nodejs-cli", "--yes"], dir);
    expect(init.code).toBe(0);
    spawnSync("git", ["config", "user.name", "t"], { cwd: dir });
    spawnSync("git", ["config", "user.email", "t@t"], { cwd: dir });
    await writeFile(join(dir, "ai/slices/slice-001.md"), "# slice-001 — First\n**Status:** todo\n\n## Body\n");
    const run = meto(["move", "slice-001", "in-progress", "--agent", "meto:developer"], dir);
    expect(run.stderr).toBe("");
    expect(run.code).toBe(0);
    const text = readFileSync(join(dir, "ai/slices/slice-001.md"), "utf8");
    expect(text).toContain("**Status:** in-progress");
    expect(text).toContain("**Agent:** meto:developer");
    expect(meto(["--help"], dir).stdout).toContain("move <slice>");
  });

  it("board, not on a TTY, prints one frame and exits 0", { timeout: TEST_TIMEOUT }, async () => {
    const init = meto(["init", "--name", "demo", "--stack", "nodejs-cli", "--yes"], dir);
    expect(init.code).toBe(0);
    await writeFile(join(dir, "ai/slices/slice-001.md"), "# slice-001 — First\n**Status:** todo\n");
    await writeFile(join(dir, "ai/slices/slice-002.md"), "# slice-002 — Second\n**Status:** backlog\n");
    const run = meto(["board"], dir);
    expect(run.stderr).toBe("");
    expect(run.code).toBe(0);
    const lines = run.stdout.split(/\r?\n/);
    expect(lines[0]).toMatch(/^ {2}meto {2}\S+.*1 ready .*1 backlog$/);
    expect(lines.filter((l) => /^ ─+ {2}─/.test(l))).toHaveLength(1);
    expect(lines.find((l) => l.includes("Ready"))).toMatch(/Ready todo +1/);
    expect(run.stdout).toContain("│  ● 001");
    expect(run.stdout).toContain("ready to build");
    expect(run.stdout).not.toContain("\u001b");
    expect(meto(["--help"], dir).stdout).toContain("board");
    expect(meto(["board", "--bogus"], dir).code).toBe(1);
  });

  it("--help lists migrate",{ timeout: TEST_TIMEOUT }, () => {
    expect(meto(["--help"], dir).stdout).toMatch(/migrate \[--check\] \[--yes, -y\]\s+Move a meto 0.x project to 2.0/);
  });
});
