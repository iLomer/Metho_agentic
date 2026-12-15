import { describe, it, expect } from "vitest";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addBodyLine, appendHistoryLine, setHeaderLine } from "../../../src/cli/slices/write.js";
import { formatBudgetLine, formatRoundLine } from "../../../src/cli/slices/history.js";
import { parseSliceFile } from "../../../src/cli/slices/parse.js";

const LF = [
  "# slice-030 — T",
  "**Status:** todo",
  "**Epic:** E1 | **Size:** S | **Model:** sonnet",
  "**Spec:** ai/specs/x.md",
  "",
  "## What to build",
  "Text.",
  "",
  "Verified: ok",
  "",
].join("\n");

const both = (name: string, fn: (md: string, eol: string) => void) =>
  it(name, () => {
    fn(LF, "\n");
    fn(LF.replace(/\n/g, "\r\n"), "\r\n");
  });

/** Lines that differ between two texts, ignoring nothing: same count and equal except at `changed` indexes. */
function otherLinesSame(before: string, after: string, allowed: number): void {
  const a = before.split(/(?<=\n)/);
  const b = after.split(/(?<=\n)/);
  const kept = a.filter((l) => b.includes(l));
  expect(a.length - kept.length).toBeLessThanOrEqual(allowed);
  expect(b.filter((l) => !a.includes(l)).length).toBeLessThanOrEqual(allowed + 1);
}

describe("setHeaderLine", () => {
  both("replaces Status and leaves every other line byte-for-byte", (md, eol) => {
    const out = setHeaderLine(md, "Status", "in-progress");
    expect(out).toBe(md.replace("**Status:** todo", "**Status:** in-progress"));
    expect(parseSliceFile(out, "ai/slices/slice-030.md", false).slice.status).toBe("in-progress");
    expect(out.includes(eol)).toBe(true);
  });

  both("adds Agent and Blocker in the header, above the first ## heading", (md, eol) => {
    const out = setHeaderLine(md, "Agent", "meto:developer · started 2026-12-14");
    const lines = out.split(/\r?\n/);
    expect(lines.indexOf("**Agent:** meto:developer · started 2026-12-14")).toBeLessThan(lines.indexOf("## What to build"));
    expect(out.replace(`**Agent:** meto:developer · started 2026-12-14${eol}`, "")).toBe(md);
    const again = setHeaderLine(out, "Agent", "other");
    expect(again.match(/\*\*Agent:\*\*/g)?.length).toBe(1);
    expect(setHeaderLine(md, "Blocker", "needs a decision")).toContain("**Blocker:** needs a decision");
  });

  it("changes one field of a line that holds several", () => {
    const out = setHeaderLine(LF, "Size", "M");
    expect(out).toBe(LF.replace("**Size:** S", "**Size:** M"));
  });
});

describe("appendHistoryLine and addBodyLine", () => {
  both("creates the History section at the end, changing nothing above", (md, eol) => {
    const line = formatRoundLine({ round: 1, gate: "FAIL", gateFile: "g.md", score: undefined, scoreFile: undefined });
    const out = appendHistoryLine(md, line);
    expect(out.startsWith(md)).toBe(true);
    expect(out.slice(md.length)).toBe(`${eol}## History${eol}${line}${eol}`);
    const { slice } = parseSliceFile(out, "ai/slices/slice-030.md", false);
    expect(slice.history).toHaveLength(1);
    expect(slice.round).toBe(2);
  });

  both("appends to an existing section and marks a new budget", (md) => {
    let out = appendHistoryLine(md, formatRoundLine({ round: 1, gate: "PASS", gateFile: "g1.md", score: "FAIL", scoreFile: "s1.md" }));
    out = appendHistoryLine(out, formatBudgetLine());
    out = appendHistoryLine(out, formatRoundLine({ round: 1, gate: "PASS", gateFile: "g2.md", score: undefined, scoreFile: undefined }));
    const { slice } = parseSliceFile(out, "ai/slices/slice-030.md", false);
    expect(slice.history.map((e) => e.kind)).toEqual(["round", "budget", "round"]);
    expect(slice.round).toBe(2);
    expect(out.match(/## History/g)?.length).toBe(1);
    otherLinesSame(md, out, 3);
  });

  both("adds a body line before History without touching other lines", (md, eol) => {
    const withHistory = appendHistoryLine(md, "- Round 1: gate FAIL");
    const out = addBodyLine(withHistory, "Validated: 2026-12-14 PASS ai/rubric/x.md");
    const lines = out.split(/\r?\n/);
    expect(lines.indexOf("Validated: 2026-12-14 PASS ai/rubric/x.md")).toBeLessThan(lines.indexOf("## History"));
    expect(out.replace(`Validated: 2026-12-14 PASS ai/rubric/x.md${eol}`, "")).toBe(withHistory);
  });
});

describe("on files", () => {
  it("round-trips a CRLF slice file in a temp folder", async () => {
    const dir = await mkdtemp(join(tmpdir(), "meto-write-"));
    const file = join(dir, "slice-030.md");
    const crlf = LF.replace(/\n/g, "\r\n");
    await writeFile(file, crlf);
    const out = appendHistoryLine(setHeaderLine(await readFile(file, "utf8"), "Status", "testing"), "- Round 1: gate PASS (g.md)");
    await writeFile(file, out);
    const back = await readFile(file, "utf8");
    expect(back.replace(/\r\n/g, "\n").includes("\r")).toBe(false);
    expect(back.split("\n").every((l, i, all) => i === all.length - 1 || l.endsWith("\r"))).toBe(true);
    expect(back).toContain("**Status:** testing\r\n");
  });
});
