import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkGate } from "../../src/cli/doctor/gate.js";
import { parseGateCommands } from "../../src/cli/gate-checks.js";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "meto-dgate-"));
  await mkdir(join(root, "ai/workflows"), { recursive: true });
});
afterEach(() => rm(root, { recursive: true, force: true }));

/** What doctor says about a Gate of these lines, given the package scripts (undefined: no package.json). */
async function problems(gate: string[], scripts?: Record<string, string>, bom = ""): Promise<string> {
  await writeFile(join(root, "ai/workflows/definition-of-done.md"), `# DoD\n\n## Gate\n${gate.join("\n")}\n`);
  if (scripts) await writeFile(join(root, "package.json"), bom + JSON.stringify({ scripts }));
  return (await checkGate(root)).filter((f) => !f.note).map((f) => f.problem).join("\n");
}

/** What doctor says it can't tell about the Gate. */
const notes = async (): Promise<string> => (await checkGate(root)).filter((f) => f.note).map((f) => f.problem).join("\n");

describe("parseGateCommands", () => {
  it("reads a definition of done that starts with a byte-order mark", () => {
    expect(parseGateCommands("\uFEFF## Gate\nnpm test\n")).toEqual(["npm test"]);
  });

  it("reads commands in a code fence, a numbered list or a checklist, and skips a placeholder", () => {
    const md = "## Gate\n```bash\nnpm run lint\n```\n1. npm test\n- [ ] npm run build\n<one command per line>\n";
    expect(parseGateCommands(md)).toEqual(["npm run lint", "npm test", "npm run build"]);
  });
});

describe("a Gate that tests nothing", () => {
  it("is not hidden by the placeholder meto prints", async () => {
    expect(await problems(["<one command per line, each exits 0 when the work is good; include the test command>"])).toContain("no Gate section");
  });
  // Certain: every command is a linter, a compiler, a build or the shell's own.
  for (const command of [
    "npx eslint src tests", "ruff check tests", "echo no tests yet", "npx tsc -p tests", "cargo check && cargo build", "cargo build --bin test", "cargo clippy -- -D warnings",
    "deno check main.ts", "composer validate", "npm install -D vitest", "npx playwright install", "docker build -t test .", "mypy tests", "python -m mypy tests", "cp .env.test .env",
    "dart analyze lib test", "uvx ruff check test", "npx standard lib test", "uv sync --group test", "npx next build", "go build ./...", "go vet ./...", "dotnet build", "mvn compile", "npm ci",
    'test -z "$(gofmt -l .)"', "test -f .env && npm run build", "[ -d dist ]", "gofmt -l .", "pnpm tsc --noEmit", "npx vite build",
  ]) {
    it(`is seen in \`${command}\``, async () => {
      expect(await problems([command], { build: "next build" })).toContain("runs no tests");
      expect(await notes()).toBe("");
    });
  }
  it("is seen when every line is one of those", async () => {
    expect(await problems(['test -z "$(gofmt -l .)"', "go vet ./...", "go build ./..."])).toBe("The Gate runs no tests.");
  });
});

describe("a Gate with a test command", () => {
  for (const command of [
    "mvn verify", "mvn package", "mvn -q -B verify", "./gradlew check", "./gradlew build", "gradle build", "./gradlew :app:testDebugUnitTest", "make check", "make test", "make lint test", "just check", "tox", "tox -e py311", "nox",
    "cargo test", "cargo nextest run", "dotnet test", "swift test", "sbt test", "zig build test", "deno test", "flutter test", "cd api && go test ./...", "ctest --test-dir build", "cmake --build build --target test", "ninja -C build test",
    "node --test", "node test/run.js", "npx tsx --test tests/a.ts", "CI=1 npm test", "npm test --ws", "npm exec -- vitest run", "npx vitest run build", "npx jest --ci", "npx cypress run", "npx playwright test",
    "yarn vitest run", "yarn run vitest", "yarn workspace web test", "pnpm exec jest", "pnpm vitest run", "pnpm jest", "pnpm ng test", "bun run vitest", "bun test",
    "npx turbo run test", "npx turbo lint test", "npx nx run-many -t test", "npx nx affected --target=test", "npx react-scripts test", "npx jasmine", "npx qunit", "npx wtr", "npx web-test-runner", "npx uvu tests", "npx tsd",
    "python -m pytest -q", "pytest ci", "pytest -x tests/", "python -m pytest -x tests/unit", "uv run pytest -x tests/", "poetry run python -m pytest", ".venv/bin/python -m pytest", ".venv\\Scripts\\python.exe -m pytest", "py -m pytest", "python -m unittest discover", "python manage.py test", "coverage run -m pytest",
    "bundle exec rspec", "bundle exec rake test", "php artisan test", "php vendor/bin/phpunit", "bin/rails test", "bats test/", "elm-test", "gotestsum",
    "bash scripts/test.sh", "bash -x scripts/test.sh", "./scripts/test", 'bash -c "npm run x; pytest"', "docker compose run web pytest", "(cd app && npm test)",
  ]) {
    it(`gets no remark: \`${command}\``, async () => {
      expect(await problems([command], { test: "vitest run" })).toBe("");
      expect(await notes()).toBe("");
    });
  }
});

describe("a Gate meto can't read", () => {
  for (const command of ["./ci.sh", "make all", "just ci", "pre-commit run --all-files", "npm run ci", "npx nx affected", "npm run build --workspace=web"]) {
    it(`gets a note, not a problem: \`${command}\``, async () => {
      expect(await problems([command, "npx tsc"], { ci: "node ci.mjs" })).toBe("");
      expect(await notes()).toContain(command);
      expect(await notes()).not.toContain("npx tsc");
    });
  }
  it("gets no note when another command runs the tests", async () => {
    expect(await problems(["./ci.sh", "pytest"])).toBe("");
    expect(await notes()).toBe("");
  });
});

describe("package scripts", () => {
  it("are followed through scripts that call scripts", async () => {
    const scripts = { check: "npm run lint && npm test", lint: "eslint .", test: "vitest run --passWithNoTests" };
    expect(await problems(["npm run check"], scripts)).toContain("passes when there are no tests");
    expect(await problems(["npm run check"], { ...scripts, test: "vitest run" })).toBe("");
  });
  it("that call each other do not hang doctor", async () => {
    expect(await problems(["npm run a"], { a: "npm run b", b: "npm run a" })).toContain("runs no tests");
  });
  it("are read from a package.json with a byte-order mark", async () => {
    expect(await problems(["npm run lint", "npm test"], { test: "vitest run" }, "\uFEFF")).toContain("`npm run lint`");
  });
  it("missing in a chained command are reported", async () => {
    expect(await problems(["yarn lint && yarn test"], {})).toContain("no such script");
  });
  for (const command of ["npm test -w web", "npm run build --workspace=web && npm test -w web", "npm test --prefix api", "pnpm --filter web test", "pnpm -r test", "yarn run vitest", "bun run scripts/test.ts && bun test"]) {
    it(`are not guessed for \`${command}\``, async () => expect(await problems([command], {})).not.toContain("no such script"));
  }
});

describe("a Gate command that cannot fail", () => {
  for (const command of ["npm test || true", "npm test || exit 0"]) {
    it(`is reported: \`${command}\``, async () => expect(await problems([command], { test: "vitest run" })).toContain("ignores"));
  }
  it("is reported when --if-present skips a missing script", async () => {
    expect(await problems(["npm test --if-present"], {})).toContain("skips");
    expect(await problems(["npm test --if-present"], { test: "vitest run" })).toBe("");
  });
});

const TEST = { test: "vitest run" };

describe("a test script", () => {
  for (const body of ['echo "no tests" && exit 0', "exit 0", "true", "", "eslint .", "npm run lint", "tsc -p tsconfig.test.json"]) {
    it(`is judged by the script, not its name: "${body}"`, async () => expect(await problems(["npm test"], { test: body, lint: "eslint ." })).toContain("runs no tests"));
  }
  for (const body of ["node scripts/all.js", "./run-everything.sh", "run-s lint test:unit", "npm-run-all test:*", 'concurrently "npm:lint" "npm:test"', "npm run test:unit"]) {
    it(`gives a test script it can't read the benefit of the doubt: "${body}"`, async () => expect(await problems(["npm test"], { test: body, "test:unit": "vitest run" })).toBe(""));
  }
});

describe("a missing script or package.json", () => {
  for (const command of ["bun run test", "bun run lint", "yarn run typecheck", "yarn lint", "pnpm typecheck", "npm run-script lint", "npm run constructor"]) {
    it(`is reported: \`${command}\``, async () => expect(await problems([command, "vitest run"], {})).toContain("no such script"));
  }
  it("is not claimed for a tool, a file or the package manager's own commands", async () => {
    for (const command of ["yarn run ng build", "yarn typedoc", "pnpm svelte-kit sync", "yarn tsc --noEmit", "pnpm install", "pnpm audit", "bun run src/check.ts", "bun build ./a.ts", "(cd app && npm run lint)", 'pnpm run "/^test/"']) {
      expect(await problems([command, "npm test"], TEST), command).toBe("");
    }
  });
  it("after a folder change in parentheses is seen again", async () => {
    expect(await problems(["(cd app && npm run lint) && npm run build", "npm test"], TEST)).toContain("`build`");
  });
  it("is reported when there is no package.json, or a broken one", async () => {
    expect(await problems(["npm test"])).toContain("no package.json");
    await writeFile(join(root, "package.json"), "{ broken");
    expect(await problems(["npm test"])).toContain("not valid JSON");
    expect(await problems(["pytest"])).toBe("");
  });
  it("does not break on a script that is not text", async () => {
    await writeFile(join(root, "package.json"), '{"scripts":{"test":5}}');
    expect(await problems(["npm test"])).toContain("no such script");
  });
});

describe("a commented-out Gate line", () => {
  it("is not a command, so it is no test either", async () => {
    expect(parseGateCommands("## Gate\nnpx tsc\n# npm test (none yet)\n```\n  # pytest\n```\n#go test\n")).toEqual(["npx tsc"]);
    for (const line of ["# npm test (no tests yet)", "- # pytest", "#go test ./..."]) {
      expect(await problems(["npx tsc --noEmit", line], {}), line).toContain("runs no tests");
    }
    expect(await problems(["npm test"], { test: "# vitest run" })).toContain("runs no tests");
  });
});

describe("a Gate command that hides its result", () => {
  for (const command of ["npm test; exit 0", "npm test; true", "npm test || echo failed", "npm test || true # for now", "(npm test || true)", "npx eslint . || true", "npm run lint || true", "rm -rf coverage; npx jest || true", "rm -rf dist && npm test || true", "mkdir -p out && npm test || true"]) {
    it(`is reported: \`${command}\``, async () => expect(await problems([command, "npm test"], { ...TEST, lint: "eslint ." })).toContain("ignores"));
  }
  for (const command of ["npm test -- --passWithNoTests=false", "npm test || exit 1", "npm test || (echo failed && exit 1)", "echo start; npm test", "npm run clean && npm test", "npm run clean || true; npm test", "cp .env.example .env || true; npm test", "pkill node || true && npm test"]) {
    it(`is not claimed: \`${command}\``, async () => expect(await problems([command], { ...TEST, clean: "rm -rf dist || true", pretest: "cp a b || true" })).toBe(""));
  }
});
