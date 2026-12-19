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
    it(`is not claimed for \`${command}\``, async () => expect(await problems([command])).toBe(""));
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
