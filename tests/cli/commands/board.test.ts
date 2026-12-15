import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BASIC, badgeColours, cards, column, columnRows, everyStatus, frameOf, headings, numbers, styleOf, writeRubric, writeSlice } from "../../helpers/board-frame.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "meto-board-"));
  await mkdir(join(root, "ai/slices/done"), { recursive: true });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("board cards", () => {
  it("renders five columns with the right cards and counts", async () => {
    await everyStatus(root);
    const frame = await frameOf(root);
    expect(headings(frame)).toEqual(["Ready todo 2", "Building builder 1", "Testing gate · tester 1", "Needs you you 1", "Done passed 3"]);
    expect(numbers(frame, "Ready")).toEqual(["002", "003"]);
    expect(numbers(frame, "Building")).toEqual(["004"]);
    expect(numbers(frame, "Testing")).toEqual(["005"]);
    expect(numbers(frame, "Needs you")).toEqual(["006"]);
    expect(numbers(frame, "Done")).toEqual(["012", "011", "010"]);
    expect(column(frame, "Ready")).toContain("Title of slice-002");
  });

  it("draws a card as a rounded box with an empty row above and below its text, and 2 spaces at each side when 24 wide or more", async () => {
    const word = "Supercalifragilisticexpialidocious-and-then-some";
    await writeFile(join(root, "ai/slices/slice-002.md"), `# slice-002 — ${word}\n**Status:** todo\n`);
    await writeSlice(root, "slice-004", "in-progress");
    const rows = columnRows(await frameOf(root, { columns: 200, rows: 40 }), "Ready").filter((r) => r.trim() !== "");
    expect(rows[0]).toMatch(/^╭─+╮$/);
    expect(rows[0]).toHaveLength(40);
    expect(rows[1]).toBe(`│${" ".repeat(38)}│`);
    const text = rows.slice(2, -2);
    expect(text).toHaveLength(3);
    for (const row of text) {
      expect(row).toHaveLength(40);
      expect(row).toMatch(/^│  \S.*  │$/);
    }
    // The title, cut to the width of the text, still leaves 2 spaces before the border.
    expect(text[1]).toMatch(/^│  Supercalifragilistic\S{13}…  │$/);
    expect(rows.at(-2)).toBe(`│${" ".repeat(38)}│`);
    expect(rows.at(-1)).toMatch(/^╰─+╯$/);
  });

  it("keeps 1 space at each side when the card is under 24 wide", async () => {
    await everyStatus(root);
    const rows = columnRows(await frameOf(root, { columns: 120, rows: 40 }), "Ready").filter((r) => r.trim() !== "");
    expect(rows[0]).toHaveLength(22);
    expect(rows[2]).toMatch(/^│ ● 002 +│$/);
    expect(rows[3]).toBe("│ Title of slice-002 │");
  });

  it("says where each slice is: ready to build, waits on, builder and time, awaiting review, the Blocker, passed or notes with the day", async () => {
    await writeSlice(root, "slice-002", "todo");
    await writeSlice(root, "slice-003", "todo", "**Blocked by:** slice-004, slice-010\n");
    await writeSlice(root, "slice-004", "in-progress", "**Agent:** meto:developer · started 2026-12-14T11:48:00\n");
    await writeSlice(root, "slice-007", "in-progress", "**Agent:** meto:epic (E2) · started 2026-12-14T10:55:00\n");
    await writeSlice(root, "slice-005", "testing");
    await writeSlice(root, "slice-006", "blocked", "**Blocker:** which date format?\n");
    await writeSlice(root, "slice-010", "done", "\nValidated: 2026-12-14 | Result: PASS | Score: s.md\n");
    await writeSlice(root, "slice-011", "done", "\nValidated: 2026-12-03 | Result: CONDITIONAL PASS | Score: s.md\n");
    const frame = await frameOf(root);
    const status = (name: string): string[] => cards(frame, name).map((c) => c[2]);
    expect(status("Ready")).toEqual(["ready to build", "waits on 004"]);
    expect(status("Building")).toEqual(["developer · 12m", "epic (E2) · 1h 5m"]);
    expect(status("Testing")).toEqual(["awaiting review"]);
    expect(status("Needs you")).toEqual(["which date format?"]);
    expect(status("Done")).toEqual(["passed · 14 Dec", "notes · 3 Dec"]);

    const colours = await frameOf(root, undefined, BASIC);
    expect(styleOf(colours, "which date format?")).toContain("31");
    expect(styleOf(colours, "notes · 3 Dec")).toContain("33");
    expect(styleOf(colours, "passed · 14 Dec")).toContain("32");
  });

  it("shows the number, then size and model when they fit, and the title in up to 3 lines cut with … after", async () => {
    const title = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega";
    await writeFile(join(root, "ai/slices/Lom_Slice-0032.md"), `# Lom_Slice-0032 — ${title}\n**Status:** todo\n**Size:** M | **Model:** opus\n`);
    const [card] = cards(await frameOf(root, { columns: 100, rows: 40 }), "Ready");
    expect(card[0]).toBe("● 0032 · M · opus");
    expect(card.slice(1, 4).join(" ")).toMatch(/^alpha beta gamma/);
    expect(card[3]).toMatch(/…$/);
    expect(card[4]).toBe("ready to build");
  });

  it("shows a long Blocker over up to 3 lines, cut with … after", async () => {
    await writeSlice(root, "slice-006", "blocked", "**Blocker:** should the export keep the old column order or sort by date as the new spec says, and what about the archived rows that have no date at all\n");
    const [card] = cards(await frameOf(root, { columns: 100, rows: 40 }), "Needs you");
    const blocker = card.slice(2);
    expect(blocker).toHaveLength(3);
    expect(blocker.join(" ")).toMatch(/^should the export/);
    expect(blocker[2]).toMatch(/…$/);
  });
});

describe("board rounds", () => {
  const roundRows = (card: string[]): string[] => card.filter((l) => /^R\d+ /.test(l));
  // Badge backgrounds in the basic colours.
  const GREEN = "42";
  const RED = "41";
  const YELLOW = "43";
  const GREY = "100";

  it("draws one row per round from History with gate and review badges coloured by verdict", async () => {
    const history = [
      "## History",
      "- Round 1: gate FAIL (ai/rubric/slice-006-gate-1.md)",
      "- Round 2: gate PASS (ai/rubric/slice-006-gate-2.md); score FAIL (ai/rubric/slice-006-score-2.md)",
      "- Round 3: gate PASS (ai/rubric/slice-006-gate-3.md); score CONDITIONAL PASS (ai/rubric/slice-006-score-3.md)",
    ].join("\n");
    await writeSlice(root, "slice-006", "blocked", `**Blocker:** a question\n\n${history}\n`);
    const [card] = cards(await frameOf(root), "Needs you");
    expect(roundRows(card)).toEqual(["R1  gate   review", "R2  gate   review", "R3  gate   review"]);
    expect(badgeColours(await frameOf(root, undefined, BASIC), "Needs you")).toEqual([
      [RED, GREY],
      [GREEN, RED],
      [GREEN, YELLOW],
    ]);
  });

  it("shows the last 3 rounds", async () => {
    const lines = [1, 2, 3].map((n) => `- Round ${n}: gate FAIL`).join("\n");
    await writeSlice(root, "slice-006", "blocked", `**Blocker:** q\n\n## History\n${lines}\n- New budget\n- Round 4: gate PASS; score FAIL\n`);
    const [card] = cards(await frameOf(root), "Needs you");
    expect(roundRows(card).map((r) => r.split(" ")[0])).toEqual(["R2", "R3", "R4"]);
  });

  it("reads rounds from the round files when History has none, and from the 2.0 score file names", async () => {
    await writeSlice(root, "slice-005", "testing");
    await writeRubric(root, "slice-005-gate-1.md", "GATE: PASS\nCOMMIT: abc\n");
    await writeSlice(root, "slice-012", "done", "\nValidated: 2026-12-12 | Result: PASS | Score: s.md\n");
    await writeRubric(root, "slice-012-gate-1.md", "GATE: FAIL\nCOMMIT: abc\n");
    await writeRubric(root, "slice-012-gate-2.md", "GATE: PASS\nCOMMIT: def\n");
    await writeRubric(root, "slice-012-score-2.md", "Result: PASS\n\n## Summary\n- ok\n");
    await writeSlice(root, "slice-011", "done", "\nValidated: 2026-12-11 | Result: PASS | Score: s.md\n");
    await writeRubric(root, "slice-011-score.md", "# Tester Rubric\n\n## Outcome\n\nFAIL\n");
    await writeRubric(root, "slice-011-retest-score.md", "# Tester Rubric\n\n## Outcome\n\nCONDITIONAL PASS\n");
    await writeRubric(root, "slice-011-retest-2-score.md", "Result: PASS\n");

    const plain = await frameOf(root);
    expect(roundRows(cards(plain, "Testing")[0])).toEqual(["R1  gate   review"]);
    expect(cards(plain, "Done").map((c) => roundRows(c).map((r) => r.split(" ")[0]))).toEqual([["R1", "R2"], ["R1", "R2", "R3"]]);

    const frame = await frameOf(root, undefined, BASIC);
    expect(badgeColours(frame, "Testing")).toEqual([[GREEN, GREY]]);
    expect(badgeColours(frame, "Done")).toEqual([
      [RED, GREY],
      [GREEN, GREEN],
      [GREY, RED],
      [GREY, YELLOW],
      [GREY, GREEN],
    ]);
  });

  it("shows the current round of a slice being built or tested with grey badges, and none on a slice not started", async () => {
    await writeSlice(root, "slice-004", "in-progress", "\n## History\n- Round 1: gate FAIL (ai/rubric/slice-004-gate-1.md)\n");
    await writeSlice(root, "slice-005", "testing");
    await writeSlice(root, "slice-002", "todo");
    const plain = await frameOf(root);
    expect(roundRows(cards(plain, "Building")[0])).toEqual(["R1  gate   review", "R2  gate   review"]);
    expect(roundRows(cards(plain, "Testing")[0])).toEqual(["R1  gate   review"]);
    expect(roundRows(cards(plain, "Ready")[0])).toEqual([]);
    const frame = await frameOf(root, undefined, BASIC);
    expect(badgeColours(frame, "Building")).toEqual([
      [RED, GREY],
      [GREY, GREY],
    ]);
    expect(badgeColours(frame, "Testing")).toEqual([[GREY, GREY]]);
  });
});
