import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { initProject, runInit } from "../../../src/cli/commands/init.js";
import { readStatus } from "../../../src/cli/commands/status.js";
import { runGit } from "../../../src/cli/git.js";

const TEMPLATES = fileURLToPath(new URL("../../../templates/", import.meta.url));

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

/** Every file under root as a forward-slash relative path, skipping .git. */
async function listFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => relative(root, join(e.parentPath, e.name)).replace(/\\/g, "/"))
    .filter((p) => !p.startsWith(".git/"))
    .sort();
}

const read = (rel: string) => readFile(join(dir, rel), "utf8");

describe("templates", () => {
  it("contain exactly the 2.0 skeleton", async () => {
    expect(await listFiles(TEMPLATES)).toEqual(
      [
        "CLAUDE.md",
        "gitignore",
        "ai/slices/done/.gitkeep",
        "ai/specs/.gitkeep",
        "ai/context/decisions.md",
        "ai/context/tech-stack.md",
        "ai/handoff/current.md",
        "ai/rubric/tester-rubric.md",
        "ai/rubric/tester-calibration-log.md",
        "ai/swarm/domain-map.md",
        "ai/workflows/definition-of-done.md",
        "ai/workflows/code-standards.md",
        "ai/workflows/commit-conventions.md",
      ].sort(),
    );
  });
});

describe("initProject", () => {
  it("writes the skeleton into an empty folder", async () => {
    const result = await initProject(dir, { name: "demo", stack: "nodejs-cli" }, TEMPLATES);
    for (const rel of [
      "CLAUDE.md",
      ".gitignore",
      "ai/context/decisions.md",
      "ai/workflows/code-standards.md",
      "ai/slices/done/.gitkeep",
      "ai/specs/.gitkeep",
      ".claude/settings.json",
      ".claude/rules/stack.md",
    ]) {
      expect(result.written).toContain(rel);
    }
    expect(result.skipped).toEqual([]);
    expect(await read("CLAUDE.md")).toMatch(/^# demo/);
    for (const rel of await listFiles(dir)) {
      expect(await read(rel), rel).not.toContain("{{PROJECT_NAME}}");
    }
    expect(await read("ai/rubric/tester-rubric.md")).toContain("{{SLICE_ID}}");
    const rubricLines = (await read("ai/rubric/tester-rubric.md")).split(/\r?\n/);
    expect(rubricLines[0]).toBe("Result: {{RESULT}}");
    expect(rubricLines).toContain("## Summary");
    expect(rubricLines.indexOf("## Summary")).toBeLessThan(rubricLines.findIndex((l) => l.startsWith("# Tester Rubric")));
    expect(rubricLines).not.toContain("## Verification Commands Run");
    expect(await read("ai/specs/.gitkeep")).toBe("");
    expect(result.settings).toBe("created");
    expect(JSON.parse(await read(".claude/settings.json")).enabledPlugins).toEqual({ "meto@meto": true });

    expect(existsSync(join(dir, ".git"))).toBe(true);
    expect(await runGit(["rev-parse", "--is-inside-work-tree"], dir)).toBe("true");
    await expect(runGit(["rev-parse", "--verify", "HEAD"], dir)).rejects.toThrow();
  });

  it("writes a Gate section and protected paths into a new definition of done", async () => {
    await initProject(dir, { name: "demo", stack: "nodejs-cli" }, TEMPLATES);
    const lines = (await read("ai/workflows/definition-of-done.md")).split(/\r?\n/);
    expect(lines).toContain("## Gate");
    expect(lines).toContain("npm test");
    expect(lines).toContain("## Protected paths");
    expect(lines).toContain("ai/workflows/definition-of-done.md");
  });

  it("never overwrites an existing definition of done", async () => {
    await mkdir(join(dir, "ai/workflows"), { recursive: true });
    const mine = Buffer.from("# Mine\n");
    await writeFile(join(dir, "ai/workflows/definition-of-done.md"), mine);
    const result = await initProject(dir, { name: "demo", stack: "nodejs-cli" }, TEMPLATES);
    expect(await readFile(join(dir, "ai/workflows/definition-of-done.md"))).toEqual(mine);
    expect(result.skipped).toContain("ai/workflows/definition-of-done.md");
  });

  it("creates a missing target folder", async () => {
    const target = join(dir, "nested", "app");
    const result = await initProject(target, { name: "app", stack: "go" }, TEMPLATES);
    expect(result.written).toContain("CLAUDE.md");
    expect(await readFile(join(target, "CLAUDE.md"), "utf8")).toMatch(/^# app/);
  });

  it("leaves existing files byte-for-byte unchanged and lists them as skipped", async () => {
    await mkdir(join(dir, "ai/context"), { recursive: true });
    const claude = Buffer.from("# Mine\r\n\r\nkeep me\r\n");
    const decisions = Buffer.from("## D001 — mine\n");
    await writeFile(join(dir, "CLAUDE.md"), claude);
    await writeFile(join(dir, "ai/context/decisions.md"), decisions);

    const result = await initProject(dir, { name: "demo", stack: "nodejs-cli" }, TEMPLATES);

    expect(await readFile(join(dir, "CLAUDE.md"))).toEqual(claude);
    expect(await readFile(join(dir, "ai/context/decisions.md"))).toEqual(decisions);
    expect(result.skipped).toEqual(expect.arrayContaining(["CLAUDE.md", "ai/context/decisions.md"]));
    expect(result.written).not.toContain("CLAUDE.md");
    expect(result.written).toContain("ai/context/tech-stack.md");
  });

  it("merges an existing valid settings.json and keeps its keys", async () => {
    await mkdir(join(dir, ".claude"), { recursive: true });
    await writeFile(join(dir, ".claude/settings.json"), JSON.stringify({ model: "opus", env: { FOO: "1" } }));

    const result = await initProject(dir, { name: "demo", stack: "nodejs-cli" }, TEMPLATES);

    expect(result.settings).toBe("merged");
    expect(result.written).toContain(".claude/settings.json");
    const settings = JSON.parse(await read(".claude/settings.json"));
    expect(settings.model).toBe("opus");
    expect(settings.env).toEqual({ FOO: "1" });
    expect(settings.enabledPlugins["meto@meto"]).toBe(true);
  });

  it("leaves an invalid settings.json unchanged and writes everything else", async () => {
    await mkdir(join(dir, ".claude"), { recursive: true });
    await writeFile(join(dir, ".claude/settings.json"), "{ not json");

    const result = await initProject(dir, { name: "demo", stack: "nodejs-cli" }, TEMPLATES);

    expect(result.settings).toBe("invalid");
    expect(await read(".claude/settings.json")).toBe("{ not json");
    expect(result.invalid).toEqual([".claude/settings.json"]);
    expect(result.skipped).not.toContain(".claude/settings.json");
    expect(result.written).not.toContain(".claude/settings.json");
    expect(result.written).toContain(".claude/rules/stack.md");
    expect(result.written).toHaveLength((await listFiles(TEMPLATES)).length + 1);
  });

  it("leaves settings.json byte-identical on a second init, also when reformatted", async () => {
    await initProject(dir, { name: "demo", stack: "nodejs-cli" }, TEMPLATES);
    const reformatted = JSON.stringify(JSON.parse(await read(".claude/settings.json")), null, 4);
    await writeFile(join(dir, ".claude/settings.json"), reformatted);

    const result = await initProject(dir, { name: "demo", stack: "nodejs-cli" }, TEMPLATES);

    expect(result.settings).toBe("unchanged");
    expect(result.written).not.toContain(".claude/settings.json");
    expect(await read(".claude/settings.json")).toBe(reformatted);
  });

  for (const [label, bad, key] of [
    ["permissions.allow a string", { permissions: { allow: "Read" } }, "permissions.allow"],
    ["enabledPlugins an array", { enabledPlugins: [] }, "enabledPlugins"],
  ] as const) {
    it(`reports settings.json invalid with ${label} and leaves it alone`, async () => {
      await mkdir(join(dir, ".claude"), { recursive: true });
      const text = JSON.stringify(bad);
      await writeFile(join(dir, ".claude/settings.json"), text);

      const code = await runInit(["--name", "demo", "--stack", "go", "--yes"], dir);

      expect(code).toBe(0);
      expect(await read(".claude/settings.json")).toBe(text);
      expect(err.join("")).toContain(key);
      const stdout = out.join("");
      expect(stdout).toContain("Invalid (left unchanged):");
      expect(stdout.split("Skipped (already there):")[1] ?? "").not.toContain(".claude/settings.json");
    });
  }

  it("writes no stack rules for a custom stack", async () => {
    const result = await initProject(dir, { name: "demo", stack: "custom", customStack: "Elixir + Phoenix" }, TEMPLATES);
    expect(result.written).not.toContain(".claude/rules/stack.md");
    expect(result.skipped).not.toContain(".claude/rules/stack.md");
    expect(existsSync(join(dir, ".claude/rules/stack.md"))).toBe(false);
    expect(await read("CLAUDE.md")).toContain("Elixir + Phoenix");
  });

  it("writes CLAUDE.md with one Stack heading for a preset stack", async () => {
    await initProject(dir, { name: "demo", stack: "nodejs-cli" }, TEMPLATES);
    const claude = await read("CLAUDE.md");
    expect(claude.split(/\r?\n/).filter((l) => l.startsWith("## Stack"))).toEqual(["## Stack Overview"]);
    expect(claude).not.toMatch(/^## Stack\s*$/m);
    const techStack = await read("ai/context/tech-stack.md");
    expect(techStack).toContain("## Stack Overview");
    expect(techStack).toContain("Key Decisions");
  });

  it("writes CLAUDE.md with Custom Stack and no bare Stack heading for a custom stack", async () => {
    await initProject(dir, { name: "demo", stack: "custom", customStack: "Elixir + Phoenix" }, TEMPLATES);
    const claude = await read("CLAUDE.md");
    expect(claude).toContain("## Custom Stack");
    expect(claude).not.toMatch(/^## Stack\s*$/m);
  });

  it("writes no 0.x board, agent, swarm-awareness or agent-teams references", async () => {
    await initProject(dir, { name: "demo", stack: "nextjs-supabase" }, TEMPLATES);
    for (const rel of await listFiles(dir)) {
      const text = await read(rel);
      for (const banned of ["CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS", "tasks-todo", "@meto-", "SWARM_AWARENESS"]) {
        expect(text, `${rel} contains ${banned}`).not.toContain(banned);
      }
    }
  });

  it("never tells agents to wait for the user", async () => {
    await initProject(dir, { name: "demo", stack: "nextjs-supabase" }, TEMPLATES);
    for (const rel of await listFiles(dir)) {
      const text = (await read(rel)).toLowerCase();
      for (const banned of ["wait for user", "pauses", "only after user confirmation"]) {
        expect(text, `${rel} contains ${banned}`).not.toContain(banned);
      }
    }
  });

  it("leaves a fresh project with no epics and no problems in status", async () => {
    await initProject(dir, { name: "demo", stack: "nodejs-cli" }, TEMPLATES);
    const status = await readStatus(dir);
    expect(status.epics).toEqual([]);
    expect(status.problems).toEqual([]);
  });

  it("domain map says /meto:slices fills in the epics, and epic-less slices run one at a time", async () => {
    await initProject(dir, { name: "demo", stack: "nodejs-cli" }, TEMPLATES);
    const map = await read("ai/swarm/domain-map.md");
    const section = map.split(/\r?\n## /).find((s) => s.startsWith("Epic Domains")) ?? "";
    expect(section).toContain("/meto:slices");
    expect(section).toContain("one at a time");
    expect(section).not.toContain("once the epics are confirmed");
  });

  it("lists an epic-less todo slice as ready on a fresh project", async () => {
    await initProject(dir, { name: "demo", stack: "nodejs-cli" }, TEMPLATES);
    await writeFile(
      join(dir, "ai", "slices", "Demo_Slice-0001.md"),
      "# Demo_Slice-0001 — Thing\n**Status:** todo\n**Size:** XS | **Model:** sonnet\n**Blocked by:** None\n\n## What to build\nx\n",
    );
    const status = await readStatus(dir);
    expect(status.problems).toEqual([]);
    expect(status.epics).toEqual([]);
    expect(JSON.stringify(status)).toContain("Demo_Slice-0001");
  });

  it("does not run git init inside an existing work tree", async () => {
    await runGit(["init"], dir);
    const target = join(dir, "sub");
    await initProject(target, { name: "sub", stack: "go" }, TEMPLATES);
    expect(existsSync(join(target, ".git"))).toBe(false);
  });
});
