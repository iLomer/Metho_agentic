import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { KNOWN_HEADER_KEYS } from "../../src/cli/slices/parse.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PLUGIN = join(ROOT, "plugin");

function readJson(p: string): any {
  return JSON.parse(readFileSync(p, "utf8"));
}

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

describe("plugin manifests", () => {
  it("plugin.json names meto and matches package version", () => {
    const manifest = readJson(join(PLUGIN, ".claude-plugin", "plugin.json"));
    const pkg = readJson(join(ROOT, "package.json"));
    expect(manifest.name).toBe("meto");
    expect(manifest.version).toBe(pkg.version);
  });

  it("marketplace.json lists exactly the meto plugin", () => {
    const mp = readJson(join(ROOT, ".claude-plugin", "marketplace.json"));
    expect(mp.name).toBe("meto");
    expect(typeof mp.owner?.name).toBe("string");
    expect(mp.owner.name.length).toBeGreaterThan(0);
    expect(mp.plugins).toHaveLength(1);
    expect(mp.plugins[0]).toMatchObject({ name: "meto", source: "./plugin" });
  });
});

describe("plugin contents", () => {
  const files = walk(PLUGIN);

  it("every skill has frontmatter name = dir and a description", () => {
    const skillsDir = join(PLUGIN, "skills");
    if (!existsSync(skillsDir)) return;
    for (const dir of readdirSync(skillsDir)) {
      const file = join(skillsDir, dir, "SKILL.md");
      expect(existsSync(file), `${dir}/SKILL.md exists`).toBe(true);
      const fm = frontmatter(readFileSync(file, "utf8"));
      expect(fm, `${dir} frontmatter`).not.toBeNull();
      expect(fm!.name).toBe(dir);
      expect(fm!.description?.length ?? 0).toBeGreaterThan(0);
    }
  });

  it("every agent has frontmatter name = file stem and a description", () => {
    const agentsDir = join(PLUGIN, "agents");
    if (!existsSync(agentsDir)) return;
    for (const f of readdirSync(agentsDir).filter((n) => n.endsWith(".md"))) {
      const fm = frontmatter(readFileSync(join(agentsDir, f), "utf8"));
      expect(fm, `${f} frontmatter`).not.toBeNull();
      expect(fm!.name).toBe(basename(f, ".md"));
      expect(fm!.description?.length ?? 0).toBeGreaterThan(0);
    }
  });

  it("contains no 0.x terms", () => {
    const banned = [
      "tasks-todo.md", "tasks-in-testing.md", "tasks-done.md", "tasks-backlog.md",
      "SWARM_AWARENESS", "meto-pm", "/meto-swarm", "/meto-board", "/meto-slice",
      "meto-cli repair", "meto-cli audit", "code-guidelines.md", "Agent Teams",
      "Self-validated", "@meto-developer", "@meto-tester",
    ];
    const hits: string[] = [];
    for (const f of files) {
      const r = rel(f);
      if (r === "VENDORED.md" || r.startsWith("LICENSES/")) continue;
      const text = readFileSync(f, "utf8");
      for (const term of banned) if (text.includes(term)) hits.push(`${r}: ${term}`);
    }
    expect(hits).toEqual([]);
  });

  it("backticked ai/ paths in markdown point at something real", () => {
    const allowedPrefixes = [
      "ai/context/glossary.md", "ai/specs/", "ai/slices/",
      "ai/rubric/", "ai/archive/", "ai/handoff/",
    ];
    const bad: string[] = [];
    for (const f of files.filter((n) => n.endsWith(".md"))) {
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(/`(ai\/[^`]*)`/g)) {
        const p = m[1].split(/[<*{]/)[0];
        if (allowedPrefixes.some((a) => p.startsWith(a))) continue;
        if (!existsSync(join(ROOT, "templates", p))) bad.push(`${rel(f)}: ${m[1]}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("vendored skills", () => {
  const SHA = "1fffdf0c54d934d4cde43044cdf7477ec5284dfd";
  const vendoredPath = join(PLUGIN, "VENDORED.md");
  const vendored = existsSync(vendoredPath) ? readFileSync(vendoredPath, "utf8") : "";
  const section = /^## Vendored skills\r?\n([\s\S]*?)(?=^#{1,6} |(?![\s\S]))/m.exec(vendored)?.[1] ?? "";
  const dirs = [...section.matchAll(/^\|\s*`([a-z][a-z0-9-]*)`\s*\|/gm)].map((m) => m[1]);

  it("VENDORED.md names the commit, the next review date and the six skills", () => {
    expect(vendored).toContain(SHA);
    expect(vendored).toContain("2027-03-10");
    expect([...dirs].sort()).toEqual([
      "code-review", "codebase-design", "diagnosing-bugs", "domain-modeling", "grilling", "tdd",
    ]);
  });

  it("every directory listed in VENDORED.md exists", () => {
    for (const d of dirs) expect(existsSync(join(PLUGIN, "skills", d, "SKILL.md")), d).toBe(true);
  });

  it("each vendored SKILL.md carries the credit comment right after the frontmatter", () => {
    const re = new RegExp(
      "^---\\r?\\n[\\s\\S]*?\\r?\\n---\\r?\\n\\r?\\n<!-- Vendored from mattpocock/skills \\(MIT\\) skills/\\S+ at " +
        SHA + ", taken 2026-12-\\d\\d\\. Adapted: .+ -->",
    );
    for (const d of dirs) {
      const text = readFileSync(join(PLUGIN, "skills", d, "SKILL.md"), "utf8");
      expect(re.test(text), d).toBe(true);
    }
  });

  it("the upstream licence is kept", () => {
    const lic = readFileSync(join(PLUGIN, "LICENSES", "mattpocock-skills-MIT.txt"), "utf8");
    expect(lic).toContain("MIT License");
    expect(lic).toContain("Matt Pocock");
  });
});

describe("folded skills", () => {
  const vendored = readFileSync(join(PLUGIN, "VENDORED.md"), "utf8");
  const section = /^## Folded into meto skills\r?\n([\s\S]*?)(?=^#{1,6} |(?![\s\S]))/m.exec(vendored)?.[1] ?? "";
  const rows = section.split(/\r?\n/).filter((l) => /^\|\s*`skills\//.test(l));

  it("VENDORED.md lists the folded upstream skills", () => {
    const upstream = rows.map((r) => /`skills\/([^`]+)`/.exec(r)![1].replace(/\/\{.*$|\/SKILL\.md$/, ""));
    expect(upstream).toEqual([
      "engineering/grill-with-docs", "engineering/to-spec", "engineering/to-tickets",
      "engineering/pr", "engineering/implement", "engineering/retro", "productivity/writing-for-agents",
    ]);
  });

  it("every plugin/skills target named in the folded table exists", () => {
    let checked = 0;
    for (const row of rows) {
      const target = row.split("|")[2];
      for (const m of target.matchAll(/`(skills\/[^`]+)`/g)) {
        checked++;
        expect(existsSync(join(PLUGIN, m[1])), m[1]).toBe(true);
      }
    }
    expect(checked).toBeGreaterThanOrEqual(6);
  });
});

describe("loop skills", () => {
  const loop = ["grill", "spec", "slices", "pr", "retro"];
  const read = (d: string) => readFileSync(join(PLUGIN, "skills", d, "SKILL.md"), "utf8");

  it("pr and retro are user-invoked only", () => {
    for (const d of ["pr", "retro"]) expect(frontmatter(read(d))?.["disable-model-invocation"], d).toBe("true");
  });

  it("grill, spec and slices can be started by Claude and say when to use them", () => {
    for (const d of ["grill", "spec", "slices"]) {
      const fm = frontmatter(read(d));
      expect(fm?.["disable-model-invocation"], d).toBeUndefined();
      expect(fm?.description, d).toMatch(/Use (when|right after|after)/);
    }
  });

  it("grill goes on to spec, and spec goes on to slices, without waiting to be typed", () => {
    expect(read("grill")).toContain("go on to `meto:spec` yourself");
    expect(read("spec")).toContain("go on to `meto:slices` with that path yourself");
  });

  it("carry the credit comment right after the frontmatter", () => {
    const re = /^---\r?\n[\s\S]*?\r?\n---\r?\n\r?\n<!-- Vendored from mattpocock\/skills \(MIT\) skills\/\S+ at 1fffdf0c54d934d4cde43044cdf7477ec5284dfd, taken 2026-12-\d\d\. Adapted: .+ -->/;
    for (const d of loop) expect(re.test(read(d)), d).toBe(true);
  });

  it("pr keeps the credit to Dex Horthy and HumanLayer", () => {
    expect(read("pr")).toContain("Dex Horthy");
    expect(readFileSync(join(PLUGIN, "skills", "pr", "CREDITS.md"), "utf8")).toContain("Dex Horthy");
  });

  it("slices reserves ids with meto slice and uses only known header keys", () => {
    const text = read("slices");
    expect(text).toContain("meto slice");
    const known = KNOWN_HEADER_KEYS;
    expect(known).toContain("seams");
    const shown = [...text.matchAll(/\*\*([A-Za-z][A-Za-z ]*):\*\*/g)].map((m) => m[1].toLowerCase());
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.filter((k) => !known.includes(k))).toEqual([]);
  });
});

describe("agents and rubric", () => {
  const SHA = "1fffdf0c54d934d4cde43044cdf7477ec5284dfd";
  const agentText = (n: string) => readFileSync(join(PLUGIN, "agents", `${n}.md`), "utf8");
  const skillText = (n: string) => readFileSync(join(PLUGIN, "skills", n, "SKILL.md"), "utf8");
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
