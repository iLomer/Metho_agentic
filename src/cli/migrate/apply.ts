/** Applies a migration plan to disk. Never deletes and never overwrites. */
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { runGit } from "../git.js";
import type { MigrationPlan } from "./plan.js";

/** A step failed. Everything in `done` stays on disk; nothing is undone. */
export class MigrationApplyError extends Error {
  constructor(
    public readonly failed: string,
    public readonly done: string[],
    public readonly notDone: string[],
    cause: unknown,
  ) {
    super(`${failed}: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "MigrationApplyError";
  }
}

/** Whether git tracks the file (or any file in the folder). A git failure is reported, not hidden. */
async function isTracked(root: string, path: string): Promise<{ tracked: boolean; gitError?: string }> {
  try {
    return { tracked: (await runGit(["ls-files", "--", path], root)) !== "" };
  } catch (error) {
    const first = (error instanceof Error ? error.message : String(error)).split(/\r?\n/)[0];
    return /not a git repository/i.test(first) ? { tracked: false } : { tracked: false, gitError: first };
  }
}

async function moveOne(root: string, from: string, to: string, log: (line: string) => void): Promise<void> {
  await mkdir(dirname(join(root, to)), { recursive: true });
  const { tracked, gitError } = await isTracked(root, from);
  if (tracked) await runGit(["mv", from, to], root);
  else {
    if (gitError !== undefined) log(`${from}: moved without git (git said: ${gitError})`);
    await rename(join(root, from), join(root, to));
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Slice files first (skipped when one exists), then the moves, then settings.json.
 * On a failure it stops and throws MigrationApplyError. `log` receives the lines for
 * files skipped at apply time and for moves made without git.
 */
export async function applyMigration(root: string, plan: MigrationPlan, log: (line: string) => void = () => {}): Promise<void> {
  /** run returns a label to replace the step label in the done list. */
  const steps: { label: string; run: () => Promise<string | void> }[] = [];
  for (const w of plan.writes) {
    steps.push({
      label: `write ${w.path}`,
      run: async () => {
        await mkdir(dirname(join(root, w.path)), { recursive: true });
        try {
          await writeFile(join(root, w.path), w.content, { flag: "wx" });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          const id = w.path.replace(/^ai\/slices\/(done\/)?/, "").replace(/\.md$/, "");
          log(`kept (already there): ${id}`);
          return `kept ${w.path}`;
        }
      },
    });
  }
  for (const m of plan.moves) {
    steps.push({
      label: `move ${m.from} to ${m.to}`,
      run: async () => {
        if (await exists(join(root, m.to))) throw new Error(`${m.to} already exists; not overwriting`);
        await moveOne(root, m.from, m.to, log);
      },
    });
  }
  const settings = plan.settings;
  if (settings) {
    steps.push({
      label: "write .claude/settings.json",
      run: async () => {
        const path = join(root, ".claude/settings.json");
        if (settings.before !== undefined && (await readFile(path, "utf8")) !== settings.before) {
          throw new Error("settings.json changed since the plan; run meto-cli migrate again");
        }
        const temp = `${path}.meto-tmp`;
        try {
          await writeFile(temp, settings.content);
          await rename(temp, path);
        } catch (error) {
          await rm(temp, { force: true });
          throw error;
        }
      },
    });
  }

  const done: string[] = [];
  for (let i = 0; i < steps.length; i++) {
    let label: string | void;
    try {
      label = await steps[i].run();
    } catch (error) {
      throw new MigrationApplyError(steps[i].label, done, steps.slice(i + 1).map((s) => s.label), error);
    }
    done.push(label ?? steps[i].label);
  }
}
