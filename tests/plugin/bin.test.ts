import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Like tests/cli/e2e.test.ts, the METO_CLI cases run the built CLI: `npm run build` first.
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SH_SHIM = join(ROOT, "plugin", "bin", "meto");
const CMD_SHIM = join(ROOT, "plugin", "bin", "meto.cmd");
const CLI = join(ROOT, "dist", "cli", "index.js").replace(/\\/g, "/");
const MISSING = join(ROOT, "dist", "cli", "no-such-file.js").replace(/\\/g, "/");
const FOLDER = join(ROOT, "dist", "cli").replace(/\\/g, "/");
const VERSION = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string }).version;
const TIMEOUT = 30_000;

const hasSh = spawnSync("sh", ["-c", "exit 0"]).status === 0;
const isWindows = process.platform === "win32";

const SYSTEM32 = join(process.env.SystemRoot ?? "C:/Windows", "System32");

/** process.env without METO_CLI (and PATH when `path` is given), keys compared case-insensitively as Windows does. */
function envWith(metoCli: string | undefined, path?: string): NodeJS.ProcessEnv {
  const drop = path === undefined ? ["meto_cli"] : ["meto_cli", "path"];
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!drop.includes(k.toLowerCase())) env[k] = v;
  if (metoCli !== undefined) env.METO_CLI = metoCli;
  if (path !== undefined) env.PATH = path;
  return env;
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv) {
  const r = spawnSync(command, args, { encoding: "utf8", env, timeout: TIMEOUT });
  if (r.error) throw r.error;
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

const runSh = (metoCli: string) => run("sh", [SH_SHIM, "--version"], envWith(metoCli));
const runCmd = (metoCli: string) => run("cmd.exe", ["/d", "/c", CMD_SHIM, "--version"], envWith(metoCli));
/** The sh shim with PATH pointing nowhere: sh resolves its own path first, then runs the shim without PATH. */
const runShNoPath = (metoCli: string | undefined) =>
  run("sh", ["-c", 'SH=$(command -v sh); PATH=/meto-test-no-such-dir exec "$SH" "$0" --version', SH_SHIM], envWith(metoCli));
/** The cmd shim with only System32 on PATH, where node and npx are not. */
const runCmdNoPath = (metoCli: string | undefined) =>
  run(join(SYSTEM32, "cmd.exe"), ["/d", "/c", CMD_SHIM, "--version"], envWith(metoCli, SYSTEM32));
const nodeOutsideSystem32 = !["node.exe", "npx.cmd", "npx.exe"].some((f) => existsSync(join(SYSTEM32, f)));

describe("bin/meto", () => {
  const text = readFileSync(SH_SHIM, "utf8");

  it("is a sh script with LF line endings", () => {
    expect(text.startsWith("#!/bin/sh\n")).toBe(true);
    expect(text).not.toContain("\r");
  });

  it("runs the CLI version that equals the package version", () => {
    expect(VERSION).toBe("2.0.0");
    expect(text).toContain(`meto-cli@${VERSION}`);
  });

  it("the cook guide names the same CLI version for use outside Claude", () => {
    const guide = readFileSync(join(ROOT, "plugin", "skills", "meto-cook-guide", "SKILL.md"), "utf8");
    expect(guide).toContain(`npx meto-cli@${VERSION}`);
  });

  it.skipIf(!hasSh)("with METO_CLI set runs that file", { timeout: TIMEOUT }, () => {
    const r = runSh(CLI);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout.trim()).toBe(VERSION);
  });

  it.skipIf(!hasSh)("with METO_CLI pointing at a missing file exits non-zero and names the path", { timeout: TIMEOUT }, () => {
    const r = runSh(MISSING);
    expect(r.code).not.toBe(0);
    expect(r.stderr).toContain(`meto: METO_CLI points at a missing file: ${MISSING}`);
  });

  it.skipIf(!hasSh)("with METO_CLI pointing at a folder exits non-zero and names the path", { timeout: TIMEOUT }, () => {
    const r = runSh(FOLDER);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain(`meto: METO_CLI points at a missing file: ${FOLDER}`);
  });

  it.skipIf(!hasSh)("says when npx or node is not on PATH", { timeout: TIMEOUT }, () => {
    const npx = runShNoPath(undefined);
    expect(npx.code).toBe(127);
    expect(npx.stderr.trim()).toBe(`meto: npx not found (needed for meto-cli@${VERSION})`);
    const node = runShNoPath(CLI);
    expect(node.code).toBe(127);
    expect(node.stderr.trim()).toBe("meto: node not found (needed for METO_CLI)");
  });
});

describe("bin shims in git", () => {
  const git = (...args: string[]) => spawnSync("git", args, { cwd: ROOT, encoding: "utf8" }).stdout.trim();

  it("keep their line endings on checkout", () => {
    expect(git("check-attr", "eol", "plugin/bin/meto")).toBe("plugin/bin/meto: eol: lf");
    expect(git("check-attr", "eol", "plugin/bin/meto.cmd")).toBe("plugin/bin/meto.cmd: eol: crlf");
  });

  it("bin/meto is executable", () => {
    expect(git("ls-files", "--stage", "plugin/bin/meto")).toMatch(/^100755 /);
  });
});

describe("bin/meto.cmd", () => {
  const text = readFileSync(CMD_SHIM, "utf8");

  it("mirrors the sh shim, with CRLF line endings", () => {
    expect(text).toContain(`meto-cli@${VERSION}`);
    expect(text).toContain("%METO_CLI%");
    expect(text).toContain("meto: METO_CLI points at a missing file:");
    expect(text.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it.skipIf(!isWindows)("with METO_CLI set runs that file", { timeout: TIMEOUT }, () => {
    const r = runCmd(CLI);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout.trim()).toBe(VERSION);
  });

  it.skipIf(!isWindows)("with METO_CLI pointing at a missing file exits non-zero and names the path", { timeout: TIMEOUT }, () => {
    const r = runCmd(MISSING);
    expect(r.code).not.toBe(0);
    expect(r.stderr).toContain(`meto: METO_CLI points at a missing file: ${MISSING}`);
  });

  it.skipIf(!isWindows)("with METO_CLI pointing at a folder exits non-zero and names the path", { timeout: TIMEOUT }, () => {
    const r = runCmd(FOLDER);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain(`meto: METO_CLI points at a missing file: ${FOLDER}`);
  });

  it.skipIf(!isWindows || !nodeOutsideSystem32)("says when npx or node is not on PATH", { timeout: TIMEOUT }, () => {
    const npx = runCmdNoPath(undefined);
    expect(npx.code).toBe(127);
    expect(npx.stderr.trim()).toBe(`meto: npx not found (needed for meto-cli@${VERSION})`);
    const node = runCmdNoPath(CLI);
    expect(node.code).toBe(127);
    expect(node.stderr.trim()).toBe("meto: node not found (needed for METO_CLI)");
  });
});
