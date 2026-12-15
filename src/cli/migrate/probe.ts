import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

export const ARCHIVE = "ai/archive/meto-0.x";

export const errCode = (error: unknown) => (error as NodeJS.ErrnoException).code;
export const errText = (error: unknown) => errCode(error) ?? (error as Error).message;
export const isMissing = (error: unknown) => errCode(error) === "ENOENT" || errCode(error) === "ENOTDIR";

/** What is at `rel`. A path that cannot be checked is an error, which callers treat as there, so it is never overwritten. */
export type Probe = "missing" | "file" | "dir" | { error: string };

export async function probe(root: string, rel: string): Promise<Probe> {
  try {
    return (await stat(join(root, rel))).isDirectory() ? "dir" : "file";
  } catch (error) {
    return isMissing(error) ? "missing" : { error: errText(error) };
  }
}

export async function readText(root: string, rel: string, problems: string[]): Promise<string | undefined> {
  try {
    return await readFile(join(root, rel), "utf8");
  } catch (error) {
    if (!isMissing(error)) problems.push(`${rel}: cannot read file (${errText(error)})`);
    return undefined;
  }
}
