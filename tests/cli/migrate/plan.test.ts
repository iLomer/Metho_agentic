import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { planMigration } from "../../../src/cli/migrate/plan.js";
import type { MigrationPlan } from "../../../src/cli/migrate/plan.js";
import { migrateSettings } from "../../../src/cli/migrate/settings.js";
import { parseSliceFile } from "../../../src/cli/slices/parse.js";
import { parseColumnFile } from "../../../src/cli/migrate/columns.js";
import type { OldBlock } from "../../../src/cli/migrate/columns.js";
import { sliceFileId } from "../../../src/cli/migrate/convert.js";
import { INSTALL_COMMANDS } from "../../../src/cli/plugin-ref.js";
import { copyFixture } from "../../helpers/fixture-project.js";

const A = "ai/archive/meto-0.x/";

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

const write = (plan: MigrationPlan, path: string) => plan.writes.find((w) => w.path === path)?.content;

/** A project holding only the given column files. */
async function board(name: string, columns: Record<string, string[]>): Promise<string> {
  const dir = join(base, name);
  await mkdir(join(dir, "ai/tasks"), { recursive: true });
  for (const [column, lines] of Object.entries(columns)) {
    await writeFile(join(dir, `ai/tasks/tasks-${column}.md`), lines.join("\n") + "\n");
  }
  return dir;
}

describe("planMigration on the 0.x fixture", () => {
  it("writes one slice per converted block, open and done", async () => {
    const plan = await planMigration(root);
    expect(plan.writes.map((w) => w.path).sort()).toEqual([
      "ai/slices/Lom_Slice-0301b.md",
      "ai/slices/done/slice-012.md",
      "ai/slices/done/slice-013.md",
      "ai/slices/slice-001.md",
      "ai/slices/slice-002.md",
      "ai/slices/slice-004.md",
      "ai/slices/slice-005.md",
      "ai/slices/slice-006.md",
      "ai/slices/slice-017-follow-up-2.md",
    ]);
    const status = (p: string) => parseSliceFile(write(plan, p)!, p, p.includes("/done/"));
    expect(status("ai/slices/slice-001.md").slice.status).toBe("backlog");
    expect(status("ai/slices/slice-004.md").slice.status).toBe("todo");
    expect(status("ai/slices/slice-017-follow-up-2.md").slice.status).toBe("in-progress");
    expect(status("ai/slices/slice-006.md").slice.status).toBe("testing");
    expect(status("ai/slices/done/slice-013.md").slice.status).toBe("done");
    for (const w of plan.writes) expect(status(w.path).problems).toEqual([]);
    expect(write(plan, "ai/slices/done/slice-013.md")).toContain("## not a heading\nnpm run import\n```\n\nDone.\n");
    expect(write(plan, "ai/slices/slice-017-follow-up-2.md")).toContain("0.x ID: `slice-017 follow-up 2`");
  });

  it("converts a duplicate id from its most advanced open column and reports both places", async () => {
    const plan = await planMigration(root);
    expect(plan.problems).toContain(
      "duplicate slice-002 at ai/tasks/tasks-todo.md:5, ai/tasks/tasks-backlog.md:17; converted from ai/tasks/tasks-todo.md:5; dependencies differ between copies; check slice-002",
    );
    const s = parseSliceFile(write(plan, "ai/slices/slice-002.md")!, "ai/slices/slice-002.md", false).slice;
    expect([s.status, s.epic]).toEqual(["todo", "E2"]);
    expect(write(plan, "ai/slices/slice-002.md")).toContain("Same id as the one in the backlog file.");
    expect(plan.problems).toContain('ai/tasks/tasks-backlog.md:29: cannot read slice heading "## [] -- nothing"');
  });

  it("carries each block body over verbatim", async () => {
    const plan = await planMigration(root);
    const first = new Map<string, OldBlock>();
    for (const c of ["in-testing", "in-progress", "todo", "backlog", "done"]) {
      const file = `ai/tasks/tasks-${c}.md`;
      for (const b of parseColumnFile(await readFile(join(root, file), "utf8"), file).blocks) {
        if (!first.has(sliceFileId(b.id))) first.set(sliceFileId(b.id), b);
      }
    }
    expect(plan.writes).toHaveLength(first.size);
    for (const w of plan.writes) {
      const b = first.get(w.path.split("/").pop()!.replace(/\.md$/, ""))!;
      let after = w.content.split("\n## From 0.x\n")[1];
      if (sliceFileId(b.id) !== b.id) {
        const idLine = "0.x ID: `" + b.id + "`\n\n";
        expect(after.startsWith(idLine)).toBe(true);
        after = after.slice(idLine.length);
      }
      expect(after).toBe(b.body + "\n");
    }
  });

  it("turns Depends on, Needs and an inverted Blocks into Blocked by", async () => {
    const plan = await planMigration(root);
    const blockedBy = (p: string) => parseSliceFile(write(plan, p)!, p, false).slice.blockedBy;
    expect(blockedBy("ai/slices/slice-005.md")).toEqual(["slice-004", "slice-006"]);
    expect(blockedBy("ai/slices/slice-017-follow-up-2.md")).toEqual(["slice-004"]);
    expect(blockedBy("ai/slices/Lom_Slice-0301b.md")).toEqual([]);
    expect(write(plan, "ai/slices/slice-001.md")).toContain("**Blocked by:** None");
  });

  it("archives the retired 0.x files and renames the code guidelines", async () => {
    const plan = await planMigration(root);
    const archived = [
      "ai/tasks/tasks-backlog.md",
      "ai/tasks/tasks-todo.md",
      "ai/tasks/tasks-in-progress.md",
      "ai/tasks/tasks-in-testing.md",
      "ai/tasks/tasks-done.md",
      "ai/backlog/epics.md",
      "ai/swarm/SWARM_AWARENESS.md",
      ".claude/agents/pm-agent.md",
      ".claude/agents/developer-agent.md",
      ".claude/agents/tester-agent.md",
      ".claude/agents/epic-agent-E1.md",
      ".claude/skills/meto",
      ".claude/skills/meto-rubric",
      ".claude/skills/meto-swarm-guide",
      ".claude/workflows/meto-swarm.js",
    ];
    expect(plan.moves).toEqual([
      ...archived.map((p) => ({ from: p, to: A + p })),
      { from: "ai/workflows/code-guidelines.md", to: "ai/workflows/code-standards.md" },
      { from: `${A}.claude/workflows/meto-swarm.js`, to: `${A}.claude/workflows/meto-swarm.js.txt` },
    ]);
    const moved = plan.moves.map((m) => m.from).join("\n");
    for (const kept of ["community-manager-agent", "growth-agent", "publish-content", ".claude/agent-memory", "domain-map", "decisions", "ai/rubric", "ai/handoff"]) {
      expect(moved).not.toContain(kept);
    }
  });



  it("migrates settings.json", async () => {
    const plan = await planMigration(root);
    const fixture = await readFile(join(root, ".claude/settings.json"), "utf8");
    expect(plan.settings).toEqual({ ...migrateSettings(fixture, { firstMigrate: true }), before: fixture });
    expect(plan.settings!.changes).toContain("removed CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS (it kept idle teammates alive)");
    expect(plan.nothingToDo).toBe(false);
  });

  it("notes prefixes, CLAUDE.md headings, group headings, free text, prose epics, renames and install commands", async () => {
    const plan = await planMigration(root);
    const n = plan.notes;
    const i = n.indexOf("Slice prefixes in use: slice (7), Lom_Slice (1)");
    expect(i).toBeGreaterThanOrEqual(0);
    expect(n[i + 1]).toBe("Set your own prefix: git config meto.slicePrefix <your prefix>");
    expect(n).toContain("  ## The Board");
    expect(n).toContain("  ### meto mod (`.claude/skills/meto/`)");
    expect(n.join("\n")).not.toContain("Our deploy notes");
    expect(n).toContain(
      'ai/tasks/tasks-todo.md:12: group heading "## Login polish (D012) -- slice-004, slice-005" names open slices slice-004, slice-005; it is not copied into them and stays in the archived column file',
    );
    expect(n).toContain('Lom_Slice-0301b: "Depends on: the next iOS build" is not a slice ID; it stays in the body, not in Blocked by');
    expect(n).toContain('slice-005: epic "E5 then E3" read as E5');
    for (const r of [
      "@meto-developer → @meto:developer",
      "@meto-tester → @meto:tester",
      "@meto-epic-<ID> → @meto:epic",
      "@meto-pm → /meto:grill, /meto:spec, /meto:slices",
      "/meto-swarm → /meto:cook",
      "/meto-board → meto-cli status",
      "/meto-slice → meto-cli slice",
    ]) {
      expect(n).toContain(`  ${r}`);
    }
    for (const c of INSTALL_COMMANDS) expect(n).toContain(`  ${c}`);
  });

  it("names the prefix set in git config", async () => {
    execFileSync("git", ["config", "meto.slicePrefix", "Lom_Slice"], { cwd: root });
    const n = (await planMigration(root)).notes;
    expect(n[n.indexOf("Slice prefixes in use: slice (7), Lom_Slice (1)") + 1]).toBe(
      "Your prefix: Lom_Slice (git config meto.slicePrefix)",
    );
  });

  it("reads only; it never writes", async () => {
    const before = await listFiles(root);
    await planMigration(root);
    expect(await listFiles(root)).toEqual(before);
  });
});
