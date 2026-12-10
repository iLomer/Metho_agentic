import { access, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { runGit } from "./git.js";

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function real(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    return resolve(path);
  }
}

/**
 * The meto project folder for a command run in `cwd`: the nearest folder, from
 * `cwd` upward, that holds `ai/slices` or `ai/tasks`, stopping at the git top
 * level. Without git only `cwd` is looked at. Falls back to `cwd`.
 */
export async function findProjectRoot(cwd: string): Promise<string> {
  let top: string;
  try {
    top = await real(await runGit(["rev-parse", "--show-toplevel"], cwd));
  } catch {
    return cwd;
  }
  let dir = resolve(cwd);
  for (;;) {
    if ((await exists(join(dir, "ai", "slices"))) || (await exists(join(dir, "ai", "tasks")))) return dir;
    const parent = dirname(dir);
    if (parent === dir || (await real(dir)) === top) return cwd;
    dir = parent;
  }
}
