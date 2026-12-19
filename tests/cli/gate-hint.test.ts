import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runInit } from "../../src/cli/commands/init.js";
import { runMigrate } from "../../src/cli/commands/migrate.js";
import { detectPackageManager } from "../../src/cli/package-manager.js";

const DOD = "ai/workflows/definition-of-done.md";
const MISSING = `${DOD} has no Gate section`;

let root: string;
let out: string;

async function put(files: Record<string, string>): Promise<void> {
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, rel)), { recursive: true });
    await writeFile(join(root, rel), text);
  }
}

const init = async (stack = "nextjs-supabase"): Promise<string> => {
  out = "";
  expect(await runInit(["--name", "x", "--stack", stack, "--yes"], root)).toBe(0);
  return out;
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "meto-hint-"));
  vi.spyOn(process.stdout, "write").mockImplementation((s) => ((out += String(s)), true));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe("init", () => {
  it("says nothing about the Gate when the definition of done it wrote has one", async () => {
    expect(await init()).not.toContain("no Gate section");
  });

  it("prints the section to add when the project's own definition of done has none", async () => {
    await put({ [DOD]: "# DoD\n", "package.json": JSON.stringify({ scripts: { lint: "eslint", test: "vitest run" } }) });
    const text = await init();
    expect(text).toContain(MISSING);
    expect(text).toContain("## Gate\nnpm run lint\nnpm test");
  });

  it("uses the project's package manager and its type check", async () => {
    await put({
      [DOD]: "# DoD\n",
      "package.json": JSON.stringify({ scripts: { lint: "eslint", test: "vitest run" } }),
      "pnpm-lock.yaml": "",
      "tsconfig.json": "{}",
    });
    expect(await init()).toContain("## Gate\npnpm exec tsc --noEmit\npnpm run lint\npnpm test");
  });

  it("keeps the test command when there is no test script, and makes adding it the first slice", async () => {
    await put({ [DOD]: "# DoD\n", "package.json": JSON.stringify({ scripts: { lint: "eslint" } }) });
    const text = await init();
    expect(text).toContain("npm run lint\nnpm test");
    expect(text).toContain("first slice");
  });

  it("does not talk about a first slice when the test script is there", async () => {
    await put({ [DOD]: "# DoD\n", "package.json": JSON.stringify({ scripts: { test: "vitest run" } }) });
    expect(await init()).not.toContain("first slice");
  });

  it("points a custom stack at its missing Gate too", async () => {
    expect(await init("custom")).toContain(MISSING);
  });
});

describe("the Gate and the permissions init writes", () => {
  for (const [lock, gate] of [
    ["pnpm-lock.yaml", "pnpm exec tsc --noEmit\npnpm run build\npnpm test"],
    ["yarn.lock", "yarn tsc --noEmit\nyarn run build\nyarn test"],
    ["package-lock.json", "npx tsc --noEmit\nnpm run build\nnpm test"],
  ]) {
    it(`agree with each other with ${lock}`, async () => {
      await put({ [lock]: "" });
      await init();
      const dod = await readFile(join(root, DOD), "utf8");
      expect(dod).toContain(`## Gate\n${gate}\n`);
      const allow: string[] = JSON.parse(await readFile(join(root, ".claude/settings.json"), "utf8")).permissions.allow;
      for (const command of gate.split("\n")) {
        const covered = allow.some((r) => r === `Bash(${command})` || (r.endsWith(" *)") && `${command} `.startsWith(r.slice(5, -2))));
        expect(covered, command).toBe(true);
      }
    });
  }
});

describe("the package manager", () => {
  it("is found from a package inside a monorepo", async () => {
    await put({ "pnpm-lock.yaml": "", ".git/HEAD": "x", "apps/web/package.json": "{}" });
    expect(await detectPackageManager(join(root, "apps/web"))).toBe("pnpm");
  });
  it("is read from the packageManager field", async () => {
    await put({ "package.json": JSON.stringify({ packageManager: "yarn@4.1.0" }) });
    expect(await detectPackageManager(root)).toBe("yarn");
  });
  it("is not taken from outside the repository", async () => {
    await put({ "pnpm-lock.yaml": "", "app/.git/HEAD": "x", "app/package.json": "{}" });
    expect(await detectPackageManager(join(root, "app"))).toBe("npm");
  });
});

describe("migrate", () => {
  it("still says the Gate is missing when there is nothing to migrate", async () => {
    await put({ "ai/slices/done/.gitkeep": "", [DOD]: "# DoD\n" });
    out = "";
    expect(await runMigrate(["--check"], root)).toBe(0);
    expect(out).toContain("Nothing to migrate.");
    expect(out).toContain(MISSING);
  });

  it("sends a project without a definition of done to init, which writes the whole file", async () => {
    await put({ "ai/tasks/tasks-todo.md": "# Todo\n" });
    out = "";
    expect(await runMigrate(["--check"], root)).toBe(0);
    expect(out).toContain(`${DOD} is missing`);
    expect(out).toContain(" init");
  });

  for (const args of [["--check"], ["--yes"]]) {
    it(`${args[0]} prints the section to add when there is no Gate, and nothing when there is one`, async () => {
      await put({ "ai/tasks/tasks-todo.md": "# Todo\n", [DOD]: "# DoD\n", "package.json": JSON.stringify({ scripts: {} }) });
      out = "";
      expect(await runMigrate(args, root)).toBe(0);
      expect(out).toContain(MISSING);
      expect(out).toContain("## Gate\nnpm test");

      await rm(join(root, "ai"), { recursive: true });
      await put({ "ai/tasks/tasks-todo.md": "# Todo\n", [DOD]: "# DoD\n\n## Gate\nnpm test\n" });
      out = "";
      expect(await runMigrate(args, root)).toBe(0);
      expect(out).not.toContain("no Gate section");
    });
  }
});
