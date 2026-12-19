/** Reads a shell command well enough to say which package scripts it runs and whether it runs tests. */

const MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
/** Options that make a package manager work in another folder, whose scripts are not read. */
const OTHER_FOLDER = /^(-w|-C|-F|-r|--(workspaces?|prefix|filter|recursive|cwd|dir)(=.*)?)$/;
const TEST_PROGRAMS = new Set(["vitest", "jest", "pytest", "mocha", "ava", "playwright", "cypress", "unittest", "rspec", "phpunit", "ctest", "tox", "nox", "tap"]);
/** Tools where a `test`, `check` or `verify` task runs the tests. */
const BUILD_TOOLS = new Set(["go", "cargo", "flutter", "dart", "deno", "dotnet", "mvn", "mvnw", "gradle", "gradlew", "make", "just", "task", "mix", "swift", "composer", "rake", "bazel"]);
const TEST_TASK = /^(.*:)?(test|tests|check|verify)([-:_].*)?$/;
const TEST_SCRIPT = /^(t|tests?)(:.*)?$/;
/** What may stand before the program that really runs. */
const RUNNERS: readonly string[][] = [["npx"], ["bunx"], ["pnpm", "exec"], ["pnpm", "dlx"], ["npm", "exec"], ["yarn"], ["uv", "run"], ["poetry", "run"], ["bundle", "exec"], ["python", "-m"], ["python3", "-m"], ["cross-env"]];

const isAssignment = (token: string): boolean => /^\w+=/.test(token);

/** The words of one command, without leading `NAME=value` settings and anything after `--`. */
function words(part: string): string[] {
  const all = part.trim().split(/\s+/).filter((t) => t !== "");
  const start = all.findIndex((t) => !isAssignment(t));
  if (start < 0) return [];
  const end = all.indexOf("--");
  return all.slice(start, end < 0 ? undefined : end);
}

export interface ScriptCall {
  name: string;
  /** False when the same words could also start an installed tool or a file (`yarn run x`, `bun run x`). */
  certain: boolean;
}

/** The package script a command runs from the project folder, or undefined. `bun test` is Bun's own runner. */
export function scriptCall(part: string): ScriptCall | undefined {
  const [manager, ...rest] = words(part);
  if (!MANAGERS.has(manager) || rest.some((t) => OTHER_FOLDER.test(t))) return undefined;
  const [first, second] = rest.filter((t) => !t.startsWith("-"));
  if ((first === "test" || first === "t") && manager !== "bun") return { name: "test", certain: true };
  if (first === "run" && second !== undefined) return { name: second, certain: manager === "npm" || manager === "pnpm" };
  return undefined;
}

/** The program without its folder and Windows ending: `./gradlew.bat` is `gradlew`. */
const programName = (token = ""): string => token.replace(/^.*[\\/]/, "").replace(/\.(exe|cmd|bat)$/i, "");

/** Whether one command runs tests by itself, going by its program and task, not by any word in it. */
export function runsTests(part: string): boolean {
  let tokens = words(part);
  if (MANAGERS.has(tokens[0]) && tokens.slice(1).some((t) => TEST_SCRIPT.test(t))) return true;
  for (const prefix of RUNNERS) {
    if (!prefix.every((t, i) => tokens[i] === t)) continue;
    tokens = tokens.slice(prefix.length).filter((t, i, all) => !(t.startsWith("-") || isAssignment(t)) || all.slice(0, i).some((x) => !x.startsWith("-") && !isAssignment(x)));
    break;
  }
  const program = programName(tokens[0]);
  if (TEST_PROGRAMS.has(program)) return true;
  if (program === "node") return tokens.includes("--test");
  return BUILD_TOOLS.has(program) && tokens.slice(1).some((t) => TEST_TASK.test(t));
}

/** The commands in a chain. After a `cd` the rest runs in another folder, so `here` is false. */
export function splitCommand(command: string): { part: string; here: boolean }[] {
  let here = true;
  return command.split(/&&|\|\||[;|]/).map((raw) => {
    const part = raw.trim();
    const entry = { part, here };
    if (/^cd\s/.test(part)) here = false;
    return entry;
  });
}
