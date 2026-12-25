import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readPolicy } from "../../src/cli/policy.js";

const HOOK = fileURLToPath(new URL("../../plugin/hooks/read-guard.mjs", import.meta.url));

let dir: string;
let session: string;
let readLog: string;
let policyFile: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "meto-guard-"));
  session = `test-${randomUUID()}`;
  readLog = join(dir, "logs-out", "reads.jsonl");
  policyFile = join(dir, "policy.md");
  writePolicy(["## meto", "- reader: my-reader {task}", "- reader-min-lines: 5", `- read-log: ${readLog}`]);
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(join(tmpdir(), "meto-read-guard", `${session}.json`), { force: true });
});

function writePolicy(lines: string[]): void {
  writeFileSync(policyFile, lines.join("\n"));
}

function file(name: string, lines: number): string {
  const path = join(dir, name);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, Array.from({ length: lines }, (_, i) => `line ${i + 1}`).join("\n") + "\n");
  // Forward slashes: in bash an unquoted backslash is an escape.
  return path.replace(/\\/g, "/");
}

function guard(input: unknown, env: Record<string, string | undefined> = { METO_POLICY: policyFile }) {
  const full = { ...process.env, CLAUDE_PROJECT_DIR: dir, ...env };
  for (const k of Object.keys(full)) if (full[k] === undefined) delete full[k];
  const r = spawnSync(process.execPath, [HOOK], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    env: full,
    encoding: "utf8",
    timeout: 20_000,
  });
  const denied = r.stdout.includes('"deny"');
  const reason = denied ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason : "";
  return { status: r.status, stdout: r.stdout, denied, reason };
}

const read = (file_path: string, extra: Record<string, unknown> = {}) => ({
  session_id: session,
  hook_event_name: "PreToolUse",
  tool_name: "Read",
  tool_input: { file_path, ...extra },
  cwd: dir,
});
const bash = (command: string) => ({
  session_id: session,
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  tool_input: { command },
  cwd: dir,
});

function events(): { project: string; kind: string; lines: number | null; ts: string }[] {
  if (!existsSync(readLog)) return [];
  return readFileSync(readLog, "utf8").trim().split("\n").map((l) => JSON.parse(l));
}

describe("read-guard without a reader", () => {
  it("allows everything and writes nothing when METO_POLICY is unset", () => {
    const log = file("build.log", 50);
    const r = guard(read(log), { METO_POLICY: undefined });
    expect(r).toMatchObject({ status: 0, stdout: "" });
    expect(existsSync(readLog)).toBe(false);
  });

  it("allows everything when the policy has no reader", () => {
    writePolicy(["## meto", "- reader-min-lines: 5", `- read-log: ${readLog}`]);
    const r = guard(read(file("build.log", 50)));
    expect(r).toMatchObject({ status: 0, stdout: "" });
    expect(existsSync(readLog)).toBe(false);
  });
});

describe("read-guard on Read", () => {
  it("reads a policy file that starts with a byte-order mark", () => {
    writePolicy(["\uFEFF## meto", "- reader: my-reader {task}", "- reader-min-lines: 5"]);
    expect(guard(read(file("build.log", 6))).denied).toBe(true);
  });

  it("soft-blocks the first read of a long log and lets the second through", () => {
    const log = file("build.log", 6);
    const first = guard(read(log));
    expect(first.status).toBe(0);
    expect(first.denied).toBe(true);
    expect(first.reason).toContain("meto read");
    expect(first.reason).toContain("again");
    const second = guard(read(log));
    expect(second).toMatchObject({ status: 0, stdout: "", denied: false });
    expect(events().map((e) => e.kind)).toEqual(["blocked", "read-after-block"]);
    expect(events()[0]).toMatchObject({ project: basename(dir), lines: 6 });
  });

  it("treats a file under a logs folder as a log", () => {
    expect(guard(read(file("logs/output.txt", 6))).denied).toBe(true);
  });

  it("lets a short log through and logs nothing", () => {
    expect(guard(read(file("build.log", 5)))).toMatchObject({ status: 0, stdout: "" });
    expect(events()).toEqual([]);
  });

  it("lets a part of a long log through when limit is within the size", () => {
    expect(guard(read(file("build.log", 50), { offset: 10, limit: 5 })).denied).toBe(false);
  });

  it("lets a long file that is not a log through and counts it", () => {
    expect(guard(read(file("src/notes.md", 6)))).toMatchObject({ status: 0, stdout: "" });
    expect(events()).toEqual([expect.objectContaining({ kind: "long-read", lines: 6 })]);
  });

  it("keeps sessions apart", () => {
    const log = file("build.log", 6);
    expect(guard(read(log)).denied).toBe(true);
    const other = { ...read(log), session_id: `${session}-b` };
    try {
      expect(guard(other).denied).toBe(true);
    } finally {
      rmSync(join(tmpdir(), "meto-read-guard", `${session}-b.json`), { force: true });
    }
  });

  it("reads the limit from the meto section only, as readPolicy does", async () => {
    writePolicy(["- reader-min-lines: 100", "## meto", "- `reader: my-reader {task}`", "* reader-min-lines: 5", "## Other", "- reader-min-lines: 200"]);
    expect((await readPolicy({ METO_POLICY: policyFile })).readerMinLines).toBe(5);
    expect(guard(read(file("build.log", 6))).denied).toBe(true);
  });
});

describe("read-guard on Bash", () => {
  it.each([
    (p: string) => `cat ${p}`,
    (p: string) => `type "${p}"`,
    (p: string) => `Get-Content ${p}`,
  ])("soft-blocks printing a whole long log (%#)", (cmd) => {
    const log = file("test.log", 6);
    expect(guard(bash(cmd(log))).denied).toBe(true);
    expect(guard(bash(cmd(log))).denied).toBe(false);
  });

  it("finds a relative log path from the working directory", () => {
    file("test.log", 6);
    expect(guard(bash("cat test.log")).denied).toBe(true);
  });

  it("lets a log through when only its head or tail is printed", () => {
    const log = file("test.log", 50);
    expect(guard(bash(`cat ${log} | tail -n 20`)).denied).toBe(false);
    expect(guard(bash(`Get-Content ${log} -Tail 20`)).denied).toBe(false);
  });

  it("soft-blocks a whole CI log once", () => {
    expect(guard(bash("gh run view 123 --log-failed")).denied).toBe(true);
    expect(guard(bash("gh run view 123 --log-failed")).denied).toBe(false);
    expect(guard(bash("gh run view 123 --log")).denied).toBe(true);
    expect(events().map((e) => e.kind)).toEqual(["blocked", "read-after-block", "blocked"]);
  });

  it("leaves other commands alone", () => {
    file("test.log", 6);
    for (const cmd of ["npm test", "git log", "gh run view 123", "cat short.txt", "grep error test.log"]) {
      expect(guard(bash(cmd))).toMatchObject({ status: 0, stdout: "" });
    }
    expect(events()).toEqual([]);
  });
});

describe("read-guard, round 2", () => {
  it.each([
    (p: string) => `cat ${p} > copy.txt`,
    () => "gh run view 123 --log > ci.log",
    () => "gh run view 123 --log-failed | Out-File ci.log",
    (p: string) => `Get-Content ${p} | Set-Content copy.txt`,
    () => 'git commit -m "gh run view --log docs"',
    () => "echo 'cat build.log'",
  ])("lets a command through that prints no log (%#)", (cmd) => {
    const log = file("build.log", 6);
    expect(guard(bash(cmd(log))).denied).toBe(false);
    expect(events()).toEqual([]);
  });

  it.each([
    (p: string) => `cat -n ${p}`,
    (p: string) => `cat ${p.replace("build.log", "notes.md")} ${p}`,
    (p: string) => `cd ${p.replace("/build.log", "")} && cat build.log`,
    (p: string) => `Get-Content -Path "${p}" -Encoding utf8`,
  ])("soft-blocks a whole log with options or other files around it (%#)", (cmd) => {
    file("notes.md", 2);
    const log = file("build.log", 6);
    expect(guard(bash(cmd(log))).denied).toBe(true);
  });

  it("finds a Git Bash path on Windows", () => {
    const log = file("build.log", 6);
    const unix = log.replace(/^([A-Za-z]):/, (_, d: string) => "/" + d.toLowerCase()).replace(/\\/g, "/");
    expect(guard(bash(`cat "${unix}"`)).denied).toBe(process.platform === "win32" || unix === log);
  });

  it("counts only the lines a Read with an offset gets", () => {
    const log = file("build.log", 50);
    expect(guard(read(log, { offset: 46 })).denied).toBe(false);
    expect(guard(read(log, { offset: 10, limit: 100 })).denied).toBe(true);
  });

  it("does not count a binary file", () => {
    const png = join(dir, "image.png");
    writeFileSync(png, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]), Buffer.alloc(100, 10)]));
    expect(guard(read(png))).toMatchObject({ status: 0, stdout: "" });
    expect(events()).toEqual([]);
  });

  it("allows, and remembers nothing, without a session id", () => {
    const log = file("build.log", 6);
    const input = { ...read(log), session_id: undefined };
    rmSync(join(tmpdir(), "meto-read-guard", "none.json"), { force: true });
    expect(guard(input).denied).toBe(false);
    expect(existsSync(join(tmpdir(), "meto-read-guard", "none.json"))).toBe(false);
  });

  it("keeps no file path in its session state", () => {
    const log = file("build.log", 6);
    guard(read(log));
    const state = readFileSync(join(tmpdir(), "meto-read-guard", `${session}.json`), "utf8");
    expect(state).not.toContain("build.log");
  });

  it.each([
    [["## meto", "- reader: r", "- reader:", "- reader-min-lines: 5"]],
    [["## meto", "- reader: r", "- reader-min-lines: 5", "- reader-min-lines:"]],
  ])("agrees with readPolicy on a bare key (%#)", async (lines) => {
    writePolicy(lines);
    const policy = await readPolicy({ METO_POLICY: policyFile });
    const blocked = guard(read(file("build.log", 6))).denied;
    expect(blocked).toBe(Boolean(policy.reader) && policy.readerMinLines < 6);
  });
});

describe("read-guard never gets in the way", () => {
  it("allows on bad JSON", () => {
    expect(guard("not json")).toMatchObject({ status: 0, stdout: "" });
  });

  it("allows when the policy cannot be read", () => {
    expect(guard(read(file("build.log", 50)), { METO_POLICY: join(dir, "missing.md") })).toMatchObject({ status: 0, stdout: "" });
  });

  it("still guards when the read log cannot be written", () => {
    writeFileSync(join(dir, "blocker"), "a file, not a folder");
    writePolicy(["## meto", "- reader: my-reader {task}", "- reader-min-lines: 5", `- read-log: ${join(dir, "blocker", "reads.jsonl")}`]);
    const r = guard(read(file("build.log", 6)));
    expect(r.status).toBe(0);
    expect(r.denied).toBe(true);
  });

  it("allows a missing file", () => {
    expect(guard(read(join(dir, "nope.log")))).toMatchObject({ status: 0, stdout: "" });
  });
});
