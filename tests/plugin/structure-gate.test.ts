import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

const PLUGIN = join(ROOT, "plugin");

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const rel = (p: string) => relative(PLUGIN, p).replace(/\\/g, "/");

describe("agents use the gate and moves", () => {
  const agentText = (n: string) => readFileSync(join(PLUGIN, "agents", `${n}.md`), "utf8");
  /** A Status line written by hand: a verb such as set or write shortly before `Status:`. */
  const STATUS_BY_HAND = /\b(set|sets|write|writes|edit|edits|change|changes)\b[^.\n|]{0,40}\*{0,2}Status:/i;

  it("the developer and epic prompts name meto move for every status change and write no Status line by hand", () => {
    const builders: [string, string, string][] = [
      ["developer", "<ID>", "meto:developer · started <ISO time>"],
      ["epic", "<slice ID>", "meto:epic (<epic ID>) · started <ISO time>"],
    ];
    for (const [n, id, agent] of builders) {
      const text = agentText(n);
      expect(text, n).toContain(`\`meto move ${id} in-progress --agent "${agent}"\``);
      expect(text, n).toContain(`\`meto move ${id} testing\``);
      expect(text, n).toContain(`\`meto move ${id} blocked --blocker "`);
      expect(text, n).toContain(`\`meto move ${id} backlog --reason "`);
      expect(text, n).not.toMatch(STATUS_BY_HAND);
      expect(text, n).not.toContain("record commits");
      expect(text, n).not.toMatch(/git commit -m "chore\([^)]*\): <status>"/);
    }
  });

  it("the cook guide moves interrupted slices with meto move todo --reason, not through blocked", () => {
    const text = readFileSync(join(PLUGIN, "skills", "meto-cook-guide", "SKILL.md"), "utf8");
    expect(text).toContain('`meto move <ID> todo --reason "');
    expect(text).not.toContain('blocked --blocker "interrupted"');
  });

  it("the tester runs meto gate first, moves on a gate FAIL without scoring, and has no run-the-commands step", () => {
    const text = agentText("tester");
    const perSlice = /^## Per slice\r?\n([\s\S]*?)(?=^## )/m.exec(text)?.[1] ?? "";
    expect(perSlice).toMatch(/^1\. [^\n]*`meto gate <ID>`/m);
    const failLine = perSlice.split(/\r?\n/).find((l) => l.includes("`GATE: FAIL`")) ?? "";
    expect(failLine).toContain("`meto move <ID> todo`");
    expect(failLine).toContain("do not score");
    expect(perSlice.indexOf("`meto gate <ID>`")).toBeLessThan(perSlice.indexOf("meto:meto-rubric"));
    expect(text).not.toMatch(/Commands, fresh|run things fresh|fresh command/i);
    expect(text).not.toMatch(/Run the commands in `ai\/workflows\/definition-of-done\.md`/);
    expect(text).not.toContain("git mv");
    expect(text).not.toMatch(STATUS_BY_HAND);
  });

  it("meto-rubric moves the slice with meto move, not git mv or hand-written Validated or FAILED VALIDATION lines", () => {
    const text = readFileSync(join(PLUGIN, "skills", "meto-rubric", "SKILL.md"), "utf8");
    expect(text).toContain("`meto move <ID> done`");
    expect(text).toContain('`meto move <ID> todo --question "');
    expect(text).toContain("ai/rubric/<ID>-score-<round>.md");
    expect(text).not.toContain("git mv");
    expect(text).not.toContain("FAILED VALIDATION");
    expect(text).not.toMatch(/^Validated: </m);
    expect(text).not.toMatch(STATUS_BY_HAND);
  });

  it("the cook guide explains the round limit and that a slice blocked at the limit waits under Needs you", () => {
    const g = readFileSync(join(PLUGIN, "skills", "meto-cook-guide", "SKILL.md"), "utf8");
    const limit = /^## Round limit\r?\n([\s\S]*?)(?=^## )/m.exec(g)?.[1] ?? "";
    expect(limit).toContain("3 failed rounds");
    expect(limit).toContain("Needs you");
    expect(limit).toContain("`meto board`");
    expect(limit).toContain("owner");
    expect(limit).toContain("`meto move <ID> todo`");
    expect(limit).toContain("3 new rounds");
    expect(g).toContain("`meto gate <ID>`");
    expect(g).not.toContain("FAILED VALIDATION");
  });

  it("the pr skill cites History and the per-round gate and score files as evidence", () => {
    const text = readFileSync(join(PLUGIN, "skills", "pr", "SKILL.md"), "utf8");
    expect(text).toContain("`## History`");
    expect(text).toContain("ai/rubric/<ID>-gate-<round>.md");
    expect(text).toContain("ai/rubric/<ID>-score-<round>.md");
    expect(text).toContain("FAILED VALIDATION");
  });

  it("the retro skill counts rounds from History and falls back to FAILED VALIDATION notes", () => {
    const text = readFileSync(join(PLUGIN, "skills", "retro", "SKILL.md"), "utf8");
    expect(text).toMatch(/rounds[^\n]*`## History`|`## History`[^\n]*rounds/);
    expect(text).toMatch(/no `## History`[^\n]*`FAILED VALIDATION`|`FAILED VALIDATION`[^\n]*no `## History`/);
    expect(text).toContain("ai/rubric/<ID>-score-<round>.md");
  });

  it("no plugin file names -retest-score.md", () => {
    for (const f of walk(PLUGIN)) {
      if (rel(f) === "VENDORED.md") continue;
      expect(readFileSync(f, "utf8"), rel(f)).not.toContain("-retest-score.md");
    }
  });

  it("no plugin file still tells an agent to edit a Status line by hand", () => {
    const hits: string[] = [];
    for (const f of walk(PLUGIN)) {
      const r = rel(f);
      if (r === "VENDORED.md" || r.startsWith("LICENSES/")) continue;
      for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
        if (STATUS_BY_HAND.test(line)) hits.push(`${r}: ${line.trim().slice(0, 120)}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
