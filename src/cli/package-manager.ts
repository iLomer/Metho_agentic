import { access } from "node:fs/promises";
import { join } from "node:path";

export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

const LOCK_FILES: readonly [file: string, manager: PackageManager][] = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
];

/** The package manager whose lock file is in the folder; npm when there is none. */
export async function detectPackageManager(dir: string): Promise<PackageManager> {
  for (const [file, manager] of LOCK_FILES) {
    try {
      await access(join(dir, file));
      return manager;
    } catch {
      // not this one
    }
  }
  return "npm";
}

const EXEC: Record<PackageManager, string> = { npm: "npx", pnpm: "pnpm exec", yarn: "yarn", bun: "bunx" };

/** Runs a tool the project has installed: `npx tsc`. */
export const execCommand = (manager: PackageManager, tool: string): string => `${EXEC[manager]} ${tool}`;

/** Runs a package script. `bun test` is Bun's own runner, so its test script needs `run`. */
export const scriptCommand = (manager: PackageManager, script: string): string =>
  script === "test" && manager !== "bun" ? `${manager} test` : `${manager} run ${script}`;
