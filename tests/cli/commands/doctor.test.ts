import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runDoctor } from "../../../src/cli/commands/doctor.js";
import { buildSettings } from "../../../src/cli/scaffold/claude-settings.js";

let root: string;
let out: string;

const DOD = "ai/workflows/definition-of-done.md";
const gate = (...commands: string[]): string => `# DoD\n\n## Gate\n${commands.join("\n")}\n\n## Protected paths\n${DOD}\n`;

async function put(files: Record<string, string>): Promise<void> {
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, rel)), { recursive: true });
    await writeFile(join(root, rel), text);
  }
}

const scripts = (s: Record<string, string>): string => JSON.stringify({ scripts: s });

/** A project doctor has nothing to say about; each test breaks one thing. */
const healthy = (): Promise<void> =>
  put({
    "ai/slices/done/.gitkeep": "",
    "ai/rubric/tester-rubric.md": "# Rubric\n",
    [DOD]: gate("npx tsc --noEmit", "npm test"),
    "package.json": scripts({ test: "vitest run" }),
  });

async function doctor(): Promise<{ code: number; out: string }> {
  out = "";
  return { code: await runDoctor([], root), out };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "meto-doctor-"));
  vi.spyOn(process.stdout, "write").mockImplementation((s) => ((out += String(s)), true));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe("meto doctor", () => {
  it("finds nothing wrong in a healthy project and exits 0", async () => {
    await healthy();
    const r = await doctor();
    expect(r.out).toContain("no problems found");
    expect(r.code).toBe(0);
  });

  it("reports a missing Gate section with the section to paste", async () => {
    await healthy();
    await put({ [DOD]: "# DoD\n\nNothing.\n" });
    const r = await doctor();
    expect(r.code).toBe(1);
    expect(r.out).toContain("1 problem");
    expect(r.out).toContain("no Gate section");
    expect(r.out).toContain("## Gate");
    expect(r.out).toContain("npm test");
  });

  it("reports an empty Gate section and a missing definition of done the same way", async () => {
    await healthy();
    await put({ [DOD]: "# DoD\n\n## Gate\n\n## Protected paths\nx\n" });
    expect((await doctor()).out).toContain("no Gate section");
    await rm(join(root, DOD));
    expect((await doctor()).out).toContain("definition-of-done.md is missing");
  });

  it("reports a Gate with no test command", async () => {
    await healthy();
    await put({ [DOD]: gate("npx tsc --noEmit", "npm run build") });
    const r = await doctor();
    expect(r.code).toBe(1);
    expect(r.out).toContain("runs no tests");
  });

  for (const command of ["pytest", "go test ./...", "flutter test", "npx vitest run", "pnpm test", "bun test", "npm --prefix api test", "npm run test:unit"]) {
    it(`takes \`${command}\` as a test command`, async () => {
      await healthy();
      await put({ [DOD]: gate(command), "package.json": scripts({ test: "vitest run", "test:unit": "vitest run unit" }) });
      expect((await doctor()).out).not.toContain("runs no tests");
    });
  }

  it("looks inside a package script for the test command", async () => {
    await healthy();
    await put({ [DOD]: gate("npm run check"), "package.json": scripts({ check: "tsc --noEmit && vitest run" }) });
    expect((await doctor()).code).toBe(0);
  });

  it("reports a Gate command whose package script does not exist", async () => {
    await healthy();
    await put({ [DOD]: gate("npm run lint", "npm test"), "package.json": scripts({ build: "x" }) });
    const r = await doctor();
    expect(r.out).toContain("2 problems");
    expect(r.out).toContain("`npm run lint`");
    expect(r.out).toContain("`npm test`");
    expect(r.out).toContain("no such script");
  });

  it("does not guess about scripts of another folder", async () => {
    await healthy();
    await put({ [DOD]: gate("npm --prefix api test"), "package.json": scripts({}) });
    expect((await doctor()).code).toBe(0);
  });

  for (const [name, files] of [
    ["the package script", { "package.json": scripts({ test: "vitest run --passWithNoTests" }) }],
    ["the Gate command", { [DOD]: gate("npx jest --pass-with-no-tests") }],
  ] as const) {
    it(`reports a test that passes with no tests, set in ${name}`, async () => {
      await healthy();
      await put(files);
      const r = await doctor();
      expect(r.code).toBe(1);
      expect(r.out).toContain("passes when there are no tests");
    });
  }

  it("reports npm's placeholder test script as no tests", async () => {
    await healthy();
    await put({ "package.json": scripts({ test: 'echo "Error: no test specified" && exit 1' }) });
    const r = await doctor();
    expect(r.code).toBe(1);
    expect(r.out).toContain("placeholder");
  });

  it("reports a missing tester rubric and how to add it", async () => {
    await healthy();
    await rm(join(root, "ai/rubric/tester-rubric.md"));
    const r = await doctor();
    expect(r.code).toBe(1);
    expect(r.out).toContain("ai/rubric/tester-rubric.md");
    expect(r.out).toMatch(/npx meto-cli@\S+ init --yes/);
  });

  it("says what each problem means and how to fix it", async () => {
    await healthy();
    await put({ [DOD]: "# DoD\n" });
    const r = await doctor();
    expect(r.out).toContain("What it means:");
    expect(r.out).toContain("Fix:");
  });

  it("tells a 0.x project to migrate, and only that", async () => {
    await put({ "ai/tasks/tasks-todo.md": "# Todo\n" });
    const r = await doctor();
    expect(r.code).toBe(1);
    expect(r.out).toContain("1 problem");
    expect(r.out).toMatch(/npx meto-cli@\S+ migrate/);
  });

  it("tells a folder without meto to run init, and only that", async () => {
    const r = await doctor();
    expect(r.code).toBe(1);
    expect(r.out).toContain("1 problem");
    expect(r.out).toMatch(/npx meto-cli@\S+ init/);
  });

  it("says what it can't tell in a note, which is no problem", async () => {
    await healthy();
    await put({ [DOD]: "# DoD\n\n## Gate\n./ci.sh\n" });
    const r = await doctor();
    expect(r.code).toBe(0);
    expect(r.out).toContain("no problems found");
    expect(r.out).toContain("Note: ");
    expect(r.out).toContain("`./ci.sh`");
    expect(r.out).not.toContain("1.");
  });

  it("reports broad permissions, and init's own settings are not broad", async () => {
    await healthy();
    await put({ ".claude/settings.json": buildSettings("nextjs-supabase") });
    expect((await doctor()).code).toBe(0);
    await put({ ".claude/settings.json": JSON.stringify({ permissions: { allow: ["Bash(git *)"] } }) });
    const r = await doctor();
    expect(r.code).toBe(1);
    expect(r.out).toContain("`Bash(git *)`");
  });

  describe("handoffs", () => {
    const slice = (spec: string): string => `# slice-001 — T\n**Status:** todo\n**Spec:** ${spec}\n`;

    it("reports a handoff no slice names", async () => {
      await healthy();
      await put({ "ai/HANDOFF-search.md": "# Handoff\n", "ai/slices/slice-001.md": slice("ai/specs/other.md") });
      const r = await doctor();
      expect(r.code).toBe(1);
      expect(r.out).toContain("ai/HANDOFF-search.md");
      expect(r.out).toContain("/meto:slices ai/HANDOFF-search.md");
    });

    it("is quiet once an open or done slice names it", async () => {
      await healthy();
      await put({
        "ai/HANDOFF-search.md": "x",
        "ai/HANDOFF-import.md": "x",
        "ai/slices/slice-001.md": slice("`ai/HANDOFF-search.md`"),
        "ai/slices/done/slice-002.md": slice("ai/HANDOFF-import.md").replace("slice-001", "slice-002").replace("todo", "done"),
      });
      expect((await doctor()).out).toContain("no problems found");
    });

    it("does not take the session handoff or other files for one", async () => {
      await healthy();
      await put({ "ai/handoff/current.md": "x", "ai/HANDOFF-dir.md/x": "x", "ai/notes.md": "x", "ai/archive/HANDOFF-old.md": "x" });
      expect((await doctor()).code).toBe(0);
    });
  });

  it("writes nothing", async () => {
    await healthy();
    await rm(join(root, "ai/rubric/tester-rubric.md"));
    const before = (await readdir(root, { recursive: true })).sort();
    await doctor();
    expect((await readdir(root, { recursive: true })).sort()).toEqual(before);
  });

  it("refuses an unknown option", async () => {
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    expect(await runDoctor(["--fix"], root)).toBe(1);
  });
});
