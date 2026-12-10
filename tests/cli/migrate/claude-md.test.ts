import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { redundantHeadings } from "../../../src/cli/migrate/claude-md.js";

describe("redundantHeadings", () => {
  it("returns the 0.x headings only", () => {
    const md = [
      "# App",
      "## Read First",
      "text",
      "## The Board",
      "## Our deploy notes",
      "### meto mod (`.claude/skills/meto/`)",
    ].join("\n");
    expect(redundantHeadings(md)).toEqual(["## Read First", "## The Board", "### meto mod (`.claude/skills/meto/`)"]);
  });

  it("matches whole headings, case-insensitive and trimmed, ## and ### only", () => {
    const md = "\uFEFF## WORKFLOW RULES\r\n###   Task Format  \r\n#### Agents\r\n# Agents\r\n## Agents and roles\r\n## Board meeting notes\r\n### task format (v2)\r\n## Development rules\r\n";
    expect(redundantHeadings(md)).toEqual(["## WORKFLOW RULES", "###   Task Format"]);
  });

  it("matches meto mod as a prefix", () => {
    expect(redundantHeadings("### meto mod (`.claude/skills/meto/`)\n## Meto Mod")).toEqual([
      "### meto mod (`.claude/skills/meto/`)",
      "## Meto Mod",
    ]);
  });

  it("knows every 0.x heading", () => {
    const names = [
      "Read First", "Agents", "Agent Teams", "Daily Workflow", "Quick Reference", "The Board", "Board",
      "[slice-NNN] -- Title", "Task Definition Format", "Task format", "Model routing", "meto mod",
      "Context Management", "Workflow Rules", "Workflow", "Getting Started", "NEVER DO — @meto-developer",
      "Session Start — Swarm Mode", "Handoff and memory", "Buildrack — Project Tracking",
    ];
    const md = names.map((n) => `## ${n}`).join("\n");
    expect(redundantHeadings(md)).toHaveLength(names.length);
  });

  it("finds the fixture's meto sections and leaves the user's", () => {
    const md = readFileSync(join(__dirname, "../../fixtures/meto-0x/CLAUDE.md"), "utf8");
    const found = redundantHeadings(md);
    expect(found).toContain("## The Board");
    expect(found).toContain("## Agents");
    expect(found).not.toContain("## Our deploy notes");
    expect(found).not.toContain("## Context");
    expect(found).not.toContain("## Commit Format");
  });
});
