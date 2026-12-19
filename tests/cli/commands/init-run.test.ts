import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInit } from "../../../src/cli/commands/init.js";
import { runGit } from "../../../src/cli/git.js";
import { MIGRATE_HINT } from "../../../src/cli/legacy.js";
import { INSTALL_COMMANDS } from "../../../src/cli/plugin-ref.js";

let dir: string;

let out: string[];

let err: string[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "meto-init-"));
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
  await rm(dir, { recursive: true, force: true });
});

const read = (rel: string) => readFile(join(dir, rel), "utf8");

describe("runInit", () => {
  it("initialises the folder and prints the install commands and the first step", async () => {
    const code = await runInit(["--name", "demo", "--stack", "nodejs-cli", "--yes"], dir);
    expect(code).toBe(0);
    const stdout = out.join("");
    for (const line of INSTALL_COMMANDS) expect(stdout).toContain(line);
    expect(stdout).toContain("open Claude Code in this folder and describe the work you want done");
    expect(stdout).not.toContain("/meto:grill");
    expect(await read("CLAUDE.md")).toMatch(/^# demo/);
  });

  it("says to restart Claude Code after the plugin install, and not to build by hand before that", async () => {
    await runInit(["--name", "demo", "--stack", "go", "--yes"], dir);
    const stdout = out.join("");
    expect(stdout.indexOf("Restart Claude Code now")).toBeGreaterThan(stdout.indexOf(INSTALL_COMMANDS[1]));
    expect(stdout).toContain("skips the tester");
  });

  describe("git", () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("writes everything, warns on stderr and exits 0 when git is unavailable", async () => {
      // On Windows PATH and Path are one variable: stub it once so it is restored.
      vi.stubEnv(process.platform === "win32" ? "Path" : "PATH", "");
      const code = await runInit(["--name", "demo", "--stack", "go", "--yes"], dir);
      expect(code).toBe(0);
      expect(await read("CLAUDE.md")).toMatch(/^# demo/);
      expect(existsSync(join(dir, "ai/slices/done/.gitkeep"))).toBe(true);
      expect(out.join("")).toContain("Written:");
      expect(existsSync(join(dir, ".git"))).toBe(false);
      const stderr = err.join("");
      expect(stderr).toContain("git not found");
      expect(stderr).toContain("git init");
      expect(stderr).toContain("commit");
    });

    it("prints no warning when git works, and makes a new folder a repo", async () => {
      expect(await runInit(["--name", "demo", "--stack", "go", "--yes"], dir)).toBe(0);
      expect(err.join("")).toBe("");
      expect(existsSync(join(dir, ".git"))).toBe(true);
    });

    it("prints no warning and makes no nested repo inside an existing repo", async () => {
      await runGit(["init"], dir);
      expect(await runInit(["sub", "--name", "sub", "--stack", "go", "--yes"], dir)).toBe(0);
      expect(err.join("")).toBe("");
      expect(existsSync(join(dir, "sub/.git"))).toBe(false);
    });
  });

  it("rejects an unknown stack and lists the valid ones", async () => {
    const code = await runInit(["--stack", "cobol", "--yes"], dir);
    expect(code).toBe(1);
    const stderr = err.join("");
    for (const stack of ["nextjs-supabase", "react-native", "nodejs-cli", "python-fastapi", "go", "vite-react", "flutter", "custom"]) {
      expect(stderr).toContain(stack);
    }
    expect(existsSync(join(dir, "CLAUDE.md"))).toBe(false);
  });

  it("with --yes uses the folder name and a custom stack", async () => {
    const target = join(dir, "my-app");
    const code = await runInit(["my-app", "--yes"], dir);
    expect(code).toBe(0);
    expect(await readFile(join(target, "CLAUDE.md"), "utf8")).toMatch(/^# my-app/);
    expect(existsSync(join(target, ".claude/rules/stack.md"))).toBe(false);
  });

  it("accepts -y like --yes", async () => {
    const target = join(dir, "short");
    expect(await runInit(["short", "-y"], dir)).toBe(0);
    expect(await readFile(join(target, "CLAUDE.md"), "utf8")).toMatch(/^# short/);
  });

  for (const name of ["", "   "]) {
    it(`rejects --name ${JSON.stringify(name)} and writes nothing`, async () => {
      expect(await runInit(["--name", name, "--stack", "go", "--yes"], dir)).toBe(1);
      expect(err.join("")).toContain("name cannot be empty");
      expect(await readdir(dir)).toEqual([]);
    });
  }

  it("names the extra folder argument", async () => {
    expect(await runInit(["one", "two"], dir)).toBe(1);
    const stderr = err.join("");
    expect(stderr).toContain("init takes one folder");
    expect(stderr).toContain("two");
    expect(stderr).not.toContain("unknown option");
    expect(await readdir(dir)).toEqual([]);
  });

  it("still reports a truly unknown option", async () => {
    expect(await runInit(["--bogus"], dir)).toBe(1);
    expect(err.join("")).toContain("unknown option: --bogus");
  });

  it("reports an invalid settings.json on stderr and still exits 0", async () => {
    await mkdir(join(dir, ".claude"), { recursive: true });
    await writeFile(join(dir, ".claude/settings.json"), "{ not json");
    const code = await runInit(["--name", "demo", "--stack", "go", "--yes"], dir);
    expect(code).toBe(0);
    const stderr = err.join("");
    expect(stderr).toContain(".claude/settings.json");
    expect(stderr).toContain("left unchanged");
  });

  describe("without a terminal", () => {
    const noTty = () => false;
    for (const args of [["--name", "a"], ["--stack", "go"], []]) {
      it(`refuses ${JSON.stringify(args)} without --yes and writes nothing`, async () => {
        const code = await runInit(args, dir, noTty);
        expect(code).toBe(1);
        expect(err.join("")).toBe("meto: pass --name and --stack, or --yes\n");
        expect(await readdir(dir)).toEqual([]);
      });
    }

    it("still runs with --name and --stack", async () => {
      expect(await runInit(["--name", "a", "--stack", "go"], dir, noTty)).toBe(0);
      expect(await read("CLAUDE.md")).toMatch(/^# a/);
    });

    it("still runs with --yes", async () => {
      expect(await runInit(["--yes"], dir, noTty)).toBe(0);
      expect(existsSync(join(dir, "CLAUDE.md"))).toBe(true);
    });
  });

  describe("0.x projects", () => {
    const makeLegacy = async (root: string) => {
      await mkdir(join(root, "ai/tasks"), { recursive: true });
      await writeFile(join(root, "ai/tasks/tasks-todo.md"), "# Todo\n");
    };

    it("refuses a target dir that is a 0.x project and writes nothing there", async () => {
      const legacy = join(dir, "legacy");
      await makeLegacy(legacy);
      const code = await runInit(["legacy", "--name", "x", "--stack", "go", "--yes"], dir);
      expect(code).toBe(1);
      expect(err.join("")).toBe(MIGRATE_HINT + "\n");
      expect(existsSync(join(legacy, "ai/slices"))).toBe(false);
      expect(existsSync(join(legacy, ".claude"))).toBe(false);
    });

    it("allows a new target dir from inside a 0.x project", async () => {
      const legacy = join(dir, "legacy");
      await makeLegacy(legacy);
      const code = await runInit(["../fresh", "--name", "x", "--stack", "go", "--yes"], legacy);
      expect(code).toBe(0);
      expect(existsSync(join(dir, "fresh/ai/slices/done/.gitkeep"))).toBe(true);
      expect(existsSync(join(legacy, "ai/slices"))).toBe(false);
    });
  });
});
