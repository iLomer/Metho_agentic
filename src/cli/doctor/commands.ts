/** Reads a shell command well enough to say which package script it runs and whether it runs tests. */

const MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
/** Options that make a package manager work in another folder, whose scripts are not read. */
const OTHER_FOLDER = /^(-w|-C|-F|-r|--(ws|workspaces?|prefix|filter|recursive|cwd|dir)(=.*)?)$/;
/** The package managers' own commands: `pnpm audit` is not a script. */
const OWN_COMMANDS = new Set(
  "add audit bin cache ci config create dedupe deploy dlx exec fetch global i import info init install link list ls npm node outdated pack patch prune publish rebuild remove rm self-update set store up update upgrade version why workspace workspaces x".split(" "),
);

const TEST_PROGRAMS = new Set("vitest jest pytest mocha ava playwright cypress unittest rspec phpunit pest ctest tox nox tap karma gotestsum".split(" "));
/** Programs that never run tests, whatever words follow them. */
const NO_TESTS = new Set(
  ("echo printf true false : exit cd ls cat cp mv rm mkdir touch git " +
    "eslint standard oxlint stylelint biome prettier tsc vue-tsc svelte-check ruff mypy pyright flake8 pylint black isort rubocop golangci-lint shellcheck").split(" "),
);
/** Tools whose other tasks also run the tests. */
const TASKS: Record<string, RegExp> = {
  make: /^(check|verify|tests)$/,
  just: /^(check|verify|tests)$/,
  task: /^(check|verify|tests)$/,
  mvn: /^(verify|package|install|deploy|integration-test)$/,
  zig: /^test$/,
  cmake: /^(test|check)$/,
  gradle: /(^|:)(check|build|test\w*|\w+Test)$/,
};
const ALIAS: Record<string, string> = { mvnw: "mvn", gradlew: "gradle", gmake: "make" };
const TESTS_SKIPPED = /\s-D(skipTests|maven\.test\.skip)(?!=false)|\s(-x|--exclude-task)\s+\S*test|\s--(no-run|listTests|collect-only|version|help)\b/;

/** `test`, `test:unit`, `unit:test`, `npm:test`. */
const TEST_WORD = /^(.*:)?(test|nextest|spec)([:_-].*)?$/;
const PLAIN_OR_PLURAL = /^(.*:)?(t|tests?)([:_-].*)?$/;
/** A script file named after tests: `scripts/test.sh`, `run-tests.mjs`. */
const TEST_FILE = /^[^.](?:.*[-_.])?tests?([-_.].*)?\.(sh|[cm]?[jt]s|py|rb|ps1|bat|cmd)$|^tests?([-_.].*)?\.(sh|[cm]?[jt]s|py|rb|ps1|bat|cmd)$/;
/** Programs that run several tasks in one go: `turbo lint test`. */
const MANY_TASKS = new Set(["run-s", "run-p", "npm-run-all", "npm-run-all2", "concurrently", "turbo", "nx", "lerna"]);
/** As the first word after a program: it does something else. */
const IN_TEST_FOLDER = /^(\.\/)?tests?\/.*\.([cm]?[jt]s|py|rb|php)$/;
const OTHER_TASK = new Set(["build", "lint", "ci", "i", "audit", "format", "fmt", "compile", "analyze", "sync"]);

/** The words of one command, without quotes, parentheses and leading `NAME=value` settings. */
function words(part: string): string[] {
  const all = part.replace(/["'()]/g, " ").trim().split(/\s+/).filter((t) => t !== "");
  const start = all.findIndex((t) => !/^\w+=/.test(t));
  return start < 0 ? [] : all.slice(start);
}

const baseName = (token = ""): string => token.replace(/^.*[\\/]/, "");
/** A program without its folder and Windows ending: `./gradlew.bat` is `gradle`. */
const programName = (token = ""): string => {
  const name = baseName(token).replace(/\.(exe|cmd|bat)$/i, "");
  return ALIAS[name] ?? name;
};

/** The program that really runs: `npx eslint src` is eslint, `pnpm exec tsc` is tsc, `python -m mypy` is mypy. */
function program(tokens: string[]): { name: string; args: string[] } {
  const [first, ...rest] = tokens;
  const name = programName(first);
  const runner =
    /^(npx|bunx|uvx|cross-env)$/.test(name) ||
    (/^(uv|poetry|pipenv|bundle)$/.test(name) && /^(run|exec)$/.test(rest[0] ?? "")) ||
    (MANAGERS.has(name) && /^(exec|dlx|x)$/.test(rest[0] ?? "")) ||
    (/^(python[\d.]*|py)$/.test(name) && rest[0] === "-m");
  if (!runner) return { name, args: rest };
  const after = rest.slice(/^(npx|bunx|uvx|cross-env)$/.test(name) ? 0 : 1);
  const next = after.findIndex((t) => !t.startsWith("-") && !/^\w+=/.test(t));
  return next < 0 ? { name, args: [] } : program(after.slice(next));
}

/** Whether a command runs tests by itself. `unknown`: a program meto does not know. */
export type Verdict = "yes" | "no" | "unknown";

export function runsTests(part: string): Verdict {
  const { name, args } = program(words(part));
  if (name === "" || NO_TESTS.has(name)) return "no";
  if (MANAGERS.has(name) && NO_TESTS.has(args.find((t) => !t.startsWith("-") && t !== "run") ?? "")) return "no";
  if (TESTS_SKIPPED.test(part)) return "no";
  const plain = args.filter((t) => !t.startsWith("-"));
  if (Object.hasOwn(TASKS, name) && plain.some((t) => TASKS[name].test(t) || TEST_WORD.test(t))) return "yes";
  if (args.some((t) => /^(install|uninstall|add)$/.test(t))) return "no";
  // Before the other tasks: in `ctest --test-dir build`, build is a folder.
  if (TEST_PROGRAMS.has(name) || TEST_FILE.test(name) || name === "test") return "yes";
  if (OTHER_TASK.has(plain[0]) && !MANY_TASKS.has(name)) return "no";
  if (/^(node|tsx)$/.test(name) && args.includes("--test")) return "yes";
  if (MANAGERS.has(name) && plain.some((t) => PLAIN_OR_PLURAL.test(t))) return "yes";
  return plain.some((t) => TEST_PROGRAMS.has(baseName(t)) || TEST_WORD.test(t) || TEST_FILE.test(baseName(t)) || IN_TEST_FOLDER.test(t)) ? "yes" : "unknown";
}

/** Several commands together: one that runs tests is enough. */
export const together = (verdicts: Verdict[]): Verdict =>
  verdicts.includes("yes") ? "yes" : verdicts.includes("unknown") ? "unknown" : "no";

export const isTestName = (script: string): boolean => PLAIN_OR_PLURAL.test(script);
/** A linter, compiler or test runner, which a package manager can start without a script. */
export const isKnownTool = (name: string): boolean => NO_TESTS.has(name) || TEST_PROGRAMS.has(name);

export interface ScriptCall {
  name: string;
  /** True for `yarn lint` and `bun run lint`, which start an installed tool when there is no such script. */
  maybeTool: boolean;
}

/** The package script a command runs in its folder, or undefined. `bun test` and `bun build` are Bun's own. */
export function scriptCall(part: string): ScriptCall | undefined {
  const [manager, ...all] = words(part);
  const rest = all.includes("--") ? all.slice(0, all.indexOf("--")) : all;
  if (!MANAGERS.has(manager) || rest.some((t) => OTHER_FOLDER.test(t))) return undefined;
  const [first, second] = rest.filter((t) => !t.startsWith("-"));
  if (first === undefined) return undefined;
  if (first === "run" || first === "run-script") {
    const file = /[\\/]|\.[cm]?[jt]sx?$/.test(second ?? "");
    return second === undefined || file ? undefined : { name: second, maybeTool: manager === "yarn" || manager === "bun" };
  }
  if (manager === "bun" && (first === "test" || first === "build")) return undefined;
  if (first === "test" || (first === "t" && manager !== "yarn" && manager !== "bun")) return { name: "test", maybeTool: false };
  return manager === "npm" || OWN_COMMANDS.has(first) || /[\\/.]/.test(first) ? undefined : { name: first, maybeTool: true };
}

/** The command without a trailing `# comment`. */
export const withoutComment = (command: string): string => command.replace(/(^|\s)#.*$/, "").trim();

/** The commands in a chain. Between a `cd` and the end of its parentheses they run in another folder: `here` is false. */
export function splitCommand(command: string): { part: string; here: boolean }[] {
  const raw = withoutComment(command).match(/(?:"[^"]*"|'[^']*'|[^;&|"']|(?<!&)&(?!&))+/g) ?? [];
  let here = true;
  let inside = false;
  return raw.map((text) => {
    const part = text.trim();
    if (part.startsWith("(")) inside = true;
    if (/^\(?\s*cd\s/.test(part)) here = false;
    const entry = { part, here };
    if (inside && part.endsWith(")")) {
      here = true;
      inside = false;
    }
    return entry;
  });
}
