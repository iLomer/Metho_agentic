import { access } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { readPackage } from "./package-scripts.js";

export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

const LOCK_FILES: readonly [file: string, manager: PackageManager][] = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["package-lock.json", "npm"],
];

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** The folder's own sign of a package manager: package.json's `packageManager`, else its lock file. */
async function managerIn(dir: string): Promise<PackageManager | undefined> {
  const pkg = await readPackage(dir);
  const field = typeof pkg === "string" ? undefined : /^(npm|pnpm|yarn|bun)@/.exec(pkg.packageManager ?? "")?.[1];
  if (field !== undefined) return field as PackageManager;
  for (const [file, manager] of LOCK_FILES) if (await exists(join(dir, file))) return manager;
  return undefined;
}

/** The project's package manager, looking up to the top of its git repository (a monorepo keeps one lock file there); npm when nothing says. */
export async function detectPackageManager(start: string): Promise<PackageManager> {
  const chain: string[] = [];
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    chain.push(dir);
    if (await exists(join(dir, ".git"))) break;
    // Outside a repository only the folder itself counts.
    if (dirname(dir) === dir) return (await managerIn(resolve(start))) ?? "npm";
  }
  for (const dir of chain) {
    const manager = await managerIn(dir);
    if (manager !== undefined) return manager;
  }
  return "npm";
}

const EXEC: Record<PackageManager, string> = { npm: "npx", pnpm: "pnpm exec", yarn: "yarn", bun: "bunx" };

/** Runs a tool the project has installed: `npx tsc`. */
export const execCommand = (manager: PackageManager, tool: string): string => `${EXEC[manager]} ${tool}`;

/** Runs a package script. `bun test` is Bun's own runner, so its test script needs `run`. */
export const scriptCommand = (manager: PackageManager, script: string): string =>
  script === "test" && manager !== "bun" ? `${manager} test` : `${manager} run ${script}`;

/** An npm command in the project's package manager: `npx tsc --noEmit`, `npm run build`, `npm test`. Others stay as they are. */
export function inManager(manager: PackageManager, command: string): string {
  const m = /^(?:npx (.+)|npm run (\S+)|npm (test))$/.exec(command);
  if (!m) return command;
  return m[1] !== undefined ? execCommand(manager, m[1]) : scriptCommand(manager, m[2] ?? m[3]);
}
