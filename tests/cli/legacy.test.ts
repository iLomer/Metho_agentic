import { describe, it, expect, afterEach, vi } from "vitest";
import { EventEmitter } from "node:events";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isLegacyProject,
  legacyInvocation,
  runLegacy,
  REMOVED_COMMANDS,
  LEGACY_COMMANDS,
  MIGRATE_HINT,
} from "../../src/cli/legacy.js";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "meto-legacy-"));
  dirs.push(d);
  return d;
}
afterEach(async () => {
  vi.restoreAllMocks();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

describe("isLegacyProject", () => {
  it("is true with tasks-todo.md and no ai/slices", async () => {
    const d = await tmp();
    await mkdir(join(d, "ai", "tasks"), { recursive: true });
    await writeFile(join(d, "ai", "tasks", "tasks-todo.md"), "x");
    expect(await isLegacyProject(d)).toBe(true);
  });
  it("is true from a subfolder of a git repo holding a 0.x project", async () => {
    const d = await tmp();
    execFileSync("git", ["init", "-q"], { cwd: d });
    await mkdir(join(d, "ai", "tasks"), { recursive: true });
    await mkdir(join(d, "src", "deep"), { recursive: true });
    await writeFile(join(d, "ai", "tasks", "tasks-todo.md"), "x");
    expect(await isLegacyProject(join(d, "src", "deep"))).toBe(true);
  });
  it("is false when ai/slices exists too", async () => {
    const d = await tmp();
    await mkdir(join(d, "ai", "tasks"), { recursive: true });
    await mkdir(join(d, "ai", "slices"), { recursive: true });
    await writeFile(join(d, "ai", "tasks", "tasks-todo.md"), "x");
    expect(await isLegacyProject(d)).toBe(false);
  });
  it("is false in an empty dir", async () => {
    expect(await isLegacyProject(await tmp())).toBe(false);
  });
});

describe("legacyInvocation", () => {
  it("uses npx on linux", () => {
    expect(legacyInvocation(["status", "--json"], "linux")).toEqual({
      command: "npx",
      args: ["--yes", "meto-cli@0", "status", "--json"],
      shell: false,
    });
  });
  it("leaves plain win32 args and all linux args unchanged", () => {
    expect(legacyInvocation(["status", "--json"], "win32").command).toBe(
      "npx.cmd --yes meto-cli@0 status --json",
    );
    expect(legacyInvocation(["a&b"], "linux").args[2]).toBe("a&b");
  });
  it("passes one command string and no args array on win32 (no DEP0190)", () => {
    const inv = legacyInvocation(["status", "--name", 'a "b" c'], "win32");
    expect(inv.args).toEqual([]);
    expect(inv.shell).toBe(true);
    expect(inv.command).toBe(
      'npx.cmd --yes meto-cli@0 status --name ^"a \\^"b\\^" c^"',
    );
  });
});

describe("runLegacy", () => {
  function fake(emit: (c: EventEmitter) => void) {
    const calls: unknown[][] = [];
    const spawnFn = ((...a: unknown[]) => {
      calls.push(a);
      const c = new EventEmitter();
      queueMicrotask(() => emit(c));
      return c;
    }) as unknown as typeof import("node:child_process").spawn;
    return { spawnFn, calls };
  }

  it("hints on stderr only, inherits stdio, resolves the exit code", async () => {
    const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const out = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const { spawnFn, calls } = fake((c) => c.emit("exit", 3, null));
    expect(await runLegacy(["status", "--json"], spawnFn)).toBe(3);
    expect(err).toHaveBeenCalledWith(MIGRATE_HINT + "\n");
    expect(out).not.toHaveBeenCalled();
    expect((calls[0][2] as { stdio: string }).stdio).toBe("inherit");
  });

  it("runLegacy spawns exactly the invocation", async () => {
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const { spawnFn, calls } = fake((c) => c.emit("exit", 0, null));
    await runLegacy(["status"], spawnFn);
    const inv = legacyInvocation(["status"], process.platform);
    expect(calls[0]).toEqual([
      inv.command,
      inv.args,
      { stdio: "inherit", shell: inv.shell },
    ]);
  });

  it("resolves 1 when killed by a signal", async () => {
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const { spawnFn } = fake((c) => c.emit("exit", null, "SIGTERM"));
    expect(await runLegacy(["status"], spawnFn)).toBe(1);
  });

  it("resolves 1 and reports a spawn error", async () => {
    const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const { spawnFn } = fake((c) => c.emit("error", new Error("ENOENT")));
    expect(await runLegacy(["status"], spawnFn)).toBe(1);
    expect(err).toHaveBeenCalledWith(
      "meto: could not run npx meto-cli@0: ENOENT\n",
    );
  });
});

describe("REMOVED_COMMANDS", () => {
  it("covers removed commands with replacements", () => {
    for (const c of ["audit", "repair", "doctor", "compact", "ready", "daemon"]) {
      expect(REMOVED_COMMANDS[c]).toMatch(new RegExp(`^${c}: removed in meto 2\\.0\\. `));
      expect(REMOVED_COMMANDS[c]).not.toContain("\n");
    }
    expect(REMOVED_COMMANDS.ready).toContain("meto-cli status");
    expect(REMOVED_COMMANDS.audit).toContain("meto-cli@");
  });
  it("pins the version in every npx hint", async () => {
    const { version } = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
    expect(MIGRATE_HINT).toContain(`npx meto-cli@${version} migrate`);
    expect(REMOVED_COMMANDS.audit).toContain(`npx meto-cli@${version} init`);
    for (const text of [MIGRATE_HINT, ...Object.values(REMOVED_COMMANDS)]) expect(text).not.toMatch(/npx meto-cli /);
  });
  it("compact says the session writes the handoff", () => {
    expect(REMOVED_COMMANDS.compact).toBe(
      "compact: removed in meto 2.0. The session writes ai/handoff/current.md; the meto plugin shows it at session start.",
    );
  });
  it("lists legacy commands", () => {
    expect(LEGACY_COMMANDS).toEqual(["status", "repair", "audit", "doctor", "ready", "compact", "daemon"]);
  });
});
