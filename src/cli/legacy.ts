import { spawn as nodeSpawn } from "node:child_process";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import { findProjectRoot } from "./project-root.js";

// dist/cli/legacy.js -> package root is ../../ (same file index.ts reads for --version)
const { version: VERSION } = createRequire(import.meta.url)("../../package.json") as { version: string };

export const MIGRATE_HINT =
  `meto: this is a meto 0.x project. Run \`npx meto-cli@${VERSION} migrate\` to move it to 2.0.`;

export const LEGACY_COMMANDS: readonly string[] = [
  "status",
  "repair",
  "audit",
  "doctor",
  "ready",
  "compact",
  "daemon",
];

export const REMOVED_COMMANDS: Record<string, string> = {
  audit:
    `audit: removed in meto 2.0. To set meto up in an existing project run \`npx meto-cli@${VERSION} init\` there (it never overwrites files).`,
  repair:
    "repair: removed in meto 2.0. Slice files need no repair; run `meto-cli status` to see problems.",
  doctor:
    "doctor: removed in meto 2.0. `meto-cli status` reports problems and Claude Code checks the plugin (`claude plugin list`).",
  compact:
    "compact: removed in meto 2.0. The session writes ai/handoff/current.md; the meto plugin shows it at session start.",
  ready:
    "ready: removed in meto 2.0. Use `meto-cli status` (lists ready slices; `--json` for scripts).",
  daemon:
    "daemon: removed in meto 2.0. meto 2.0 runs no background process.",
};

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function isLegacyProject(cwd: string): Promise<boolean> {
  try {
    const root = await findProjectRoot(cwd);
    const hasTasks = await exists(join(root, "ai", "tasks", "tasks-todo.md"));
    if (!hasTasks) return false;
    return !(await exists(join(root, "ai", "slices")));
  } catch {
    return false;
  }
}

const NEEDS_ESCAPE = /[\s"&|<>^%()!]/;

// On win32 Node gets one command string (no args array, which avoids the
// DEP0190 warning) and runs it through `cmd.exe /d /s /c`. cmd.exe parses it
// as before, so each risky arg is escaped the way cross-spawn does it: first
// quote it for the target program (double inner backslashes before a quote,
// backslash-escape quotes, double trailing backslashes, wrap in quotes), then
// caret-escape every cmd.exe metacharacter, including the wrapping quotes, so
// cmd.exe strips the carets and the program receives the quoted arg intact.
// Plain args stay unchanged.
function escapeForCmd(arg: string): string {
  if (!NEEDS_ESCAPE.test(arg)) return arg;
  const quoted =
    '"' +
    arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1") +
    '"';
  return quoted.replace(/([()%!^"<>&|])/g, "^$1");
}

export function legacyInvocation(
  args: string[],
  platform: NodeJS.Platform,
): { command: string; args: string[]; shell: boolean } {
  if (platform === "win32") {
    return {
      command: ["npx.cmd", "--yes", "meto-cli@0", ...args.map(escapeForCmd)].join(" "),
      args: [],
      shell: true,
    };
  }
  return { command: "npx", args: ["--yes", "meto-cli@0", ...args], shell: false };
}

export async function runLegacy(
  args: string[],
  spawnFn: typeof nodeSpawn = nodeSpawn,
): Promise<number> {
  process.stderr.write(MIGRATE_HINT + "\n");
  const inv = legacyInvocation(args, process.platform);
  return new Promise<number>((resolve) => {
    let settled = false;
    const done = (code: number): void => {
      if (settled) return;
      settled = true;
      resolve(code);
    };
    try {
      const child = spawnFn(inv.command, inv.args, {
        stdio: "inherit",
        shell: inv.shell,
      });
      child.on("error", (err: Error) => {
        process.stderr.write(
          `meto: could not run npx meto-cli@0: ${err.message}\n`,
        );
        done(1);
      });
      child.on("exit", (code: number | null) => done(code ?? 1));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(`meto: could not run npx meto-cli@0: ${message}\n`);
      done(1);
    }
  });
}
