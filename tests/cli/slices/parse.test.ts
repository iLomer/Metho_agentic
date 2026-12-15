import { describe, it, expect } from "vitest";
import { parseSliceFile } from "../../../src/cli/slices/parse.js";

const FULL = [
  "# Lom_Slice-0593 — A contact page opened over a card link loads its own lists",
  "**Status:** todo",
  "**Epic:** E5 | **Size:** S | **Model:** sonnet",
  "**Spec:** ai/specs/2026-12-09-one-link-per-card.md",
  "**Blocked by:** Lom_Slice-0589, Lom_Slice-0590",
  "**Agent:** meto:epic (E5) · started 2026-12-09T14:02",
  "",
  "## What to build",
  "Text.",
].join("\n");

describe("parseSliceFile", () => {
  it("reads every header field", () => {
    const { slice, problems } = parseSliceFile(FULL, "ai/slices/Lom_Slice-0593.md", false);
    expect(problems).toEqual([]);
    expect(slice).toEqual({
      id: "Lom_Slice-0593",
      title: "A contact page opened over a card link loads its own lists",
      status: "todo",
      epic: "E5",
      size: "S",
      model: "sonnet",
      spec: "ai/specs/2026-12-09-one-link-per-card.md",
      blockedBy: ["Lom_Slice-0589", "Lom_Slice-0590"],
      blocker: undefined,
      agent: "meto:epic (E5) · started 2026-12-09T14:02",
      file: "ai/slices/Lom_Slice-0593.md",
      commits: [],
      history: [],
      round: 1,
      budgetRound: 1,
    });
  });

  const WITH_HISTORY = [
    "# slice-020 — T",
    "**Status:** testing",
    "",
    "## What to build",
    "Text.",
    "",
    "Verified: ok",
    "Commits: a1b2c3d, e4f5a6b",
    "",
    "## History",
    "- Round 1: gate FAIL (ai/rubric/slice-020-gate-1.md)",
    "- Round 2: gate PASS (ai/rubric/slice-020-gate-2.md); score FAIL (ai/rubric/slice-020-2.md)",
    "- New budget",
    "- Round 1: gate PASS (ai/rubric/slice-020-gate-1.md); score CONDITIONAL PASS (ai/rubric/slice-020-3.md)",
    "",
  ].join("\n");

  it("reads the Commits line as SHAs, last one last", () => {
    const { slice } = parseSliceFile(WITH_HISTORY, "ai/slices/slice-020.md", false);
    expect(slice.commits).toEqual(["a1b2c3d", "e4f5a6b"]);
  });

  it("reads History lines as rounds with gate and score, and counts rounds after the last budget marker", () => {
    const { slice } = parseSliceFile(WITH_HISTORY, "ai/slices/slice-020.md", false);
    expect(slice.history).toEqual([
      { kind: "round", round: 1, gate: "FAIL", gateFile: "ai/rubric/slice-020-gate-1.md", score: undefined, scoreFile: undefined },
      { kind: "round", round: 2, gate: "PASS", gateFile: "ai/rubric/slice-020-gate-2.md", score: "FAIL", scoreFile: "ai/rubric/slice-020-2.md" },
      { kind: "budget" },
      { kind: "round", round: 1, gate: "PASS", gateFile: "ai/rubric/slice-020-gate-1.md", score: "CONDITIONAL PASS", scoreFile: "ai/rubric/slice-020-3.md" },
    ]);
    expect(slice.budgetRound).toBe(2);
    const noMarker = WITH_HISTORY.replace("- New budget\n", "");
    expect(parseSliceFile(noMarker, "ai/slices/slice-020.md", false).slice.budgetRound).toBe(4);
  });

  it("a slice with no History or Commits is at round 1 with no commits", () => {
    const { slice } = parseSliceFile(FULL, "ai/slices/Lom_Slice-0593.md", false);
    expect(slice.round).toBe(1);
    expect(slice.history).toEqual([]);
    expect(slice.commits).toEqual([]);
  });

  it("a budget marker as the last History line puts the slice at round 4 and budget round 1", () => {
    const md = "# slice-021 — T\n**Status:** todo\n\n## History\n- Round 1: gate FAIL\n- Round 2: gate FAIL\n- Round 3: gate FAIL\n- New budget\n";
    const { slice } = parseSliceFile(md, "ai/slices/slice-021.md", false);
    expect(slice.round).toBe(4);
    expect(slice.budgetRound).toBe(1);
  });

  it("parses CRLF like LF", () => {
    const lf = parseSliceFile(FULL, "ai/slices/Lom_Slice-0593.md", false);
    const crlf = parseSliceFile(FULL.replace(/\n/g, "\r\n"), "ai/slices/Lom_Slice-0593.md", false);
    expect(crlf).toEqual(lf);
  });

  it("treats 'Blocked by: None' as no blockers", () => {
    const md = "# slice-001 — T\n**Status:** todo\n**Blocked by:** None\n";
    expect(parseSliceFile(md, "ai/slices/slice-001.md", false).slice.blockedBy).toEqual([]);
    const md2 = "# slice-001 — T\n**Status:** todo\n**Blocked by:** none\n";
    expect(parseSliceFile(md2, "ai/slices/slice-001.md", false).slice.blockedBy).toEqual([]);
  });

  it("accepts lower-case keys and -- or - in the title", () => {
    const a = parseSliceFile("# slice-001 -- T\n**status:** testing\n", "ai/slices/slice-001.md", false);
    expect(a.problems).toEqual([]);
    expect(a.slice.status).toBe("testing");
    expect(a.slice.title).toBe("T");
    const b = parseSliceFile("# slice-001 - T\n**status:** testing\n", "ai/slices/slice-001.md", false);
    expect(b.slice.title).toBe("T");
  });

  it("forces done for files in done/", () => {
    const { slice, problems } = parseSliceFile("# slice-004 — T\n**Status:** todo\n", "ai/slices/done/slice-004.md", true);
    expect(slice.status).toBe("done");
    expect(problems).toEqual([]);
  });

  it("reports a missing Status line and defaults to backlog", () => {
    const { slice, problems } = parseSliceFile("# slice-002 — T\n", "ai/slices/slice-002.md", false);
    expect(slice.status).toBe("backlog");
    expect(problems).toEqual(["ai/slices/slice-002.md: no Status line, read as backlog"]);
  });

  it("reports an unknown status and defaults to backlog", () => {
    const { slice, problems } = parseSliceFile("# slice-003 — T\n**Status:** wip\n", "ai/slices/slice-003.md", false);
    expect(slice.status).toBe("backlog");
    expect(problems).toEqual(['ai/slices/slice-003.md: unknown status "wip", read as backlog']);
  });

  it("reads done outside done/ as done and reports the misplaced file", () => {
    for (const raw of ["done", "Done", "DONE"]) {
      const { slice, problems } = parseSliceFile(`# slice-008 — T\n**Status:** ${raw}\n`, "ai/slices/slice-008.md", false);
      expect(slice.status).toBe("done");
      expect(problems).toEqual(["ai/slices/slice-008.md: status is done but the file is not in ai/slices/done/; move it there"]);
    }
  });

  it("accepts 'in progress' with a space, in any case, as in-progress", () => {
    for (const raw of ["in progress", "In Progress", "IN-PROGRESS"]) {
      const { slice, problems } = parseSliceFile(`# slice-009 — T\n**Status:** ${raw}\n`, "ai/slices/slice-009.md", false);
      expect(slice.status).toBe("in-progress");
      expect(problems).toEqual([]);
    }
  });

  it("reads header keys with the colon outside the bold", () => {
    const md = "# slice-012 — T\n**Status**: in-progress\n**Epic**: E2 | **Size**: M\n**Blocked by**: slice-001\n";
    const { slice, problems } = parseSliceFile(md, "ai/slices/slice-012.md", false);
    expect(problems).toEqual([]);
    expect(slice.status).toBe("in-progress");
    expect(slice.epic).toBe("E2");
    expect(slice.size).toBe("M");
    expect(slice.blockedBy).toEqual(["slice-001"]);
  });

  it("takes the id from the file name and reports a header that disagrees", () => {
    const { slice, problems } = parseSliceFile("# slice-011 — X\n**Status:** todo\n", "ai/slices/slice-010.md", false);
    expect(slice.id).toBe("slice-010");
    expect(problems).toEqual(["ai/slices/slice-010.md: header says slice-011, file name says slice-010"]);
  });

  it("reports a missing title line and uses the id as title", () => {
    const { slice, problems } = parseSliceFile("**Status:** todo\n", "ai/slices/slice-005.md", false);
    expect(slice.title).toBe("slice-005");
    expect(problems.length).toBe(1);
    expect(problems[0]).toContain("ai/slices/slice-005.md");
  });

  it("keeps Blocker only for blocked slices", () => {
    const blocked = parseSliceFile(
      "# slice-006 — T\n**Status:** blocked\n**Blocker:** needs src/x.ts (E2)\n",
      "ai/slices/slice-006.md",
      false,
    );
    expect(blocked.slice.blocker).toBe("needs src/x.ts (E2)");
    const todo = parseSliceFile(
      "# slice-006 — T\n**Status:** todo\n**Blocker:** needs src/x.ts (E2)\n",
      "ai/slices/slice-006.md",
      false,
    );
    expect(todo.slice.blocker).toBeUndefined();
  });

  it("unknown header key is a problem", () => {
    const md = "# slice-002 — T\n**Status:** todo\n**Blocked-by:** slice-001\n";
    const { slice, problems } = parseSliceFile(md, "slice-002.md", false);
    expect(problems).toEqual(['slice-002.md: unknown header key "Blocked-by"']);
    expect(slice.blockedBy).toEqual([]);
  });

  it("reports an unknown key once, and not past the first ## heading", () => {
    const md = "# slice-002 — T\n**Status:** todo\n**Foo:** a | **foo:** b\n\n## Notes\n**Bar:** x\n";
    expect(parseSliceFile(md, "slice-002.md", false).problems).toEqual(['slice-002.md: unknown header key "Foo"']);
  });

  it("accepts Seams as a known key", () => {
    const md = "# slice-002 — T\n**Status:** todo\n**Seams:** a\n";
    expect(parseSliceFile(md, "slice-002.md", false).problems).toEqual([]);
  });

  it("BOM is ignored", () => {
    const { slice, problems } = parseSliceFile("\uFEFF# slice-001 — T\n**Status:** todo", "ai/slices/slice-001.md", false);
    expect(problems).toEqual([]);
    expect(slice.status).toBe("todo");
  });

  it("title line is not read as a header", () => {
    const md = "# slice-001 — Fix **Status:** todo parsing\n**Status:** backlog\n";
    const { slice, problems } = parseSliceFile(md, "ai/slices/slice-001.md", false);
    expect(slice.status).toBe("backlog");
    expect(problems).toEqual([]);
  });

  it("an Epic placeholder means no epic", () => {
    for (const v of ["none (shared TextField)", "-", "None", "n/a", "none"]) {
      const md = `# slice-001 — T\n**Status:** todo\n**Epic:** ${v}\n`;
      expect(parseSliceFile(md, "ai/slices/slice-001.md", false).slice.epic).toBeUndefined();
    }
  });

  it("done slices produce no unknown-key problems", () => {
    const md = "# slice-001 — T\n**Status:** done\n**Foo:** x\n";
    expect(parseSliceFile(md, "ai/slices/done/slice-001.md", true).problems).toEqual([]);
  });
});
