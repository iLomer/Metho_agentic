import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseSettings } from "../scaffold/claude-settings.js";
import type { Finding } from "./finding.js";

const SETTINGS_FILES = [".claude/settings.json", ".claude/settings.local.json"];

const PUSH = "push, also to main, which can start a deploy";
const LOSE_WORK = "throw away work that is not committed";
const ANY_CODE = "run any code";
const ANY_PACKAGE = "download and run any package";
const INSTALL = "install any package";
const DELETE = "delete files";
const OUTSIDE = "change things outside this folder, such as pull requests, deploys or databases";

/** Too broad with a `*`, also when only options stand between (`npx -y *`). */
const COMMANDS: readonly [commands: string[], allows: string][] = [
  [["git"], "any git command, also push to main and throwing away work"],
  [["git push"], PUSH],
  [["git reset", "git clean", "git checkout", "git restore", "git stash"], LOSE_WORK],
  [["git branch"], "delete branches"],
  [["git config"], "change how git behaves, including the programs it starts"],
  [["rm", "rmdir", "del", "remove-item", "ri"], DELETE],
  [["find"], "delete files it finds or run commands on them"],
  [["mv", "cp"], "overwrite files"],
  [["npx", "bunx", "pnpm dlx", "pnpm exec", "yarn dlx", "npm exec", "yarn exec", "bun x"], ANY_PACKAGE],
  [["npm", "pnpm", "yarn", "bun"], "run any script, install packages and publish"],
  [["npm run", "npm run-script", "pnpm run", "yarn run", "bun run"], "run every script in package.json, also ones that deploy or reset data"],
  [["npm publish", "pnpm publish", "yarn publish"], "publish a package"],
  [["npm install", "npm i", "pnpm add", "pnpm install", "yarn add", "bun add", "pip", "pip install", "uv pip", "flutter pub"], INSTALL],
  [["node", "deno", "python", "python3", "py", "ruby", "perl", "php", "bash", "sh", "zsh", "pwsh", "powershell", "cmd", "eval", "iex", "invoke-expression", "xargs", "env", "timeout", "nohup"], ANY_CODE],
  [["go run", "deno run", "dart", "fvm", "uv", "uv run", "npx tsx", "npx ts-node"], ANY_CODE],
  [["make", "just"], "run any task, also ones that deploy or delete"],
  [["gh", "gh api", "gh pr", "gh pr merge", "gh repo", "gh release", "gh workflow"], OUTSIDE],
  [["vercel", "npx vercel", "vercel deploy", "npx vercel deploy", "vercel env", "npx vercel env", "docker", "docker run", "docker exec", "docker compose", "docker compose exec", "docker compose run", "alembic", "ssh", "scp"], OUTSIDE],
  [["supabase", "npx supabase", "supabase db", "npx supabase db", "supabase db reset", "npx supabase db reset", "supabase db push", "npx supabase db push"], OUTSIDE],
  [["aws", "gcloud", "az", "kubectl", "helm", "terraform", "psql", "mysql", "firebase", "netlify", "wrangler", "railway", "fly", "flyctl", "heroku"], OUTSIDE],
  [["prisma", "npx prisma", "prisma db", "npx prisma db", "npx firebase", "npx netlify", "npx wrangler"], OUTSIDE],
  [["curl", "wget"], "send data to, and download from, any address"],
  [["sudo"], "run anything as administrator"],
];

/** Dangerous with anything after them, not only options: `git push origin *`. */
const STRICT = /^(find|curl -X|(npx )?vercel env|(npx )?prisma (migrate reset|db push)|git (push|reset|clean)|(npm|pnpm|yarn) publish|sudo|gh pr merge|(npx )?vercel deploy|(npx )?supabase db (reset|push))( |$)/;
/** Normal work, although an option stands where a broader command would. */
const NORMAL = /^(git (config --(get|list)|branch (-a|-r|-v+|--(list|show-current))|checkout -b|restore --staged|push --dry-run)(\s|$)|node --test$|\S+ (--version|--help)$)/;
/** Dangerous as one exact command, with no `*`. */
const EXACT: readonly [command: RegExp, allows: string][] = [
  [/^git push\b/, PUSH],
  [/^git (reset\b.* --hard|clean\b.* -\w*f)/, LOSE_WORK],
  [/^(npm|pnpm|yarn) publish\b/, "publish a package"],
  [/^rm\b.* -\w*r\w*\b(.* )?(\.{1,2}|\/|~)\/?$/, DELETE],
  [/^sudo\b/, "run anything as administrator"],
  [/^(gh pr merge|(npx )?vercel (deploy|--prod)|(npx )?supabase db (reset|push))\b/, OUTSIDE],
];

/** Every command above with what it allows, the longest first, so the closest description wins. */
const BROAD = COMMANDS.flatMap(([commands, allows]) => commands.map((command) => ({ command, allows }))).sort(
  (a, b) => b.command.length - a.command.length,
);

/** The command without settings before it, its program's folder and ending, and git's folder options: `git -C x push` is `git push`. */
const normalize = (command: string): string =>
  command
    .trim()
    .replace(/^(\w+=\S*(\s+|$))+/, "")
    .replace(/^\S*[\\/](?=\S)/, "")
    .replace(/^(\S+)\.(exe|cmd|bat)(?=\s|$)/i, "$1")
    .replace(/^git(\s+(-C|-c)\s+\S+|\s+--no-pager)+/, "git");

const onlyOptions = (rest: string): boolean => rest.split(/\s+/).every((t) => /^([-/]|\.$)/.test(t));

/** What a permission rule allows when it is too broad; undefined when it is narrow enough. */
export function broadRule(rule: string): string | undefined {
  const m = /^(Bash|PowerShell)(?:\((.*)\))?$/s.exec(rule.trim());
  if (!m) return undefined;
  const spec = m[1] === "PowerShell" ? (m[2] ?? "*").toLowerCase() : (m[2] ?? "*");
  return spec.split(/&&|\|\||[;|]/).map(broadCommand).find((allows) => allows !== undefined);
}

function broadCommand(spec: string): string | undefined {
  const star = spec.indexOf("*");
  if (star < 0) {
    const command = normalize(spec.trim());
    return command.includes("--dry-run") ? undefined : EXACT.find(([re]) => re.test(command))?.[1];
  }
  if (/^\s*rm\s+(-\w+\s+)+(\.\/)?\*$/.test(spec)) return DELETE;
  const before = spec.slice(0, star);
  const command = normalize(before.trimStart().replace(/[\s:]+$/, ""));
  if (command === "") return "run any command";
  if (NORMAL.test(command)) return undefined;
  /** `git p*`: the star finishes a word, so it stands for every command that starts this way. */
  const midWord = !/[\s:]$/.test(before);
  return BROAD.find(
    (b) =>
      command === b.command ||
      (midWord && b.command.startsWith(command)) ||
      (command.startsWith(`${b.command} `) && (STRICT.test(command) || onlyOptions(command.slice(b.command.length + 1)))),
  )?.allows;
}

function broadFinding(file: string, allow: unknown): Finding[] {
  const broad = (Array.isArray(allow) ? allow : []).flatMap((rule: unknown) => {
    const allows = typeof rule === "string" ? broadRule(rule) : undefined;
    return allows === undefined ? [] : [`- \`${String(rule)}\`: ${allows}`];
  });
  if (broad.length === 0) return [];
  return [
    {
      problem: `${file} lets agents run broad commands without asking (${broad.length} rule${broad.length === 1 ? "" : "s"}).`,
      means: "an agent can do what is listed below, and nobody is asked first.",
      fix: `remove these from permissions.allow, and allow only the exact commands the project needs:\n${broad.join("\n")}`,
    },
  ];
}

function checkText(file: string, text: string): Finding[] {
  if (text.trim() === "") return [];
  let permissions: { allow?: unknown; defaultMode?: unknown } | null | undefined;
  try {
    permissions = parseSettings(text).permissions as typeof permissions;
  } catch {
    return [
      {
        problem: `${file} is not valid JSON.`,
        means: "Claude Code may ignore the file, with the meto plugin and the limits set in it.",
        fix: "correct the file, or restore it from git.",
      },
    ];
  }
  const findings = broadFinding(file, permissions?.allow);
  if (permissions?.defaultMode === "bypassPermissions") {
    findings.unshift({
      problem: `${file} turns on the mode that never asks (bypassPermissions).`,
      means: "agents can run every command, also push, delete and deploy, and nobody is asked first.",
      fix: "remove permissions.defaultMode.",
    });
  }
  return findings;
}

/** Permissions in the project's Claude Code settings that let agents do too much without asking. */
export async function checkPermissions(root: string): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const file of SETTINGS_FILES) {
    try {
      findings.push(...checkText(file, await readFile(join(root, file), "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return findings;
}
