/**
 * Says whether a shell command runs tests, and which package script it calls.
 * "no" is only for programs listed here that never test. When in doubt the answer is "unknown": doctor does not guess.
 */

const set = (names: string): ReadonlySet<string> => new Set(names.split(" "));

const MANAGERS = set("npm pnpm yarn bun");
/** Options that make a package manager work in another folder, whose scripts are not read. */
const OTHER_FOLDER = /^(-w|-C|-F|-r|--(ws|workspaces?|prefix|filter|recursive|cwd|dir)(=.*)?)$/;

/** Shell commands that check nothing. `test` and `[` are the shell's own: they look at files and text. */
const SHELL = set("echo printf true false : exit cd pushd popd ls cat cp mv rm rimraf mkdir touch chmod sleep kill pkill git test [ [[");
const LINTERS = set(
  "eslint standard oxlint stylelint biome prettier tsc vue-tsc svelte-check ruff mypy pyright flake8 pylint black isort rubocop golangci-lint gofmt goimports staticcheck shellcheck",
);
/** Programs with many tasks: only these tasks surely run no tests. */
const TASKS_WITHOUT_TESTS: Record<string, ReadonlySet<string>> = {
  npm: set("install i ci add audit"),
  pnpm: set("install i add audit"),
  yarn: set("install add audit"),
  bun: set("install i add build"),
  cargo: set("build check clippy fmt doc"),
  go: set("build vet fmt mod generate install"),
  dotnet: set("build restore format"),
  deno: set("check lint fmt cache"),
  dart: set("analyze format pub"),
  flutter: set("analyze build pub"),
  composer: set("install validate check-platform-reqs audit"),
  mvn: set("compile"),
  docker: set("build pull"),
  uv: set("sync lock pip"),
  next: set("build lint"),
  vite: set("build"),
  astro: set("build check"),
  playwright: set("install install-deps"),
  cypress: set("install verify"),
};
/** Tasks that run the tests although their name does not say so. */
const TASKS_WITH_TESTS: Record<string, ReadonlySet<string>> = {
  make: set("check verify"),
  just: set("check verify"),
  task: set("check verify"),
  mvn: set("verify package install deploy integration-test"),
  gradle: set("check build"),
};
const ALIAS: Record<string, string> = { mvnw: "mvn", gradlew: "gradle", gmake: "make" };
/** Any mention of tests: `vitest`, `test:unit`, `scripts/test.sh`, `pytest`, `--target=test`. Not `latest`. */
const MENTIONS_TESTS = /(?<!la|con|at)tests?(?![a-z])|test[A-Z\d_-]|Test|\b(jest|mocha|ava|cypress|playwright|rspec|spec|tox|nox|karma|jasmine|qunit|wtr|uvu|tsd|bats|pest|phpunit|gotestsum|ctest|nextest)\b/;

/** The words of one command, without quotes, parentheses and leading `NAME=value` settings. */
function words(part: string): string[] {
  const all = part.replace(/["'()]/g, " ").trim().split(/\s+/).filter((t) => t !== "");
  const start = all.findIndex((t) => !/^\w+=/.test(t));
  return start < 0 ? [] : all.slice(start);
}

/** A program without its folder and Windows ending: `./gradlew.bat` is `gradle`. */
function programName(token = ""): string {
  const name = token.replace(/^.*[\\/]/, "").replace(/\.(exe|cmd|bat)$/i, "");
  return ALIAS[name] ?? name;
}

interface Program {
  name: string;
  args: string[];
  /** Called by a path: `./scripts/test` is not the shell's `test`. */
  path: boolean;
}

/** The program that really runs: `npx eslint src` is eslint, `pnpm exec tsc` is tsc, `python -m mypy` is mypy. */
function program([first = "", ...rest]: string[]): Program {
  const name = programName(first);
  const found = { name, args: rest, path: /[\\/]/.test(first) };
  const direct = /^(npx|bunx|uvx|cross-env)$/.test(name);
  const withWord =
    (/^(uv|poetry|pipenv|bundle)$/.test(name) && /^(run|exec)$/.test(rest[0] ?? "")) ||
    (MANAGERS.has(name) && /^(exec|dlx|x)$/.test(rest[0] ?? "")) ||
    (/^(python[\d.]*|py)$/.test(name) && rest[0] === "-m");
  // `yarn tsc` and `pnpm run eslint` start the tool when there is no such script.
  const tool = MANAGERS.has(name) ? rest.findIndex((t) => LINTERS.has(t)) : -1;
  if (tool === 0 || (tool === 1 && rest[0] === "run")) return program(rest.slice(tool));
  if (!direct && !withWord) return found;
  const after = rest.slice(direct ? 0 : 1);
  const next = after.findIndex((t) => !t.startsWith("-") && !/^\w+=/.test(t));
  return next < 0 ? found : program(after.slice(next));
}

export type Verdict = "yes" | "no" | "unknown";

/** Whether one command runs tests by itself. */
export function runsTests(part: string): Verdict {
  const { name, args, path } = program(words(part));
  if (name === "" || (SHELL.has(name) && !path) || LINTERS.has(name)) return "no";
  const tasks = args.filter((t) => !t.startsWith("-"));
  if (TASKS_WITHOUT_TESTS[name]?.has(tasks[0])) return "no";
  if (tasks.some((t) => TASKS_WITH_TESTS[name]?.has(t))) return "yes";
  return MENTIONS_TESTS.test([name, ...args].join(" ")) ? "yes" : "unknown";
}

/** Several commands together: one that runs tests is enough. */
export const together = (verdicts: Verdict[]): Verdict =>
  verdicts.includes("yes") ? "yes" : verdicts.includes("unknown") ? "unknown" : "no";

/** Names a project gives to its own checks, so without such a script the command fails. */
const CHECK_NAME = /^(test|tests|lint|build|typecheck|type-check|format|e2e)([:_-].*)?$/;
export const isTestName = (script: string): boolean => /^(t|tests?|e2e)([:_-].*)?$/.test(script);

export interface ScriptCall {
  name: string;
  /** False for `yarn typedoc`, which may start an installed tool instead of a script. */
  certain: boolean;
}

/** The package script a command runs in its folder, or undefined. `bun test` and `bun build` are Bun's own. */
export function scriptCall(part: string): ScriptCall | undefined {
  const [manager, ...all] = words(part);
  const rest = all.includes("--") ? all.slice(0, all.indexOf("--")) : all;
  if (!MANAGERS.has(manager) || rest.some((t) => OTHER_FOLDER.test(t))) return undefined;
  const [first = "", second = ""] = rest.filter((t) => !t.startsWith("-"));
  if (first === "run" || first === "run-script") {
    // `bun run a.ts` runs a file, `pnpm run "/^test/"` every script that matches.
    if (second === "" || /[\\/]|\.[cm]?[jt]sx?$/.test(second)) return undefined;
    return { name: second, certain: manager === "npm" || manager === "pnpm" || CHECK_NAME.test(second) };
  }
  if (manager === "bun" && (first === "test" || first === "build")) return undefined;
  if (first === "test" || (first === "t" && (manager === "npm" || manager === "pnpm"))) return { name: "test", certain: true };
  if (manager === "npm" || first === "" || TASKS_WITHOUT_TESTS[manager].has(first)) return undefined;
  return { name: first, certain: CHECK_NAME.test(first) };
}

/** Whether a command checks the work: a test, a linter, a build. Its failure must not be hidden. */
export function isCheck(part: string): boolean {
  const { name, args } = program(words(part));
  const call = scriptCall(part);
  if (call !== undefined) return CHECK_NAME.test(call.name);
  const task = args.find((t) => !t.startsWith("-")) ?? "";
  return LINTERS.has(name) || runsTests(part) === "yes" || /^(build|check|vet|clippy|lint)$/.test(task);
}

/** The command without a `# comment`. */
export const withoutComment = (command: string): string => command.replace(/(^|\s)#.*$/, "").trim();

/** The commands in a chain. Between a `cd` and the end of its parentheses they run in another folder: `here` is false. */
export function splitCommand(command: string): { part: string; here: boolean }[] {
  const raw = withoutComment(command).match(/(?:"[^"]*"|'[^']*'|[^;&|"']|(?<!&)&(?!&))+/g) ?? [];
  let here = true;
  let inside = false;
  return raw.map((text) => {
    const part = text.trim();
    if (part.startsWith("(")) inside = true;
    if (/^\(?\s*(cd|pushd)\s/.test(part)) here = false;
    const entry = { part, here };
    if (inside && part.endsWith(")")) {
      here = true;
      inside = false;
    }
    return entry;
  });
}
