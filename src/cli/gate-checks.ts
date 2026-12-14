import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { runGit } from "./git.js";

export const DOD_PATH = "ai/workflows/definition-of-done.md";

function sectionLines(md: string, heading: RegExp): string[] {
  const lines = md.split(/\r?\n/);
  const start = lines.findIndex((l) => heading.test(l));
  if (start < 0) return [];
  const items: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    const item = line
      .trim()
      .replace(/^[-*]\s+/, "")
      .replace(/^`(.*)`$/, "$1")
      .trim();
    if (item !== "") items.push(item);
  }
  return items;
}

/** The lines under `## Gate` in the definition of done, in order (bullets and backticks stripped). */
export function parseGateCommands(md: string): string[] {
  return sectionLines(md, /^##\s+Gate\s*$/i);
}

/** The lines under `## Protected paths` in the definition of done (bullets and backticks stripped). */
export function parseProtectedPaths(md: string): string[] {
  return sectionLines(md, /^##\s+Protected paths\s*$/i);
}

function globToRegExp(pattern: string): RegExp {
  let p = pattern.replace(/^\.\//, "");
  if (p.endsWith("/")) p += "**";
  let re = "";
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === "*") {
      if (p[i + 1] === "*") {
        re += ".*";
        i++;
        if (p[i + 1] === "/") i++;
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${re}$`);
}

/** Files changed outside ai/, from `git status`; empty when git cannot say. */
export async function uncommittedOutsideAi(root: string): Promise<string[]> {
  let status: string;
  try {
    status = await runGit(["status", "--porcelain", "--untracked-files=all"], root);
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const line of status.split(/\r?\n/)) {
    const m = /^[ MADRCTU?!]{1,2} (.*)$/.exec(line);
    if (!m) continue;
    const file = (m[1].split(" -> ").pop() ?? "").replace(/^"(.*)"$/, "$1");
    if (file !== "" && !file.startsWith("ai/")) files.push(file);
  }
  return files;
}

/** Protected files (and the definition of done) that the commits edited, moved or deleted; new files do not count. */
export async function editedProtected(root: string, commits: string[], patterns: string[]): Promise<string[]> {
  const matchers = [DOD_PATH, ...patterns].map(globToRegExp);
  const hit = new Set<string>();
  for (const sha of commits) {
    let diff: string;
    try {
      diff = await runGit(["diff-tree", "--root", "--no-commit-id", "--name-status", "-r", sha], root);
    } catch {
      continue;
    }
    for (const line of diff.split(/\r?\n/)) {
      const [status, ...paths] = line.split("\t");
      if (!status || status.startsWith("A")) continue;
      for (const p of paths) if (matchers.some((r) => r.test(p))) hit.add(p);
    }
  }
  return [...hit];
}

export async function suggestGateSection(root: string): Promise<string> {
  const names: string[] = [];
  try {
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as { scripts?: Record<string, string> };
    for (const n of ["typecheck", "lint", "build", "test"]) if (pkg.scripts?.[n] !== undefined) names.push(n);
  } catch {
    // no readable package.json: suggest nothing specific
  }
  const cmds = names.map((n) => (n === "test" ? "npm test" : `npm run ${n}`));
  return ["## Gate", ...(cmds.length > 0 ? cmds : ["<one command per line, each exits 0 when the work is good>"])].join("\n");
}
