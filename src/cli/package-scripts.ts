import { readFile } from "node:fs/promises";
import { join } from "node:path";

export interface Package {
  /** Only scripts that are text. */
  scripts: Record<string, string>;
  packageManager?: string;
  /** Names of all dependencies. */
  dependencies: string[];
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/** The project's package.json (a leading byte-order mark is ignored), or why there is none to read. */
export async function readPackage(dir: string): Promise<Package | "missing" | "broken"> {
  let text: string;
  try {
    text = await readFile(join(dir, "package.json"), "utf8");
  } catch {
    return "missing";
  }
  let pkg: Record<string, unknown>;
  try {
    pkg = record(JSON.parse(text.replace(/^\uFEFF/, "")));
  } catch {
    return "broken";
  }
  const scripts = Object.entries(record(pkg.scripts)).filter((e): e is [string, string] => typeof e[1] === "string");
  return {
    scripts: Object.fromEntries(scripts),
    packageManager: typeof pkg.packageManager === "string" ? pkg.packageManager : undefined,
    dependencies: [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies].flatMap((d) => Object.keys(record(d))),
  };
}

/** The `scripts` of the project's package.json; undefined when there is no readable one. */
export async function readScripts(root: string): Promise<Record<string, string> | undefined> {
  const pkg = await readPackage(root);
  return typeof pkg === "string" ? undefined : pkg.scripts;
}
