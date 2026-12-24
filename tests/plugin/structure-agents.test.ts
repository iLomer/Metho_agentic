import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { KNOWN_HEADER_KEYS } from "../../src/cli/slices/parse.js";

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

function frontmatter(text: string): Record<string, string> | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const fm: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv) fm[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, "");
  }
  return fm;
}

const rel = (p: string) => relative(PLUGIN, p).replace(/\\/g, "/");

describe("agents and rubric", () => {
  const SHA = "1fffdf0c54d934d4cde43044cdf7477ec5284dfd";
  const agentText = (n: string) => readFileSync(join(PLUGIN, "agents", `${n}.md`), "utf8");
  const skillText = (n: string) => readFileSync(join(PLUGIN, "skills", n, "SKILL.md"), "utf8");

  it.each(["developer", "epic", "tester"])("%s hands long reading to meto read only when meto policy shows a reader", (name) => {
    const text = agentText(name);
    const start = text.indexOf("## Long reading");
    expect(start).toBeGreaterThan(0);
    const part = text.slice(start, text.indexOf("\n## ", start + 5));
    for (const t of ["meto policy", "meto read", "draft", "Claude-only", "say so"]) expect(part).toContain(t);
  });

  it("the tester never rests its verdict on the reader, and builders never use it on a file they edit", () => {
    expect(agentText("tester")).toMatch(/verdict[^\n]*never on/);
    for (const n of ["developer", "epic"]) expect(agentText(n)).toMatch(/Never for a file you are about to edit/);
  });

  it("the cook guide says the main session reads long logs through meto read when a reader is set", () => {
    expect(skillText("meto-cook-guide")).toMatch(/meto policy[^\n]*reader[^\n]*meto read/);
  });
  const skillNames = () => readdirSync(join(PLUGIN, "skills"));
  const preloaded = (fm: Record<string, string>) =>
    (/^\[(.*)\]$/.exec(fm.skills ?? "")?.[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);

  it("the three agents and the rubric skill exist", () => {
    for (const n of ["developer", "epic", "tester"]) expect(existsSync(join(PLUGIN, "agents", `${n}.md`)), n).toBe(true);
    expect(existsSync(join(PLUGIN, "skills", "meto-rubric", "SKILL.md"))).toBe(true);
  });

  it("developer and tester keep project memory, epic has no memory key", () => {
    expect(frontmatter(agentText("developer"))?.memory).toBe("project");
    expect(frontmatter(agentText("tester"))?.memory).toBe("project");
    expect(frontmatter(agentText("epic"))).not.toHaveProperty("memory");
  });

  it("agents name their memory directory explicitly", () => {
    expect(agentText("developer")).toContain(".claude/agent-memory/meto-developer/MEMORY.md");
    expect(agentText("tester")).toContain(".claude/agent-memory/meto-tester/MEMORY.md");
    expect(agentText("epic")).toContain(".claude/agent-memory/meto-epic-<epic ID>/MEMORY.md");
  });

  it("preloaded skills are the expected ones and exist (bare or meto: namespaced)", () => {
    const expected: Record<string, string[]> = {
      developer: ["tdd"], epic: ["tdd"], tester: ["meto-rubric", "code-review"],
    };
    for (const [agent, want] of Object.entries(expected)) {
      const got = preloaded(frontmatter(agentText(agent))!).map((s) => s.replace(/^meto:/, ""));
      expect(got, agent).toEqual(want);
      for (const s of got) expect(skillNames(), `${agent} -> ${s}`).toContain(s);
    }
  });

  it("agents refer to meto's skills with the meto: namespace in prose", () => {
    for (const n of ["developer", "epic", "tester"]) {
      const body = agentText(n).replace(/^---[\s\S]*?\r?\n---/, "");
      expect(body.replace(/meto:(tdd|code-review|meto-rubric)/g, ""), n).not.toMatch(/`(tdd|code-review|meto-rubric)`/);
    }
  });

  it("developer and epic credit upstream implement right after the frontmatter", () => {
    const re = new RegExp(
      "^---\\r?\\n[\\s\\S]*?\\r?\\n---\\r?\\n\\r?\\n<!-- Vendored from mattpocock/skills \\(MIT\\) skills/engineering/implement at " +
        SHA + ", taken 2026-12-\\d\\d\\. Adapted: .+ -->",
    );
    for (const n of ["developer", "epic"]) expect(re.test(agentText(n)), n).toBe(true);
  });

  it("every agent says it never waits; no plugin file talks of waiting on the tester or of messaging", () => {
    for (const n of ["developer", "epic", "tester"]) expect(agentText(n), n).toMatch(/never\s+wait/i);
    const hits: string[] = [];
    for (const f of walk(PLUGIN)) {
      const r = rel(f);
      if (r === "VENDORED.md" || r.startsWith("LICENSES/")) continue;
      const text = readFileSync(f, "utf8");
      for (const term of ["wait for the tester", "until the tester", "SendMessage", "teammate"]) {
        if (text.includes(term)) hits.push(`${r}: ${term}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("the rubric writes the score file, runs code-review for every slice and moves the slice", () => {
    const text = readFileSync(join(PLUGIN, "skills", "meto-rubric", "SKILL.md"), "utf8");
    expect(text).toContain("ai/rubric/<ID>-score-<round>.md");
    expect(text).toContain("<ID>-score-2.md");
    expect(text).toContain("ai/slices/done/");
    expect(text).toContain("<criterion text> — <what is wrong, file:line> — <required fix>");
    expect(text).not.toMatch(/audit --rubric/);
    expect(text).toContain("meto:code-review");
    expect(text).not.toMatch(/for L slices|low.? effort/i);
    expect(text).toContain("Commits:");
  });

  it("each agent has its shell and git identity rules, and pr and retro write the handoff", () => {
    for (const n of ["developer", "epic", "tester"]) {
      expect(agentText(n), n).toContain("## Shell commands");
      expect(agentText(n), n).toContain("## Git identity");
      expect(agentText(n), n).toContain("git identity not set");
    }
    for (const n of ["pr", "retro"]) {
      expect(readFileSync(join(PLUGIN, "skills", n, "SKILL.md"), "utf8"), n).toContain("ai/handoff/current.md");
    }
  });

  it("building agents never cut slices, keep header lines in the header and leave the stop's commit to meto move", () => {
    for (const n of ["developer", "epic"]) {
      const text = agentText(n);
      expect(text, n).toContain("Never run `meto slice` and never create a slice file");
      expect(text, n).toContain("list each one in `followUps`");
      expect(text, n).toContain("above its first `## ` heading");
      expect(text, n).toContain("never commit work in progress. `meto move` commits the slice file alone");
    }
  });

  it("epic separates the epic ID from the slice ID", () => {
    const t = agentText("epic");
    expect(t).not.toMatch(/<ID>/);
    expect(t).toContain("chore(<slice ID>): <status>");
    expect(t).toContain("`meto move <slice ID> testing`");
    expect(t).toContain(".claude/agent-memory/meto-epic-<epic ID>/MEMORY.md");
  });

  it("developer and epic move the slice to in-progress before editing any other file", () => {
    for (const [n, id] of [["developer", "<ID>"], ["epic", "<slice ID>"]]) {
      expect(agentText(n), n).toContain(`1. Before you edit any other file for this slice, run \`meto move ${id} in-progress`);
    }
  });

  it("each agent commits its memory folder alone after writing it", () => {
    expect(agentText("developer")).toContain('git commit -m "chore(meto-developer): memory" -- .claude/agent-memory/meto-developer/');
    expect(agentText("tester")).toContain('git commit -m "chore(meto-tester): memory" -- .claude/agent-memory/meto-tester/');
    expect(agentText("epic")).toContain('git commit -m "chore(meto-epic-<epic ID>): memory" -- .claude/agent-memory/meto-epic-<epic ID>/');
  });

  it("the cook guide covers headless runs: Workflow allowed and wait for the result", () => {
    const g = skillText("meto-cook-guide");
    expect(g).toContain("--allowedTools");
    expect(g).toMatch(/`Workflow`/);
    expect(g).toContain("--append-system-prompt");
    expect(g).toContain('claude -p "/meto:cook" --allowedTools');
    expect(g).not.toContain(' -- "/meto:cook"');
  });

  it("the git-lock rule says what to do with the memory commit", () => {
    for (const n of ["developer", "epic"]) {
      expect(agentText(n), n).toContain("For the memory commit, do not change any slice: leave the memory uncommitted and say so in your reply.");
    }
  });

  it("every agent retries a commit that hits index.lock once, then reports it", () => {
    for (const n of ["developer", "epic", "tester"]) {
      expect(agentText(n), n).toContain("`index.lock`");
      expect(agentText(n), n).toContain("run the same command once more. If it fails again, stop retrying and report it");
    }
  });

  it("the rubric skill writes the Result line and a Summary first and cites the gate file", () => {
    const text = readFileSync(join(PLUGIN, "skills", "meto-rubric", "SKILL.md"), "utf8");
    expect(text).toContain("Result: PASS");
    expect(text).toContain("Result: CONDITIONAL PASS");
    expect(text).toContain("Result: FAIL");
    expect(text).toContain("## Summary");
    expect(text).toContain("3 to 5 bullets");
    expect(text).toContain("gate file");
    expect(text).not.toContain("Verification Commands table");
  });

  it("the PASS, CONDITIONAL PASS and FAIL rules in the rubric are unchanged and end in meto move", () => {
    const text = readFileSync(join(PLUGIN, "skills", "meto-rubric", "SKILL.md"), "utf8");
    expect(text).toContain("| All 3 | PASS | `meto move <ID> done` |");
    expect(text).toContain("| All 2 or higher | CONDITIONAL PASS | `meto move <ID> done`; report a follow-up for any 2 worth tracking |");
    expect(text).toContain('| Any 1, or any unmet criterion | FAIL | List the failed criteria in the score file, then `meto move <ID> todo --question "<the one question that would unblock the slice>"` |');
  });

  it("tester and rubric fall back to git log --grep for a slice with no Commits line", () => {
    const rubric = readFileSync(join(PLUGIN, "skills", "meto-rubric", "SKILL.md"), "utf8");
    for (const [name, text] of [["tester", agentText("tester")], ["meto-rubric", rubric]]) {
      expect(text, name).toContain('`git log --oneline --grep "<ID>"` as one simple command');
    }
    expect(rubric).toContain("score from the criteria and the current code, and say so in the score file");
    // The gate runs on the last commit of the Commits: line, so the tester records the ones git log found.
    expect(agentText("tester")).toContain("write them into the slice file as a body line `Commits: <sha>[, <sha>]`, oldest first, and run the gate again");
  });

  it("pr credits Verified to the developer and Validated to the tester", () => {
    const text = readFileSync(join(PLUGIN, "skills", "pr", "SKILL.md"), "utf8");
    expect(text).toContain("the `Verified:` output the developer pasted");
    expect(text).not.toContain("`Verified:` output the tester");
  });

  it("the cook guide says which slice problems keep a slice from being built", () => {
    const text = readFileSync(join(PLUGIN, "skills", "meto-cook-guide", "SKILL.md"), "utf8");
    expect(text).not.toContain("a slice file with problems reads as `backlog`");
    expect(text).toContain("A slice whose epic is not in the domain map counts as unowned");
  });

  it("slice headers shown in the agents use only known keys", () => {
    for (const n of ["developer", "epic", "tester"]) {
      const shown = [...agentText(n).matchAll(/\*\*([A-Za-z][A-Za-z ]*):\*\*/g)].map((m) => m[1].toLowerCase());
      expect(shown.filter((k) => !KNOWN_HEADER_KEYS.includes(k)), n).toEqual([]);
    }
  });
});
