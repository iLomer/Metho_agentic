import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { planMigration } from "../../../src/cli/migrate/plan.js";
import { copyFixture } from "../../helpers/fixture-project.js";

const A = "ai/archive/meto-0.x/";

const ARCHIVED_RULES_NOTE =
  "Archived agent and rule files may hold rules you added for this project (build commands, things never to do). meto 2.0 agents read CLAUDE.md and .claude/rules/, not the archive: copy what you still need into a rule file such as .claude/rules/project.md.";

const CLAUDE_MD_NOTE =
  "CLAUDE.md sections meto 0.x wrote. The plugin covers meto's part; read each section before removing it and keep any project rules in it (or move them to .claude/rules/):";

let base: string;

let root: string;

let cleanup: () => Promise<void>;

beforeEach(async () => {
  ({ base, root, cleanup } = await copyFixture("meto-plan-"));
});

afterEach(async () => {
  await cleanup();
});

async function listFiles(dir: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(join(dir, rel), { withFileTypes: true })) {
    if (e.name === ".git") continue;
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await listFiles(dir, p)));
    else out.push(`${p}:${await readFile(join(dir, p), "utf8")}`);
  }
  return out.sort();
}

/** A project holding only the given column files. */
async function board(name: string, columns: Record<string, string[]>): Promise<string> {
  const dir = join(base, name);
  await mkdir(join(dir, "ai/tasks"), { recursive: true });
  for (const [column, lines] of Object.entries(columns)) {
    await writeFile(join(dir, `ai/tasks/tasks-${column}.md`), lines.join("\n") + "\n");
  }
  return dir;
}

describe("planMigration notes user rule files it leaves alone", () => {
  it("notes 0.x mentions in rule files and code-guidelines.md mentions, and changes nothing", async () => {
    const dir = join(base, "rules");
    await mkdir(join(dir, ".claude/rules"), { recursive: true });
    const rules: Record<string, string> = {
      "board.md": "Move the block from tasks-todo.md to tasks-in-progress.md.\n",
      "pm.md": "Ask @meto-pm for a new slice.\n",
      "style.md": "Follow ai/workflows/code-guidelines.md.\n",
      "own.md": "Use tabs.\n",
      "notes.txt": "tasks-done.md\n",
    };
    for (const [name, text] of Object.entries(rules)) await writeFile(join(dir, ".claude/rules", name), text);
    await writeFile(join(dir, "CLAUDE.md"), "# Project\n\nSee ai/workflows/code-guidelines.md.\n");
    const before = await listFiles(dir);
    const plan = await planMigration(dir);
    const old = (f: string) =>
      `.claude/rules/${f}: written for meto 0.x (column files / 0.x agents); 2.0 agents will read it too. Archive it to ai/archive/meto-0.x/.claude/rules/ or update it.`;
    const guide = (f: string) =>
      `${f}: mentions code-guidelines.md, which migrate renames to ai/workflows/code-standards.md; update the reference.`;
    expect(plan.notes).toEqual([guide("CLAUDE.md"), old("board.md"), old("pm.md"), guide(".claude/rules/style.md")]);
    expect(plan.problems).toEqual([]);
    expect(plan.moves).toEqual([]);
    expect(await listFiles(dir)).toEqual(before);
  });

  it("archives .claude/rules files that carry the 0.x agent marker", async () => {
    const dir = join(base, "rules-marker");
    await mkdir(join(dir, ".claude/rules"), { recursive: true });
    await writeFile(join(dir, ".claude/rules/agent-developer.md"), "<!-- agent: meto-developer -->\nBuild slices. See code-guidelines.md.\n");
    const plan = await planMigration(dir);
    expect(plan.moves).toEqual([
      { from: ".claude/rules/agent-developer.md", to: `${A}.claude/rules/agent-developer.md` },
    ]);
    expect(plan.notes.join("\n")).not.toContain("written for meto 0.x");
    expect(plan.notes.join("\n")).not.toContain("code-guidelines.md");
    expect(plan.notes.filter((n) => n === ARCHIVED_RULES_NOTE)).toHaveLength(1);
  });

  it("keeps a rule file without the marker and notes its 0.x mentions", async () => {
    const dir = join(base, "rules-keep");
    await mkdir(join(dir, ".claude/rules"), { recursive: true });
    await writeFile(join(dir, ".claude/rules/team.md"), "Update tasks-todo.md when you start.\n");
    const plan = await planMigration(dir);
    expect(plan.moves).toEqual([]);
    expect(plan.notes).toEqual([
      ".claude/rules/team.md: written for meto 0.x (column files / 0.x agents); 2.0 agents will read it too. Archive it to ai/archive/meto-0.x/.claude/rules/ or update it.",
    ]);
  });

  it("keeps the community agent and notes its 0.x references", async () => {
    const dir = join(base, "community");
    await mkdir(join(dir, ".claude/agents"), { recursive: true });
    await writeFile(join(dir, ".claude/agents/community-manager-agent.md"), "Read ai/tasks/ and ask @meto-pm.\n");
    const plan = await planMigration(dir);
    expect(plan.moves).toEqual([]);
    expect(plan.notes).toEqual([
      ".claude/agents/community-manager-agent.md: kept (meto 2.0 has no community agent). It still mentions meto 0.x files or agents (ai/tasks/, @meto-pm): update them.",
    ]);
  });

  it("does not note a community agent with no 0.x references", async () => {
    const dir = join(base, "community-clean");
    await mkdir(join(dir, ".claude/agents"), { recursive: true });
    await writeFile(join(dir, ".claude/agents/community-manager-agent.md"), "Draft posts.\n");
    expect((await planMigration(dir)).notes).toEqual([]);
  });

  it("says archived agent and rule files may hold project rules, once", async () => {
    const plan = await planMigration(root);
    expect(plan.notes.filter((n) => n === ARCHIVED_RULES_NOTE)).toHaveLength(1);
    const dir = await board("no-agents", { todo: ["## n-1 — N"] });
    expect((await planMigration(dir)).notes).not.toContain(ARCHIVED_RULES_NOTE);
  });

  it("asks to read CLAUDE.md sections before removing them", async () => {
    const n = (await planMigration(root)).notes;
    const i = n.indexOf(CLAUDE_MD_NOTE);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(n[i + 1]).toMatch(/^ {2}##/);
  });

  it("warns when a gitleaks ignore file names ai/tasks/ files", async () => {
    const dir = await board("gitleaks", { done: ["## n-1 — N"] });
    await mkdir(join(dir, ".github"), { recursive: true });
    await writeFile(join(dir, ".github/gitleaksignore"), "abc:ai/tasks/tasks-done.md:generic-api-key:46\n");
    await writeFile(join(dir, ".gitleaksignore"), "abc:src/a.ts:generic-api-key:1\n");
    const notes = (await planMigration(dir)).notes;
    expect(notes).toContain(
      ".github/gitleaksignore: names files under ai/tasks/, which migrate moves. gitleaks fingerprints include the path, so findings ignored there will be reported again from their new paths (ai/slices/ and ai/archive/meto-0.x/). Run gitleaks after migrating and add the new fingerprints.",
    );
    expect(notes.filter((x) => x.includes("gitleaks fingerprints"))).toHaveLength(1);
  });

  it("does not warn about gitleaks when nothing moves from ai/tasks/", async () => {
    const dir = join(base, "gitleaks-quiet");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, ".gitleaksignore"), "abc:ai/tasks/tasks-done.md:generic-api-key:46\n");
    expect((await planMigration(dir)).notes).toEqual([]);
  });
  it("reports a rule file it cannot read", async () => {
    const dir = join(base, "rules-unreadable");
    await mkdir(join(dir, ".claude/rules/folder.md"), { recursive: true });
    const plan = await planMigration(dir);
    expect(plan.problems).toEqual([expect.stringMatching(/^\.claude\/rules\/folder\.md: cannot read file \(E[A-Z]+\)$/)]);
  });
});
