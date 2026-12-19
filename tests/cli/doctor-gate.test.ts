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
  return (await checkGate(root)).map((f) => f.problem).join("\n");
}

describe("parseGateCommands", () => {
  it("reads commands in a code fence, a numbered list or a checklist, and skips a placeholder", () => {
    const md = "## Gate\n```bash\nnpm run lint\n```\n1. npm test\n- [ ] npm run build\n<one command per line>\n";
    expect(parseGateCommands(md)).toEqual(["npm run lint", "npm test", "npm run build"]);
  });
});

describe("a Gate that tests nothing", () => {
  it("is not hidden by the placeholder meto prints", async () => {
    expect(await problems(["<one command per line, each exits 0 when the work is good; include the test command>"])).toContain("no Gate section");
  });
  for (const command of ["npx eslint src tests", "ruff check tests", "echo no tests yet", "npx tsc -p tests"]) {
    it(`is seen in \`${command}\``, async () => expect(await problems([command])).toContain("runs no tests"));
  }
  for (const command of [
    "mvn verify", "./gradlew check", "make check", "make test", "tox", "cargo test", "dotnet test", "node --test", "python -m pytest -q", "uv run pytest",
    "./mvnw -B test", "bundle exec rspec", "yarn vitest run", "pnpm exec jest", "CI=1 npm test", "cd api && go test ./...", "deno test",
  ]) {
    it(`is not claimed for \`${command}\``, async () => expect(await problems([command], { test: "vitest run" })).toBe(""));
  }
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

describe("what a Gate command really runs", () => {
  for (const command of [
    "cargo check && cargo build", "deno check main.ts", "composer check-platform-reqs", "cargo build --bin test", "npx playwright install", "npm install -D vitest",
    "docker build -t test .", "mypy tests", "cp .env.test .env", "echo run the test", "mvn verify -DskipTests", "dart analyze lib test", "uvx ruff check test", "npx standard lib test", "uv sync --group test", "cargo test --no-run", "npx jest --listTests", "npx vitest --version", "pytest --collect-only", "gradle build -x test",
  ]) {
    it(`is no test: \`${command}\``, async () => expect(await problems([command])).toContain("runs no tests"));
  }
  for (const command of [
    "npx turbo lint test", "ctest --test-dir build", "npx vitest run build", "pytest ci", "php vendor/bin/phpunit", "node test/run.js", "./scripts/test", "zig build test", "cmake --build build --target test", "npx tsx --test tests/a.ts", "gotestsum", "npm test --ws", "pnpm vitest run", "pnpm jest", "npx turbo run test", "npx react-scripts test", "uv run python -m pytest", "poetry run python -m pytest", ".venv/bin/python -m pytest",
    ".venv\\Scripts\\python.exe -m pytest", "py -m pytest", "python manage.py test", "php artisan test", "bin/rails test", "bash scripts/test.sh", "(cd app && npm test)",
    "bun run vitest", "yarn run vitest", "npm exec -- vitest run", "npx nx run-many -t test", "cargo nextest run", "mvn package", "gradle build", "docker compose run web pytest",
    "yarn workspace web test", 'bash -c "npm run x; pytest"', "./gradlew :app:testDebugUnitTest", "node --test",
  ]) {
    it(`is a test, and nothing else is wrong: \`${command}\``, async () => expect(await problems([command], {})).toBe(""));
  }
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
  it("is not claimed for an installed tool, a file or the package manager's own commands", async () => {
    await mkdir(join(root, "node_modules/.bin"), { recursive: true });
    await writeFile(join(root, "node_modules/.bin/ng"), "");
    await writeFile(join(root, "package.json"), JSON.stringify({ scripts: TEST, devDependencies: { typedoc: "1" } }));
    for (const command of ["yarn run ng build", "yarn typedoc", "yarn tsc --noEmit", "pnpm install", "pnpm audit", "bun run src/check.ts", "bun build ./a.ts", "(cd app && npm run lint)"]) {
      expect(await problems([command, "npm test"]), command).toBe("");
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
  for (const command of ["npm test; exit 0", "npm test; true", "npm test || echo failed", "npm test || true # for now", "(npm test || true)"]) {
    it(`is reported: \`${command}\``, async () => expect(await problems([command], TEST)).toContain("ignores"));
  }
  for (const command of ["npm test -- --passWithNoTests=false", "npm test || exit 1", "npm test || (echo failed && exit 1)", "echo start; npm test", "npm run clean && npm test"]) {
    it(`is not claimed: \`${command}\``, async () => expect(await problems([command], { ...TEST, clean: "rm -rf dist || true" })).toBe(""));
  }
});
