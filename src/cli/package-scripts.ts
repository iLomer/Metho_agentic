import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** The `scripts` of the project's package.json; undefined when there is no readable one. */
export async function readScripts(root: string): Promise<Record<string, string> | undefined> {
  try {
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as { scripts?: Record<string, string> } | null;
    return pkg?.scripts ?? {};
  } catch {
    return undefined;
  }
}

/** The package script a command runs from the project folder: `npm test`, `pnpm run lint`. Undefined for anything else (`bun test` is Bun's own runner). */
export function scriptName(command: string): string | undefined {
  const m = /^(?:(?:npm|pnpm|yarn)\s+(test|t)(?=\s|$)|(?:npm|pnpm|yarn|bun)\s+run\s+([\w:.-]+))/.exec(command.trim());
  if (!m) return undefined;
  return m[1] !== undefined ? "test" : m[2];
}
