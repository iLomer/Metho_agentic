import { readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { gitEnv, runGit } from "../git.js";
import { findProjectRoot } from "../project-root.js";

const PREFIX_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
const RESERVED_FILE = "meto-slice-reserved.json";

/** Highest number among names shaped `<prefix>-<digits>`, and the widest zero-padded width seen. */
export function highestSliceNumber(names: string[], prefix: string): { max: number; width: number } {
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  let max = 0;
  let width = 0;
  for (const name of names) {
    const m = re.exec(name);
    if (!m) continue;
    max = Math.max(max, Number(m[1]));
    width = Math.max(width, m[1].length);
  }
  return { max, width: width || (prefix === "slice" ? 3 : 4) };
}

export function formatSliceId(n: number, width: number, prefix: string): string {
  return `${prefix}-${String(n).padStart(width, "0")}`;
}

export interface SliceSources {
  localNames(root: string): Promise<string[]>;
  remoteNames(root: string): Promise<string[] | undefined>;
  reserved(root: string, prefix: string): Promise<number>;
  saveReserved(root: string, prefix: string, n: number): Promise<void>;
}

const stripMd = (file: string): string => file.replace(/\.md$/, "");

/** The repo's common git dir, shared by all its worktrees, so reservations are too. */
async function gitDir(root: string): Promise<string | undefined> {
  try {
    return resolve(root, await runGit(["rev-parse", "--git-common-dir"], root));
  } catch {
    return undefined;
  }
}

async function readReservations(dir: string): Promise<Record<string, number>> {
  try {
    const data: unknown = JSON.parse(await readFile(join(dir, RESERVED_FILE), "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export const defaultSliceSources: SliceSources = {
  async localNames(root) {
    const names: string[] = [];
    for (const rel of ["ai/slices", "ai/slices/done"]) {
      try {
        for (const f of await readdir(join(root, rel))) if (f.endsWith(".md")) names.push(stripMd(f));
      } catch {
        // folder missing: nothing to collect
      }
    }
    return names;
  },
  async remoteNames(root) {
    try {
      await runGit(["remote", "get-url", "origin"], root);
      let coreSshCommand: string | undefined;
      try {
        coreSshCommand = await runGit(["config", "--get", "core.sshCommand"], root);
      } catch {
        // not configured
      }
      await runGit(["fetch", "--quiet", "origin"], root, undefined, gitEnv(process.env, coreSshCommand));
      let ref = "origin/main";
      try {
        ref = await runGit(["rev-parse", "--abbrev-ref", "origin/HEAD"], root);
      } catch {
        // origin/HEAD not set: use origin/main
      }
      const out = await runGit(["ls-tree", "-r", "--name-only", ref, "--", "ai/slices"], root);
      return out
        .split(/\r?\n/)
        .filter((l) => l.endsWith(".md"))
        .map((l) => stripMd(basename(l)));
    } catch {
      return undefined;
    }
  },
  async reserved(root, prefix) {
    const dir = await gitDir(root);
    if (!dir) return 0;
    const n = (await readReservations(dir))[prefix];
    return typeof n === "number" && Number.isFinite(n) ? n : 0;
  },
  async saveReserved(root, prefix, n) {
    const dir = await gitDir(root);
    if (!dir) return;
    const all = await readReservations(dir);
    all[prefix] = n;
    await writeFile(join(dir, RESERVED_FILE), JSON.stringify(all, null, 2) + "\n", "utf8");
  },
};

/** Next `count` ids after the highest of local files, origin files and earlier reservations. */
export async function reserveSliceIds(
  root: string,
  count: number,
  prefix: string,
  sources: SliceSources = defaultSliceSources,
): Promise<{ ids: string[]; checkedOrigin: boolean }> {
  const local = await sources.localNames(root);
  const remote = await sources.remoteNames(root);
  const reserved = await sources.reserved(root, prefix);
  const names = remote ? [...local, ...remote] : local;
  const { max, width } = highestSliceNumber(names, prefix);
  const start = Math.max(max, reserved) + 1;
  const ids = Array.from({ length: count }, (_, i) => formatSliceId(start + i, width, prefix));
  await sources.saveReserved(root, prefix, start + count - 1);
  return { ids, checkedOrigin: remote !== undefined };
}

export async function runSlice(args: string[], cwd: string): Promise<number> {
  let countArg: string | undefined;
  let prefixArg: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--prefix") {
      prefixArg = args[++i];
      if (prefixArg === undefined || !PREFIX_RE.test(prefixArg)) {
        process.stderr.write("prefix must start with a letter and use only letters, digits and _\n");
        return 1;
      }
    } else if (countArg === undefined && !arg.startsWith("--")) {
      countArg = arg;
    } else {
      process.stderr.write(`unknown option: ${arg}\n`);
      return 1;
    }
  }
  const count = countArg === undefined ? 1 : /^\d+$/.test(countArg) ? Number(countArg) : NaN;
  if (!Number.isInteger(count) || count < 1 || count > 50) {
    process.stderr.write("count must be a whole number from 1 to 50\n");
    return 1;
  }

  const root = await findProjectRoot(cwd);
  const inGit = (await gitDir(root)) !== undefined;
  let prefix = prefixArg;
  if (inGit) {
    if (prefix) {
      await runGit(["config", "meto.slicePrefix", prefix], root);
    } else {
      try {
        const saved = await runGit(["config", "--get", "meto.slicePrefix"], root);
        if (PREFIX_RE.test(saved)) prefix = saved;
      } catch {
        // not configured
      }
    }
  }
  prefix ??= "slice";

  const { ids, checkedOrigin } = await reserveSliceIds(root, count, prefix);
  process.stdout.write(ids.join(", ") + "\n");
  if (!checkedOrigin) {
    process.stderr.write("origin not checked: ids are based on local files only and may collide with other machines\n");
  }
  return 0;
}
