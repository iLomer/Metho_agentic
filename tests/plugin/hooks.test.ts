import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const HOOKS = join(ROOT, "plugin", "hooks");
const HEADING = "Handoff from the previous session (ai/handoff/current.md):";
const POINTER = "… (cut to fit the session start; the rest is in ai/handoff/current.md: read it before acting on the handoff)";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "meto-hooks-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Runs a hook. The machine's own METO_POLICY is left out unless `policy` names one. */
function run(script: string, projectDir = dir, policy?: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_PROJECT_DIR: projectDir };
  delete env.METO_POLICY;
  if (policy !== undefined) env.METO_POLICY = policy;
  const r = spawnSync(process.execPath, [join(HOOKS, script)], { env, encoding: "utf8" });
  return { status: r.status, stdout: r.stdout };
}

function project(handoff?: string | Buffer) {
  mkdirSync(join(dir, "ai", "slices"), { recursive: true });
  if (handoff !== undefined) {
    mkdirSync(join(dir, "ai", "handoff"), { recursive: true });
    writeFileSync(join(dir, "ai", "handoff", "current.md"), handoff);
  }
}

describe("session-start", () => {
  it("prints the primer and then the handoff", () => {
    project("Last time: finished slice A.\n");
    const { status, stdout } = run("session-start.mjs");
    expect(status).toBe(0);
    expect(stdout.startsWith("meto 2.0 project.")).toBe(true);
    for (const s of [
      "ai/slices/", "ai/context/decisions.md", "ai/context/glossary.md", ".claude/agent-memory/",
      "/meto:grill", "/meto:spec", "/meto:slices", "/meto:cook", "/meto:pr", "/meto:retro", "meto status",
      "meto:developer", "meto:tester", "meto:epic", "overwrite ai/handoff/current.md",
    ]) expect(stdout, s).toContain(s);
    const at = stdout.indexOf(HEADING);
    expect(at).toBeGreaterThan(0);
    expect(stdout.slice(at + HEADING.length)).toContain("Last time: finished slice A.");
    expect(stdout.slice(0, at).trimEnd().split("\n").length).toBeLessThanOrEqual(25);
  });

  it("the primer tells Claude to pick the path for new work", () => {
    project();
    const { stdout } = run("session-start.mjs");
    expect(stdout).toContain("- New work: pick the path yourself and say it in one line.");
    expect(stdout).toContain("Open questions: start meto:grill");
  });

  it("the primer sends a handoff file to meto:slices", () => {
    project();
    expect(run("session-start.mjs").stdout).toMatch(/^- .*ai\/HANDOFF-\*\.md.*meto:slices/m);
  });

  it("the primer says to run the retro once when a spec or epic is done", () => {
    project();
    expect(run("session-start.mjs").stdout).toMatch(/^- .*last slice of a spec or epic.*meto:retro once/m);
  });

  const READER_LINE = /^- .*`meto read`.*draft.*not for a file you will edit/m;

  function policy(body: string): string {
    const file = join(dir, "policy.md");
    writeFileSync(file, body);
    return file;
  }

  it("tells Claude to hand long reading to `meto read` when the policy has a reader", () => {
    project();
    expect(run("session-start.mjs", dir, policy("## meto\n- reader: some-tool {task}\n")).stdout).toMatch(READER_LINE);
  });

  it("says nothing of `meto read` without a reader or a policy", () => {
    project();
    expect(run("session-start.mjs").stdout).not.toContain("meto read");
    expect(run("session-start.mjs", dir, policy("## meto\n- read-log: x\n")).stdout).not.toContain("meto read");
    expect(run("session-start.mjs", dir, join(dir, "missing.md")).stdout).not.toContain("meto read");
  });

  it("leaves the handoff at least 600 bytes with a reader set", () => {
    project("x".repeat(580) + "\nEND\n");
    const out = run("session-start.mjs", dir, policy("## meto\n- reader: some-tool {task}\n")).stdout;
    expect(out).toMatch(READER_LINE);
    expect(out).toContain("END");
  });

  it("leaves the handoff at least 600 bytes", () => {
    project("x".repeat(580) + "\nEND\n");
    expect(run("session-start.mjs").stdout).toContain("END");
  });

  it("prints nothing outside a meto 2 project", () => {
    const { status, stdout } = run("session-start.mjs");
    expect(status).toBe(0);
    expect(stdout).toBe("");
  });

  it("prints the primer only without a handoff file", () => {
    project();
    const { status, stdout } = run("session-start.mjs");
    expect(status).toBe(0);
    expect(stdout).toContain("meto status");
    expect(stdout).not.toContain(HEADING);
  });

  it("prints the primer only for an empty or whitespace handoff", () => {
    project("  \r\n\t\n");
    const { stdout } = run("session-start.mjs");
    expect(stdout).toContain("meto status");
    expect(stdout).not.toContain(HEADING);
  });

  it("strips a BOM and normalises CRLF", () => {
    project("\uFEFFline one\r\nline two\r\n");
    const { stdout } = run("session-start.mjs");
    expect(stdout).not.toContain("\uFEFF");
    expect(stdout).not.toContain("\r");
    expect(stdout).toContain(`${HEADING}\nline one\nline two`);
  });

  const fileLines = Array.from({ length: 300 }, (_, i) => `- line ${i + 1}: ${"x".repeat(40)}`);

  it("keeps the whole output within 1900 bytes for a 15 KB handoff", () => {
    project(fileLines.join("\n") + "\n");
    const { stdout } = run("session-start.mjs");
    expect(Buffer.byteLength(stdout, "utf8")).toBeLessThanOrEqual(1900);
  });

  it("cuts the handoff at a line boundary and ends with the pointer line", () => {
    project(fileLines.join("\n") + "\n");
    const { stdout } = run("session-start.mjs");
    expect(stdout.trimEnd().endsWith(POINTER)).toBe(true);
    const printed = stdout.slice(stdout.indexOf(HEADING) + HEADING.length + 1).trimEnd().split("\n");
    expect(printed.pop()).toBe(POINTER);
    expect(printed.length).toBeGreaterThan(0);
    printed.forEach((l, i) => expect(l).toBe(fileLines[i]));
  });

  it("prints a short handoff whole, with no pointer line", () => {
    project(fileLines.slice(0, 5).join("\n") + "\n");
    const { stdout } = run("session-start.mjs");
    expect(stdout).not.toContain(POINTER);
    expect(stdout).toContain(fileLines[4]);
  });

  it("cuts a first line longer than the budget without splitting a character", () => {
    project("ț".repeat(3000) + "\n");
    const { stdout } = run("session-start.mjs");
    expect(Buffer.byteLength(stdout, "utf8")).toBeLessThanOrEqual(1900);
    expect(stdout).not.toContain("\uFFFD");
    expect(stdout.trimEnd().endsWith(POINTER)).toBe(true);
  });

  it("keeps the primer when the handoff cannot be read", () => {
    project();
    mkdirSync(join(dir, "ai", "handoff", "current.md"), { recursive: true });
    const { status, stdout } = run("session-start.mjs");
    expect(status).toBe(0);
    expect(stdout).toContain("meto status");
    expect(stdout).not.toContain(HEADING);
  });

  it("prints nothing and exits 0 when the project path is a file", () => {
    const file = join(dir, "not-a-folder");
    writeFileSync(file, "x");
    const { status, stdout } = run("session-start.mjs", file);
    expect(status).toBe(0);
    expect(stdout).toBe("");
  });

  it("falls back to the working directory without CLAUDE_PROJECT_DIR", () => {
    project();
    const env = { ...process.env };
    delete env.CLAUDE_PROJECT_DIR;
    const r = spawnSync(process.execPath, [join(HOOKS, "session-start.mjs")], { env, cwd: dir, encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("meto 2.0 project.");
  });
});

describe("pre-compact", () => {
  it("prints the keep list", () => {
    const { status, stdout } = run("pre-compact.mjs");
    expect(status).toBe(0);
    expect(stdout.trimEnd()).toBe(
      "Keep in the summary: the active slice ID and its Status, acceptance criteria not yet met, files changed but not committed, and decisions not yet written to ai/context/decisions.md.",
    );
  });
});

describe("hooks.json", () => {
  const cfg = JSON.parse(readFileSync(join(HOOKS, "hooks.json"), "utf8")) as {
    hooks: Record<string, { matcher?: string; hooks: { type: string; command: string }[] }[]>;
  };
  it("wires SessionStart", () => {
    expect(cfg.hooks.SessionStart).toEqual([
      {
        matcher: "startup|clear|compact",
        hooks: [{ type: "command", command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/session-start.mjs"' }],
      },
    ]);
  });
  it("wires PreCompact", () => {
    expect(cfg.hooks.PreCompact).toHaveLength(1);
    expect(cfg.hooks.PreCompact[0].hooks).toEqual([
      { type: "command", command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/pre-compact.mjs"' },
    ]);
  });
  it("wires the read guard on Read and Bash", () => {
    expect(cfg.hooks.PreToolUse).toEqual([
      {
        matcher: "Read|Bash",
        hooks: [{ type: "command", command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/read-guard.mjs"' }],
      },
    ]);
  });
});
