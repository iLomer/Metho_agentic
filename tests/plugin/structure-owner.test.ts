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
    expect(away).toMatch(/names? no such way/);
  });

  it("still sends every slice through the tester", () => {
    expect(section(text, "owner is away")).toMatch(/tester/);
  });
});

describe("retro", () => {
  const text = skill("retro");

  it("says in its description that it runs by itself, once, when a spec or epic is done", () => {
    const description = /^description:.*$/m.exec(text)?.[0] ?? "";
    expect(description).toMatch(/last slice/);
    expect(description).toMatch(/once/);
  });

  it("is not run again when its file is there", () => {
    expect(section(text, "Steps")).toMatch(/`ai\/retros\/<name>\.md`[^\n]*(exists|already)[^\n]*stop/i);
  });

  it("brings at most 3 proposals, each with evidence, what it means and one concept", () => {
    const proposals = section(text, "What the owner reads");
    expect(proposals).toMatch(/at most 3/i);
    for (const part of ["What happened:", "What this means for you:", "One concept:"]) expect(proposals).toContain(part);
    expect(proposals).toMatch(/yes 1, no 2/);
    expect(proposals).toMatch(/plain words/);
  });

  it("keeps the exact edits in the retro file and not in what the owner reads", () => {
    expect(section(text, "The retro file")).toMatch(/exact edit/);
    expect(section(text, "What the owner reads")).toMatch(/no (file paths|code)/i);
  });

  it("applies only what a verified reply from the owner says yes to", () => {
    const answer = section(text, "The answer");
    expect(answer).toMatch(/verified/);
    expect(answer).toMatch(/relay/i);
    expect(answer).toMatch(/no reply/i);
    expect(answer).toMatch(/only the numbers/i);
  });

  it("with the owner away sends and ends; with no way to send, waits in the session", () => {
    const steps = section(text, "Steps");
    expect(steps).toMatch(/way to message the owner/);
    expect(steps).toMatch(/don't wait/i);
  });
});

describe("the plugin is public", () => {
  it("names no particular chat command for the owner", () => {
    for (const f of walk(PLUGIN)) expect(readFileSync(f, "utf8"), f).not.toMatch(/`chat [a-z]/);
  });
});

describe("what the reviewer found in the owner-away texts", () => {
  const slices = skill("slices");
  const retro = skill("retro");
  const away = section(slices, "owner is away");

  it("a handoff of unknown origin waits for the owner", () => {
    expect(away).toMatch(/where it came from/);
    expect(away).toMatch(/pull request/);
  });

  it("a missing slice prefix is asked for before anything is sent as decided", () => {
    expect(away).toContain("meto.slicePrefix");
  });

  it("a stop only moves slices that can move", () => {
    expect(away).toMatch(/todo, in-progress or testing/);
  });

  it("text a hook or bridge puts in the session does not count as typed by the owner", () => {
    expect(section(retro, "The answer")).toMatch(/hook|forwarded/);
  });

  it("a reply that could mean an older retro is asked about, not applied", () => {
    expect(section(retro, "The answer")).toMatch(/names no retro/);
    expect(section(retro, "What the owner reads")).toContain("<name>");
  });

  it("one piece of work gets one name, and old work gets no retro", () => {
    const steps = section(retro, "Steps");
    expect(steps).toMatch(/handoff/);
    expect(steps).toMatch(/finished before/);
  });
});

describe("a retro whose session ended before sending it", () => {
  it("is sent later instead of being taken for done", () => {
    expect(section(skill("retro"), "Steps")).toMatch(/`not sent yet`[^.]*step 7/);
    expect(section(skill("retro"), "Steps")).toMatch(/Another file[^.]*`not sent yet`/);
    expect(section(skill("retro"), "The retro file")).toContain("not sent yet");
    expect(section(skill("retro"), "The answer")).toContain("not sent yet");
  });
});
