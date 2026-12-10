import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";

export const FIXTURE = join(__dirname, "../fixtures/meto-0x");

/** A temp copy of the 0.x fixture, `git init`ed, reading only its own git config. Call `cleanup` after. */
export async function copyFixture(prefix: string): Promise<{ base: string; root: string; cleanup: () => Promise<void> }> {
  const base = await mkdtemp(join(tmpdir(), prefix));
  const root = join(base, "project");
  await cp(FIXTURE, root, { recursive: true });
  const emptyGlobal = join(base, "gitconfig");
  await writeFile(emptyGlobal, "");
  vi.stubEnv("GIT_CONFIG_GLOBAL", emptyGlobal);
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  execFileSync("git", ["init", "-q"], { cwd: root });
  return {
    base,
    root,
    cleanup: async () => {
      vi.unstubAllEnvs();
      await rm(base, { recursive: true, force: true });
    },
  };
}

/** Commits everything, with an identity local to the command. */
export function commitAll(root: string): void {
  execFileSync("git", ["add", "-A"], { cwd: root });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"], { cwd: root });
}

/** Hash of every file's relative path and content, except `.git/`. */
export async function treeHash(dir: string): Promise<string> {
  const hash = createHash("sha256");
  const walk = async (rel: string): Promise<void> => {
    const entries = (await readdir(join(dir, rel), { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of entries) {
      if (e.name === ".git") continue;
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(p);
      else hash.update(p + "\0").update(await readFile(join(dir, p))).update("\0");
    }
  };
  await walk("");
  return hash.digest("hex");
}
