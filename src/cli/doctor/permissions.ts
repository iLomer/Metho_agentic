import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseSettings } from "../scaffold/claude-settings.js";
import type { Finding } from "./finding.js";

const SETTINGS_FILES = [".claude/settings.json", ".claude/settings.local.json"];

/** Never safe without asking, whatever follows. */
const ALWAYS: readonly [commands: string[], allows: string][] = [
  [["git push"], "push, also to main, which can start a deploy"],
  [["git reset", "git clean"], "throw away work that is not committed"],
  [["rm"], "delete files"],
  [["npm publish", "pnpm publish", "yarn publish"], "publish a package"],
  [["sudo"], "run anything as administrator"],
];

/** Safe for one named use, not with a `*` right after it. */
const WITH_WILDCARD: readonly [commands: string[], allows: string][] = [
  [["git"], "any git command, also push to main and throwing away work"],
  [["git config"], "change how git behaves, including the programs it starts"],
  [["find"], "delete files it finds or run commands on them"],
  [["npx", "bunx", "pnpm dlx", "pnpm exec", "yarn dlx"], "download and run any package"],
  [["npm", "pnpm", "yarn", "bun"], "run any script, install packages and publish"],
  [["npm run", "pnpm run", "yarn run", "bun run"], "run every script in package.json, also ones that deploy or reset data"],
  [["node", "deno", "python", "python3", "ruby", "bash", "sh", "pwsh", "powershell", "cmd", "eval", "xargs", "env", "go run", "dart", "uv", "uv run"], "run any code"],
  [["pip", "pip install", "npm install", "pnpm add", "uv pip"], "install any package"],
  [["gh", "gh api", "vercel", "npx vercel", "supabase", "npx supabase", "docker", "alembic"], "change things outside this folder, such as pull requests, deploys or databases"],
  [["curl", "wget"], "send data to, and download from, any address"],
];

/** What a permission rule allows when it is too broad; undefined when it is narrow enough. */
export function broadRule(rule: string): string | undefined {
  const m = /^(Bash|PowerShell)(?:\((.*)\))?$/s.exec(rule.trim());
  if (!m) return undefined;
  const spec = (m[2] ?? "*").trim();
  const star = spec.indexOf("*");
  const command = (star < 0 ? spec : spec.slice(0, star)).replace(/[\s:]+$/, "");
  if (command === "") return "run any command";
  const always = ALWAYS.find(([commands]) => commands.some((c) => command === c || command.startsWith(`${c} `)));
  if (always) return always[1];
  return star < 0 ? undefined : WITH_WILDCARD.find(([commands]) => commands.includes(command))?.[1];
}

function broadFinding(file: string, allow: unknown): Finding | undefined {
  const broad = (Array.isArray(allow) ? allow : []).flatMap((rule: unknown) => {
    const allows = typeof rule === "string" ? broadRule(rule) : undefined;
    return allows === undefined ? [] : [`- \`${String(rule)}\`: ${allows}`];
  });
  if (broad.length === 0) return undefined;
  return {
    problem: `${file} lets agents run broad commands without asking (${broad.length} rule${broad.length === 1 ? "" : "s"}).`,
    means: "an agent can push, delete or run anything these cover, and nobody is asked first.",
    fix: `remove these from permissions.allow, and allow only the exact commands the project needs:\n${broad.join("\n")}`,
  };
}

/** Broad allow rules in the project's Claude Code settings, one finding per file. */
export async function checkPermissions(root: string): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const file of SETTINGS_FILES) {
    let text: string;
    try {
      text = await readFile(join(root, file), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    try {
      const permissions = parseSettings(text).permissions as { allow?: unknown } | null | undefined;
      const finding = broadFinding(file, permissions?.allow);
      if (finding) findings.push(finding);
    } catch {
      findings.push({
        problem: `${file} is not valid JSON.`,
        means: "Claude Code may ignore the file, with the meto plugin and the limits set in it.",
        fix: "correct the file, or restore it from git.",
      });
    }
  }
  return findings;
}
