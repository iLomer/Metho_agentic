import { describe, it, expect } from "vitest";
import { blockedByFrom, epicFrom, modelFrom, renderSlice, sliceFileId } from "../../../src/cli/migrate/convert.js";
import type { OldBlock } from "../../../src/cli/migrate/columns.js";
import { KNOWN_HEADER_KEYS, parseSliceFile } from "../../../src/cli/slices/parse.js";

function block(id: string, fields: Record<string, string>, body: string): OldBlock {
  return { id, title: "Title", fields: new Map(Object.entries(fields)), body, file: "ai/tasks/tasks-todo.md", line: 5 };
}

describe("sliceFileId", () => {
  it("replaces each run of characters outside [A-Za-z0-9_.-] with one hyphen", () => {
    expect(sliceFileId("slice-017 follow-up 2")).toBe("slice-017-follow-up-2");
    expect(sliceFileId("a  /  b")).toBe("a-b");
    expect(sliceFileId("x: y")).toBe("x-y");
    expect(sliceFileId("slice-017 - retry")).toBe("slice-017-retry");
    expect(sliceFileId("a--b")).toBe("a--b");
  });

  it("keeps an id that is already safe", () => {
    expect(sliceFileId("Lom_Slice-0301b")).toBe("Lom_Slice-0301b");
    expect(sliceFileId("slice-1.2")).toBe("slice-1.2");
  });
});

describe("epicFrom", () => {
  it("takes the first E<n>", () => {
    expect(epicFrom("E5 then E3")).toBe("E5");
    expect(epicFrom("E12")).toBe("E12");
  });

  it("reads none and a missing field as no epic", () => {
    expect(epicFrom("none (shared TextField is E1's)")).toBeUndefined();
    expect(epicFrom("None")).toBeUndefined();
    expect(epicFrom(undefined)).toBeUndefined();
    expect(epicFrom("Accounts")).toBeUndefined();
  });
});

describe("blockedByFrom", () => {
  const known = new Set(["slice-001", "slice-002", "Lom_Slice-0301b"]);

  it("finds known ids joined by prose connectors", () => {
    expect(blockedByFrom("slice-001 and Lom_Slice-0301b", known)).toEqual({
      ids: ["slice-001", "Lom_Slice-0301b"],
      freeText: false,
    });
    expect(blockedByFrom("slice-001, slice-002", known)).toEqual({ ids: ["slice-001", "slice-002"], freeText: false });
  });

  it("reads none as no blockers", () => {
    expect(blockedByFrom("none", known)).toEqual({ ids: [], freeText: false });
    expect(blockedByFrom(" None. ", known)).toEqual({ ids: [], freeText: false });
    expect(blockedByFrom("", known)).toEqual({ ids: [], freeText: false });
  });

  it("reads text that starts with none like any other text", () => {
    expect(blockedByFrom("none until slice-020 lands", known)).toEqual({ ids: ["slice-020"], freeText: true });
    expect(blockedByFrom("None (after slice-020)", known)).toEqual({ ids: ["slice-020"], freeText: true });
    expect(blockedByFrom("none, slice-001", known)).toEqual({ ids: ["slice-001"], freeText: false });
    expect(blockedByFrom("none yet", known)).toEqual({ ids: [], freeText: true });
  });

  it("flags free text", () => {
    expect(blockedByFrom("the next iOS build", known)).toEqual({ ids: [], freeText: true });
    expect(blockedByFrom("slice-001 (after the API lands)", known)).toEqual({ ids: ["slice-001"], freeText: true });
  });

  it("keeps an unknown id that is shaped like one", () => {
    expect(blockedByFrom("slice-158", known)).toEqual({ ids: ["slice-158"], freeText: false });
  });

  it("matches known ids longest first, never a shorter id inside a longer one", () => {
    const ids = new Set(["slice-01", "slice-017 follow-up 2"]);
    expect(blockedByFrom("slice-017", ids).ids).toEqual(["slice-017"]);
    expect(blockedByFrom("slice-017 follow-up 2", ids)).toEqual({ ids: ["slice-017 follow-up 2"], freeText: false });
    expect(blockedByFrom("slice-01", ids).ids).toEqual(["slice-01"]);
  });

  it("lists each id once", () => {
    expect(blockedByFrom("slice-001, slice-001", known).ids).toEqual(["slice-001"]);
  });
});

describe("modelFrom", () => {
  it("takes a known model from the first word, lowercased", () => {
    expect(modelFrom("haiku")).toBe("haiku");
    expect(modelFrom("Opus (schema change)")).toBe("opus");
    expect(modelFrom("sonnet / opus")).toBe("sonnet");
    expect(modelFrom("fable")).toBe("fable");
  });

  it("returns undefined for anything else", () => {
    expect(modelFrom(undefined)).toBeUndefined();
    expect(modelFrom("")).toBeUndefined();
    expect(modelFrom("gpt-4")).toBeUndefined();
    expect(modelFrom("the big one")).toBeUndefined();
  });
});

describe("renderSlice", () => {
  const todo = block("slice-003", { epic: "E5", size: "S", model: "haiku" }, "Body line one.\n\n**Acceptance Criteria**\n- [ ] Done");

  it("writes the header lines and the body verbatim under ## From 0.x", () => {
    const md = renderSlice({ ...todo, title: "Title" }, "todo", ["slice-001", "slice-002"]);
    expect(md).toBe(
      [
        "# slice-003 — Title",
        "**Status:** todo | **Epic:** E5 | **Size:** S | **Model:** haiku",
        "**Blocked by:** slice-001, slice-002",
        "",
        "## From 0.x",
        "Body line one.",
        "",
        "**Acceptance Criteria**",
        "- [ ] Done",
        "",
      ].join("\n"),
    );
    expect(parseSliceFile(md, "ai/slices/slice-003.md", false).problems).toEqual([]);
    const s = parseSliceFile(md, "ai/slices/slice-003.md", false).slice;
    expect([s.status, s.epic, s.size, s.model, s.blockedBy]).toEqual(["todo", "E5", "S", "haiku", ["slice-001", "slice-002"]]);
  });

  it("writes Blocked by: None when nothing blocks it", () => {
    const md = renderSlice(todo, "backlog", []);
    expect(md).toContain("\n**Blocked by:** None\n");
    expect(parseSliceFile(md, "ai/slices/slice-003.md", false).slice.blockedBy).toEqual([]);
  });

  it("names the 0.x id first when the file id differs", () => {
    const b = block("slice-017 follow-up 2", { epic: "E4", size: "XS" }, "Show a hint.");
    const md = renderSlice(b, "in-progress", []);
    expect(md.startsWith("# slice-017-follow-up-2 — Title\n")).toBe(true);
    expect(md).toContain("## From 0.x\n0.x ID: `slice-017 follow-up 2`\n\nShow a hint.\n");
    expect(parseSliceFile(md, "ai/slices/slice-017-follow-up-2.md", false).problems).toEqual([]);
  });

  it("gives a done slice no Status field", () => {
    const md = renderSlice(block("slice-012", { epic: "E3", size: "M" }, "Export."), "done", []);
    expect(md).not.toContain("**Status:**");
    expect(md).toContain("**Epic:** E3 | **Size:** M\n");
    expect(parseSliceFile(md, "ai/slices/done/slice-012.md", true).problems).toEqual([]);
  });

  it("writes only the model word, and no Model line for a model it does not know", () => {
    const opus = renderSlice(block("s-1", { model: "Opus (schema change)" }, "x"), "todo", []);
    expect(opus.split("\n")[1]).toBe("**Status:** todo | **Model:** opus");
    const odd = renderSlice(block("s-1", { model: "gpt-4", size: "XS/S" }, "x"), "todo", []);
    expect(odd.split("\n")[1]).toBe("**Status:** todo | **Size:** XS/S");
  });

  it("writes only header keys the slice parser knows", () => {
    const b = block("slice-017 follow-up 2", { epic: "E1", size: "S", model: "haiku", "depends on": "x", blocks: "y", completed: "z" }, "**Score:** 3");
    for (const status of ["backlog", "done"] as const) {
      const header = renderSlice(b, status, ["slice-001"]).split("\n## From 0.x")[0];
      const keys = [...header.matchAll(/\*\*([^*:]+):\*\*/g)].map((m) => m[1].toLowerCase());
      expect(keys.length).toBeGreaterThan(0);
      for (const k of keys) expect(KNOWN_HEADER_KEYS).toContain(k);
    }
  });

  it("leaves out an epic that is a placeholder and fields that are missing", () => {
    const md = renderSlice(block("Lom_Slice-0301b", { epic: "none (shared TextField)" }, "Retry."), "backlog", []);
    expect(md.split("\n")[1]).toBe("**Status:** backlog");
  });

  it("keeps a ## line inside the body out of the header", () => {
    const md = renderSlice(block("slice-013", { epic: "E3" }, "```\n## not a heading\n```"), "done", []);
    expect(md).toContain("## From 0.x\n```\n## not a heading\n```\n");
    expect(parseSliceFile(md, "ai/slices/done/slice-013.md", true).problems).toEqual([]);
  });
});
