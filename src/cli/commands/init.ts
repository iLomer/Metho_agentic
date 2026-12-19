import * as p from "@clack/prompts";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { missingGateNote } from "../gate-advice.js";
import { runGit } from "../git.js";
import { isLegacyProject, MIGRATE_HINT } from "../legacy.js";
import { detectPackageManager } from "../package-manager.js";
import { INSTALL_COMMANDS, RESTART_NOTE } from "../plugin-ref.js";
import { buildSettings, SettingsParseError } from "../scaffold/claude-settings.js";
import { generateStackRules, STACK_RULES_PATH } from "../scaffold/stack-rules.js";
import { getCodeGuidelines, getDefinitionOfDone, getStackDescription } from "../stacks.js";
import type { TechStack } from "../types.js";

export interface InitOptions {
  name: string;
  stack: TechStack;
  customStack?: string;
}

export interface InitResult {
  written: string[];
  skipped: string[];
  settings: "created" | "merged" | "unchanged" | "invalid";
  /** Why settings.json is invalid; set only then. */
  settingsError?: string;
  /** Paths meto could not handle and left as they are. */
  invalid: string[];
  /** Why `git init` could not run; set only then. */
  gitProblem?: string;
}

const SETTINGS_PATH = ".claude/settings.json";

/** `templates/` at the package root, from both `src/cli/commands` and `dist/cli/commands`. */
const DEFAULT_TEMPLATES = fileURLToPath(new URL("../../../templates/", import.meta.url));

const STACKS: { value: TechStack; label: string }[] = [
  { value: "nextjs-supabase", label: "Next.js + Supabase" },
  { value: "react-native", label: "React Native" },
  { value: "nodejs-cli", label: "Node.js CLI" },
  { value: "python-fastapi", label: "Python (FastAPI)" },
  { value: "go", label: "Go" },
  { value: "vite-react", label: "Vite + React" },
  { value: "flutter", label: "Flutter" },
  { value: "custom", label: "Custom" },
];

const isStack = (value: string): value is TechStack => STACKS.some((s) => s.value === value);

/** Template-relative paths of every file under root, forward slashes, sorted. */
async function listTemplates(root: string, prefix = ""): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...(await listTemplates(root, rel)));
    else if (entry.isFile()) files.push(rel);
  }
  return files.sort();
}

/** The project path a template is written to: `gitignore` becomes `.gitignore`. */
const targetPath = (rel: string): string => (rel === "gitignore" ? ".gitignore" : rel);

/** Replaces known `{{TOKEN}}`s; unknown tokens stay for the agents that fill them later. */
function render(text: string, tokens: Record<string, string>): string {
  return text.replace(/\{\{([A-Z_]+)\}\}/g, (match, key: string) => tokens[key] ?? match);
}

/** Writes content unless the file exists; creates parent folders. Returns whether it wrote. */
async function writeNew(path: string, content: string): Promise<boolean> {
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(path, content, { encoding: "utf8", flag: "wx" });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}

/** Creates or merges `.claude/settings.json`; an unparseable file is left as it is. */
async function writeSettings(dir: string, stack: TechStack): Promise<{ state: InitResult["settings"]; error?: string }> {
  const path = join(dir, SETTINGS_PATH);
  let existing: string | undefined;
  try {
    existing = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  let content: string;
  try {
    content = buildSettings(stack, existing, await detectPackageManager(dir));
  } catch (error) {
    if (error instanceof SettingsParseError) return { state: "invalid", error: error.message };
    throw error;
  }
  if (existing !== undefined && content === existing) return { state: "unchanged" };
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, "utf8");
  return { state: existing === undefined ? "created" : "merged" };
}

/** `git init` unless dir already lies inside a work tree. Never commits. Returns the cause when git could not run. */
async function ensureGitRepo(dir: string): Promise<string | undefined> {
  try {
    if ((await runGit(["rev-parse", "--is-inside-work-tree"], dir)) === "true") return undefined;
  } catch {
    // not a work tree
  }
  try {
    await runGit(["init"], dir);
    return undefined;
  } catch (error) {
    const message = (error as Error).message;
    return /ENOENT/.test(message) ? "git not found" : message;
  }
}

const gitWarning = (cause: string): string =>
  `warning: could not run git init (${cause}). meto's agents commit their work: install git if needed and run \`git init\` in this folder before building.\n`;

/** Writes the 2.0 project skeleton into dir. Existing files are never overwritten, except that settings.json is merged. */
export async function initProject(dir: string, opts: InitOptions, templatesDir = DEFAULT_TEMPLATES): Promise<InitResult> {
  const tokens: Record<string, string> = {
    PROJECT_NAME: opts.name,
    TECH_STACK: getStackDescription(opts.stack, opts.customStack),
    DEFINITION_OF_DONE: getDefinitionOfDone(opts.stack, opts.customStack, await detectPackageManager(dir)),
    CODE_GUIDELINES_STACK: getCodeGuidelines(opts.stack, opts.customStack),
  };
  const written: string[] = [];
  const skipped: string[] = [];
  await mkdir(dir, { recursive: true });

  for (const rel of await listTemplates(templatesDir)) {
    const target = targetPath(rel);
    const content = basename(rel) === ".gitkeep" ? "" : render(await readFile(join(templatesDir, rel), "utf8"), tokens);
    (await writeNew(join(dir, target), content) ? written : skipped).push(target);
  }

  const settings = await writeSettings(dir, opts.stack);
  const invalid: string[] = [];
  if (settings.state === "invalid") invalid.push(SETTINGS_PATH);
  else (settings.state === "unchanged" ? skipped : written).push(SETTINGS_PATH);

  const rules = generateStackRules(opts.stack);
  if (rules !== undefined) {
    (await writeNew(join(dir, STACK_RULES_PATH), rules) ? written : skipped).push(STACK_RULES_PATH);
  }

  const gitProblem = await ensureGitRepo(dir);
  return { written, skipped, settings: settings.state, settingsError: settings.error, invalid, gitProblem };
}

interface InitArgs {
  dir?: string;
  name?: string;
  stack?: string;
  yes: boolean;
}

function parseArgs(args: string[]): InitArgs | string {
  const parsed: InitArgs = { yes: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--yes" || arg === "-y") parsed.yes = true;
    else if (arg === "--name" || arg === "--stack") {
      const value = args[++i];
      if (value === undefined || value.startsWith("--")) return `${arg} needs a value`;
      if (arg === "--name") parsed.name = value;
      else parsed.stack = value;
    } else if (arg.startsWith("-")) return `unknown option: ${arg}`;
    else if (parsed.dir === undefined) parsed.dir = arg;
    else return `init takes one folder; extra argument: ${arg}`;
  }
  return parsed;
}

/** Name, stack and custom stack text from the flags, asking for what is missing unless --yes. The optional custom stack text is asked only on a terminal. Undefined when cancelled. */
async function collectOptions(parsed: InitArgs, folderName: string, interactive: boolean): Promise<InitOptions | undefined> {
  let name = parsed.name;
  if (name === undefined && parsed.yes) name = folderName;
  if (name === undefined) {
    const answer = await p.text({
      message: "Project name",
      initialValue: folderName,
      validate: (v) => (v.trim() === "" ? "Enter a name" : undefined),
    });
    if (p.isCancel(answer)) return undefined;
    name = answer.trim();
  }

  let stack = parsed.stack as TechStack | undefined;
  if (stack === undefined && parsed.yes) stack = "custom";
  if (stack === undefined) {
    const answer = await p.select<TechStack>({ message: "Tech stack", options: STACKS });
    if (p.isCancel(answer)) return undefined;
    stack = answer;
  }

  let customStack: string | undefined;
  if (stack === "custom" && !parsed.yes && interactive) {
    const answer = await p.text({ message: "Describe your stack (optional)", defaultValue: "" });
    if (p.isCancel(answer)) return undefined;
    customStack = answer.trim() || undefined;
  }
  return { name, stack, customStack };
}

function summary(result: InitResult): string {
  const lines: string[] = [];
  if (result.written.length > 0) lines.push("Written:", ...result.written.map((f) => `  ${f}`));
  if (result.skipped.length > 0) lines.push("Skipped (already there):", ...result.skipped.map((f) => `  ${f}`));
  if (result.invalid.length > 0) {
    lines.push("Invalid (left unchanged):", ...result.invalid.map((f) => `  ${f}${result.settingsError ? ` (${result.settingsError})` : ""}`));
  }
  lines.push(
    "",
    "Next:",
    "  Run once per clone:",
    ...INSTALL_COMMANDS.map((c) => `    ${c}`),
    `  ${RESTART_NOTE}`,
    "  Then open Claude Code in this folder and describe the work you want done",
  );
  return lines.join("\n") + "\n";
}

const stdinIsTTY = (): boolean => process.stdin.isTTY === true;

/** `meto-cli init [dir] --name <n> --stack <preset|custom> --yes` */
export async function runInit(args: string[], cwd: string, isInteractive: () => boolean = stdinIsTTY): Promise<number> {
  const parsed = parseArgs(args);
  if (typeof parsed === "string") {
    process.stderr.write(parsed + "\n");
    return 1;
  }
  if (parsed.name !== undefined && parsed.name.trim() === "") {
    process.stderr.write("the project name cannot be empty\n");
    return 1;
  }
  if (parsed.stack !== undefined && !isStack(parsed.stack)) {
    process.stderr.write(`unknown stack: ${parsed.stack}\nvalid stacks: ${STACKS.map((s) => s.value).join(", ")}\n`);
    return 1;
  }
  const dir = resolve(cwd, parsed.dir ?? ".");
  if (await isLegacyProject(dir)) {
    process.stderr.write(MIGRATE_HINT + "\n");
    return 1;
  }
  const interactive = isInteractive();
  if (!parsed.yes && (parsed.name === undefined || parsed.stack === undefined) && !interactive) {
    process.stderr.write("meto: pass --name and --stack, or --yes\n");
    return 1;
  }
  const opts = await collectOptions(parsed, basename(dir), interactive);
  if (opts === undefined) {
    p.cancel("Cancelled.");
    return 1;
  }

  let result: InitResult;
  try {
    result = await initProject(dir, opts);
  } catch (error) {
    process.stderr.write(`init failed: ${(error as Error).message}\n`);
    return 1;
  }
  if (result.settings === "invalid") {
    process.stderr.write(
      `${SETTINGS_PATH} is invalid and was left unchanged: ${result.settingsError ?? "it cannot be merged"}. Fix it and run meto-cli init again to enable the meto plugin.\n`,
    );
  }
  if (result.gitProblem !== undefined) process.stderr.write(gitWarning(result.gitProblem));
  process.stdout.write(summary(result));
  const gateNote = await missingGateNote(dir);
  if (gateNote !== undefined) process.stdout.write(`\n${gateNote}\n`);
  return 0;
}
