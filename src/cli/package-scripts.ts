import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** The project's package.json (a leading byte-order mark is ignored); undefined when there is no readable one. */
export async function readPackage(dir: string): Promise<{ scripts?: Record<string, string>; packageManager?: string } | undefined> {
  try {
    const pkg: unknown = JSON.parse((await readFile(join(dir, "package.json"), "utf8")).replace(/^\uFEFF/, ""));
    return typeof pkg === "object" && pkg !== null ? pkg : undefined;
  } catch {
    return undefined;
  }
}

/** The `scripts` of the project's package.json; undefined when there is no readable one. */
export async function readScripts(root: string): Promise<Record<string, string> | undefined> {
  const pkg = await readPackage(root);
  return pkg && (pkg.scripts ?? {});
}
