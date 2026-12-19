import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runInit } from "../../src/cli/commands/init.js";
import { runMigrate } from "../../src/cli/commands/migrate.js";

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

describe("migrate", () => {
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
