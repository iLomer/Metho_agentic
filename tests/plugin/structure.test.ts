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
      "ai/rubric/", "ai/archive/", "ai/handoff/", "ai/HANDOFF-", "ai/retros/",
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
