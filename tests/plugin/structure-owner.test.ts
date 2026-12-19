import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN = fileURLToPath(new URL("../../plugin", import.meta.url));
const skill = (name: string): string => readFileSync(join(PLUGIN, "skills", name, "SKILL.md"), "utf8");
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));

/** The text of one section, from its heading to the next one of the same or a higher level. */
const section = (text: string, heading: string): string => {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{2,4} /.test(l) && l.includes(heading));
  expect(start, heading).toBeGreaterThanOrEqual(0);
  const level = /^#+/.exec(lines[start])![0].length;
  const end = lines.findIndex((l, i) => i > start && /^#{2,4} /.test(l) && /^#+/.exec(l)![0].length <= level);
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
};

describe("slices from a handoff", () => {
  const text = skill("slices");

  it("takes a handoff path and puts it on the Spec line", () => {
    expect(text).toContain("/meto:slices ai/HANDOFF-<name>.md");
    expect(text).toMatch(/`Spec`[^\n]*handoff/);
  });

  it("starts by itself on a handoff", () => {
    expect(/^description:.*$/m.exec(text)?.[0]).toContain("handoff");
  });

  it("with the owner away sends the list and goes on, and asks when there is no way to send it", () => {
    const away = section(text, "owner is away");
    expect(away).toMatch(/send/i);
    expect(away).toMatch(/without waiting/);
    expect(away).toMatch(/verified/);
    expect(away).toContain('`meto move <ID> blocked --blocker "stopped by the owner"`');
    expect(away).toMatch(/names no (such )?way/);
  });

  it("still sends every slice through the tester", () => {
    expect(section(text, "owner is away")).toMatch(/tester/);
  });
});

describe("the plugin is public", () => {
  it("names no particular chat command for the owner", () => {
    for (const f of walk(PLUGIN)) expect(readFileSync(f, "utf8"), f).not.toMatch(/chat (founder|admin|inbox)/);
  });
});
