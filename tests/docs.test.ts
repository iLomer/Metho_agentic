import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { INSTALL_COMMANDS } from "../src/cli/plugin-ref.js";

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

const pkg = JSON.parse(read("package.json")) as { version: string };
const readme = read("README.md");
const changelog = read("CHANGELOG.md");

describe("README", () => {
  it("README explains the policy's meto part, Claude-only paths and a reader without a shell", () => {
    const start = readme.indexOf("## Local reader");
    expect(start).toBeGreaterThan(0);
    const part = readme.slice(start, readme.indexOf("\n## CLI reference", start));
    for (const t of ["METO_POLICY", "## meto", "reader-min-lines", "read-log", "## Claude-only paths", "--stdin", "no shell", "draft", "the reader's own exit code", "absolute paths", "double quotes"]) expect(part).toContain(t);
    expect(part).not.toMatch(/reader fails\) it says to do the chore yourself and exits 2/);
  });
  it("CHANGELOG lists meto read under Unreleased", () => {
    const start = changelog.indexOf("## [Unreleased]");
    expect(start).toBeGreaterThan(0);
    expect(changelog.slice(start, changelog.indexOf("\n## [", start + 5))).toContain("meto read");
  });
  it("README shows the plugin install commands", () => {
    for (const c of INSTALL_COMMANDS) expect(readme).toContain(c);
  });
  it("README names every CLI command", () => {
    for (const c of ["init", "status", "slice", "migrate", "gate", "move", "board", "doctor", "policy", "read", "usage"]) expect(readme).toMatch(new RegExp(`meto-cli(@\\S+)? ${c}`));
  });
  it("README describes gate, move, the round limit and the board", () => {
    for (const t of ["meto-cli gate", "meto-cli move", "3 rounds", "live board"]) expect(readme).toContain(t);
  });
  it("README says how to add meto to an existing project, from the Gate to a first test", () => {
    const start = readme.indexOf("## Adding meto to an existing project");
    expect(start).toBeGreaterThan(0);
    const part = readme.slice(start, readme.indexOf("\n## ", start + 5));
    for (const t of ["meto-cli@", "doctor", "## Gate", "first slice", "migrate"]) expect(part).toContain(t);
  });
  it("README says the retro runs by itself and that init's permissions are narrow", () => {
    expect(readme).not.toContain("`/meto:pr` and `/meto:retro` run only when you ask");
    expect(readme).toContain("once per finished spec or epic");
    expect(readme).toContain("ai/retros/");
    expect(readme).toContain("HANDOFF-");
    expect(readme).toMatch(/permissions[^\n]*narrow/);
  });
  it("README explains the $meto sidebar setting and what o opens", () => {
    expect(readme).toContain("`$meto`");
    expect(readme).toContain("[ui.sidebar.agents]");
    expect(readme).toContain("`$VISUAL`");
    expect(readme).not.toContain("opens its session");
  });
  it("README describes the board's cards, their round badges and its colours", () => {
    const board = readme.split("\n").find((l) => l.startsWith("| `meto-cli board`")) ?? "";
    for (const t of ["rounded box", "gate and review badge", "`COLORTERM`", "`truecolor`", "16 colours", "selected card's slice file"]) expect(board).toContain(t);
  });
  it("README's board line names the card view's files, its Summary first and its keys", () => {
    const board = readme.split("\n").find((l) => l.startsWith("| `meto-cli board`")) ?? "";
    for (const t of ["sidebar", "Summary first", "`↑`/`↓`", "PgUp/PgDn", "`j`/`k`", "Home/End", "Esc"]) expect(board).toContain(t);
  });
  it("README does not tell users to set a Status line or a FAILED VALIDATION note by hand", () => {
    expect(readme).not.toContain("one-word edit");
    expect(readme).not.toContain("`FAILED VALIDATION` note");
    expect(readme).not.toContain("`Status: todo`");
  });
  it("README pins npx to the package version", () => {
    for (const m of readme.matchAll(/npx meto-cli@(\S+)/g)) expect(m[1]).toBe(pkg.version);
  });
  it("README getting-started line says to describe the work", () => {
    expect(readme).toContain("Then open Claude Code in the folder and describe the work you want done.");
    expect(readme).not.toContain("start with `/meto:grill`");
  });
  it("README has no 0.x commands", () => {
    for (const t of ["meto-cli audit", "meto-cli repair", "/meto-swarm", "@meto-pm", "tasks-todo.md"]) expect(readme).not.toContain(t);
  });
});

describe("CHANGELOG", () => {
  it("CHANGELOG starts with the package version", () => {
    expect(changelog).toMatch(new RegExp(`## \\[${pkg.version.replace(/\./g, "\\.")}\\] - \\d{4}-\\d{2}-\\d{2}`));
    expect(changelog.indexOf(`## [${pkg.version}]`)).toBeLessThan(changelog.indexOf("## [0.25.0]"));
  });
});
