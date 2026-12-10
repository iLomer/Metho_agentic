import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseColumnFile } from "../../../src/cli/migrate/columns.js";

const DIR = join(__dirname, "../../fixtures/meto-0x/ai/tasks");
const read = (name: string) => readFileSync(join(DIR, name), "utf8").replace(/\r\n/g, "\n");

describe("parseColumnFile", () => {
  const backlog = parseColumnFile(read("tasks-backlog.md"), "tasks-backlog.md");

  it("parses em dash and double hyphen headings", () => {
    expect(backlog.blocks.map((b) => [b.id, b.title])).toEqual([
      ["slice-001", "Settings page shows the account name"],
      ["slice-002", "Sort the project list"],
      ["Lom_Slice-0301b", "Retry the upload once"],
    ]);
  });

  it("keeps an id with spaces exactly as written", () => {
    const p = parseColumnFile(read("tasks-in-progress.md"), "tasks-in-progress.md");
    expect(p.blocks[0].id).toBe("slice-017 follow-up 2");
  });

  it("returns raw field text, first occurrence wins, keys lowercased", () => {
    const [b1, b2, b3] = backlog.blocks;
    expect(b1.fields.get("depends on")).toBe("none");
    expect(b2.fields.get("depends on")).toBe("slice-001");
    expect(b2.fields.get("needs")).toBe("slice-002, slice-003");
    expect(b2.fields.get("blocks")).toBe("slice-005");
    expect(b2.fields.get("model")).toBe("haiku");
    expect(b2.fields.get("epic")).toBe("E5 then E3");
    expect(b3.fields.get("epic")).toBe("none (shared TextField)");
    expect(b3.fields.get("depends on")).toBe("the next iOS build");
    expect(b1.fields.has("acceptance criteria")).toBe(false);
  });

  it("reports a malformed heading with file and line", () => {
    expect(backlog.problems).toEqual(['tasks-backlog.md:29: cannot read slice heading "## [] -- nothing"']);
  });

  it("records line of each heading and trims body", () => {
    expect(backlog.blocks[0].line).toBe(5);
    expect(backlog.blocks[0].file).toBe("tasks-backlog.md");
    expect(backlog.blocks[0].body.startsWith("**Epic:** E1")).toBe(true);
    expect(backlog.blocks[0].body.endsWith("- [ ] Long names are cut with an ellipsis")).toBe(true);
  });

  it("sends a group heading to groups and ends the block before it", () => {
    const todo = parseColumnFile(read("tasks-todo.md"), "tasks-todo.md");
    expect(todo.groups).toEqual([{ heading: "## Login polish (D012) -- slice-004, slice-005", line: 12 }]);
    expect(todo.blocks.map((b) => b.id)).toEqual(["slice-002", "slice-004"]);
    expect(todo.blocks[0].body).not.toContain("Login polish");
    expect(todo.blocks[0].body).not.toContain("built together");
  });

  it("keeps FAILED VALIDATION text verbatim in the body", () => {
    const todo = parseColumnFile(read("tasks-todo.md"), "tasks-todo.md");
    expect(todo.blocks[1].body).toContain("FAILED VALIDATION — 2026-10-01: the rules text was cut off on small screens.");
  });

  it("leaves plain done lines in the body, not in fields", () => {
    const done = parseColumnFile(read("tasks-done.md"), "tasks-done.md").blocks[0];
    expect(done.body).toContain("Completed: 2026-10-10 | Files changed: export.ts | Self-validated: PASS");
    expect(done.body).toContain("Validated: 2026-10-14 | Result: PASS | Score: ai/rubric/slice-012-score.md");
    expect(done.fields.has("completed")).toBe(false);
    expect(done.fields.has("score")).toBe(false);
    const t = parseColumnFile(read("tasks-in-testing.md"), "tasks-in-testing.md").blocks[0];
    expect(t.body).toContain("Completed: 2026-10-12 | Files changed: a.ts, b.ts | Self-validated: PASS");
    expect(t.fields.has("completed")).toBe(false);
  });

  it("reads a bold Completed line as a field", () => {
    const b = parseColumnFile(read("tasks-done.md"), "tasks-done.md").blocks[1];
    expect(b.fields.get("completed")).toBe("2026-11-02");
  });

  it("does not let a malformed block bleed into the previous block", () => {
    const prev = backlog.blocks[1];
    expect(prev.fields.has("needs")).toBe(true);
    expect(prev.fields.get("needs")).toBe("slice-002, slice-003");
    expect(prev.body).not.toContain("zebra-unique-sentence");
    expect(prev.body).not.toContain("zzz");
    expect(backlog.blocks[2].body).not.toContain("zzz");
  });

  it("first occurrence of a field wins", () => {
    expect(backlog.blocks[1].body).toContain("**Model:** opus");
    expect(backlog.blocks[1].fields.get("model")).toBe("haiku");
  });

  it("keeps a ## line inside a code fence in the block body", () => {
    const done = parseColumnFile(read("tasks-done.md"), "tasks-done.md");
    expect(done.blocks.map((x) => x.id)).toEqual(["slice-012", "slice-013"]);
    expect(done.groups).toEqual([]);
    expect(done.blocks[1].body).toContain("## not a heading\nnpm run import\n```\n\nDone.");
  });

  it("reads a BOM directly before a heading on line 1", () => {
    const md = "\uFEFF## [slice-900] -- First line block\n**Epic:** E1\n";
    const p = parseColumnFile(md, "x.md");
    expect(p.problems).toEqual([]);
    expect(p.blocks.map((x) => x.id)).toEqual(["slice-900"]);
    expect(p.blocks[0].line).toBe(1);
  });

  it("parses a CRLF file with a BOM to the same blocks as LF", () => {
    const lf = read("tasks-todo.md");
    const crlf = "\uFEFF" + lf.split("\n").join("\r\n");
    expect(parseColumnFile(crlf, "tasks-todo.md")).toEqual(parseColumnFile(lf, "tasks-todo.md"));
  });

  it("keeps duplicate ids from different files as separate blocks", () => {
    const todo = parseColumnFile(read("tasks-todo.md"), "tasks-todo.md");
    expect(todo.blocks[0].id).toBe(backlog.blocks[1].id);
  });

  it("never lets an unclosed fence swallow later blocks", () => {
    const md = [
      "## [a-1] -- One", "```", "code", "", "## [a-2] -- Two", "**Epic:** E1", "", "## [a-3] -- Three", "text", "",
    ].join("\n");
    const p = parseColumnFile(md, "x.md");
    expect(p.blocks.map((b) => b.id)).toEqual(["a-1", "a-2", "a-3"]);
    expect(p.blocks[0].body).toContain("code");
    expect(p.problems).toEqual(["x.md:2: unclosed code fence; read without fence tracking"]);
  });

  it("closes a fence only on the same marker with at least the opening length", () => {
    const md = "## [a-1] -- One\n````\n```\n## inside\n````\n\n## [a-2] -- Two\n";
    const p = parseColumnFile(md, "x.md");
    expect(p.problems).toEqual([]);
    expect(p.groups).toEqual([]);
    expect(p.blocks.map((b) => b.id)).toEqual(["a-1", "a-2"]);
    expect(p.blocks[0].body).toContain("## inside");
  });
});
