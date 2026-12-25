import { runGit } from "./git.js";

export const DOD_PATH = "ai/workflows/definition-of-done.md";

export function sectionLines(md: string, heading: RegExp, endHeading = /^## /): string[] {
  const lines = md.replace(/^\uFEFF/, "").split(/\r?\n/);
  const start = lines.findIndex((l) => heading.test(l));
  if (start < 0) return [];
  const items: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (endHeading.test(line)) break;
    if (line.trim().startsWith("```")) continue;
    const item = line
      .trim()
      .replace(/^([-*]|\d+\.)\s+(\[[ xX]\]\s+)?/, "")
      .replace(/^`(.*)`$/, "$1")
      .trim();
    // A `<placeholder>` nobody filled in is not a command, and neither is a commented-out line.
    if (item !== "" && !item.startsWith("#") && !/^<.*>$/.test(item)) items.push(item);
  }
  return items;
}

/** The lines under `## Gate` in the definition of done, in order (list marks, backticks and code fences stripped). */
export function parseGateCommands(md: string): string[] {
  return sectionLines(md, /^##\s+Gate\s*$/i);
}

/** The lines under `## Protected paths` in the definition of done (bullets and backticks stripped). */
export function parseProtectedPaths(md: string): string[] {
  return sectionLines(md, /^##\s+Protected paths\s*$/i);
}

export function parseClaudeOnlyPaths(md: string): string[] {
  return sectionLines(md, /^##\s+Claude-only paths\s*$/i);
}

function globToRegExp(pattern: string, ignoreCase = false): RegExp {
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
  return new RegExp(`^${re}$`, ignoreCase ? "i" : "");
}

export function pathMatcher(patterns: string[], ignoreCase = false): (path: string) => boolean {
  const matchers = patterns.map((p) => globToRegExp(p, ignoreCase));
  return (path) => matchers.some((matcher) => matcher.test(path));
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
  const isProtected = pathMatcher([DOD_PATH, ...patterns]);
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
      for (const p of paths) if (isProtected(p)) hit.add(p);
    }
  }
  return [...hit];
}
