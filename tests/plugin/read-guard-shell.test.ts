// Round 3 of the read guard: the shell shapes the tester found in round 2.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HOOK = fileURLToPath(new URL("../../plugin/hooks/read-guard.mjs", import.meta.url));

let dir: string;
let fwd: string;
let session: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "meto-guard-sh-"));
  fwd = dir.replace(/\\/g, "/");
  session = `test-${randomUUID()}`;
  writeFileSync(join(dir, "policy.md"), "## meto\n- reader: my-reader {task}\n- reader-min-lines: 100\n");
  writeFileSync(join(dir, "build.log"), "x\n".repeat(500));
  writeFileSync(join(dir, "short.log"), "x\n".repeat(3));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(join(tmpdir(), "meto-read-guard", `${session}.json`), { force: true });
});

function denied(command: string): boolean {
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ session_id: session, tool_name: "Bash", tool_input: { command }, cwd: dir }),
    env: { ...process.env, METO_POLICY: join(dir, "policy.md"), CLAUDE_PROJECT_DIR: dir },
    encoding: "utf8",
    timeout: 20_000,
  });
  expect(r.status).toBe(0);
  return r.stdout.includes('"deny"');
}

describe("commands that print no whole log pass", () => {
  it.each([
    "gh run view 123 --log &> ci.log",
    "cat build.log &> /dev/null",
    "cat build.log &>> all.txt",
    "git commit -F - <<'EOF'\nfix: the line\n\ngh run view --log is too long now\nEOF",
    "cat > ci.sh <<'EOF'\ngh run view \"$1\" --log\nEOF",
    "cat > README.md <<'EOF'\n```\ncat logs/server.log\ncat build.log\n```\nEOF",
    "cat <<EOF\ncat build.log\nEOF",
    "git commit -m @'\ndon't\ngh run view 1 --log\n'@",
    'git commit -m "fix: the \\" char; cat build.log works"',
    "echo done # ; cat build.log",
    "cat build.log | grep error",
    "gh run view 1 --log | tee ci.log > /dev/null",
    "gh run view 123 --log >& ci.log",
    "cat build.log >& /dev/null",
    "gh run view --log-failed --job=$(cat job.txt) | tail -80",
    "gh run view --log $(gh run list --limit 1 --json databaseId -q '.[0].databaseId') | tail -50",
    "(cd . && cat build.log) | tail -20",
    "if true; then cat build.log; fi | tail -20",
    'git commit -m "$(cat <<\'EOF\'\nfix: a 27" screen\n\ngh run view 1 --log\ncat build.log\nEOF\n)"',
  ])("%j", (command) => {
    expect(denied(command)).toBe(false);
  });
});

describe("whole long logs are caught", () => {
  it.each([
    "cat short.log build.log",
    "cat short.log; cat build.log",
    "cat short.log && cat build.log",
    "(cat build.log)",
    "if true; then cat build.log; fi",
    "cat build.log >&2",
    "cat build.log 2>&1",
    "gh run view 1 --log | tee ci.log",
    "cat build.log | cat",
    "gh -R o/r run view 1 --log",
    "GH_PAGER= gh run view 1 --log",
    "cd sub\\ dir && cat ../build.log",
  ])("%j", (command) => {
    expect(denied(command)).toBe(true);
  });

  it("finds a path with an escaped space", () => {
    writeFileSync(join(dir, "my build.log"), "x\n".repeat(500));
    expect(denied("cat my\\ build.log")).toBe(true);
  });

  it("counts the lines of a UTF-16 log", () => {
    const text = Buffer.from("x\r\n".repeat(500), "utf16le");
    writeFileSync(join(dir, "ps.log"), Buffer.concat([Buffer.from([0xff, 0xfe]), text]));
    expect(denied(`cat "${fwd}/ps.log"`)).toBe(true);
  });
});
