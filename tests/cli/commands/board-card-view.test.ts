import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readBoard } from "../../../src/cli/commands/board.js";
import { readDetail, renderDetail, type Detail } from "../../../src/cli/board/detail.js";
import type { Size } from "../../../src/cli/board/frame.js";
import { BASIC, NOW, decode, screenCells, screenWidth, styleOf, writeRubric, writeSlice } from "../../helpers/board-frame.js";

const SIZE: Size = { columns: 120, rows: 60 };

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "meto-card-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
});

/** The slice's card opened on the file whose path ends with `file` (the slice file when absent). */
async function opened(id: string, file?: string): Promise<Detail> {
  const board = await readBoard(root);
  const slice = [...board.slices.open, ...board.slices.done].find((s) => s.id === id);
  const detail = await readDetail(root, slice!);
  const chosen = file ? detail.files.findIndex((f) => f.path.endsWith(file)) : 0;
  expect(chosen).toBeGreaterThanOrEqual(0);
  return { ...detail, chosen };
}

const draw = (detail: Detail, size: Size = SIZE, color = false): string[] =>
  renderDetail(detail, size, { now: NOW, ...(color ? BASIC : {}) });

const rowOf = (lines: string[], text: string, from = 0): number => lines.findIndex((l, i) => i >= from && l.includes(text));

const GATE = (verdict: string): string =>
  `GATE: ${verdict}\nCOMMIT: 4be7d10\n\n## Summary\n- Typecheck, build and 12 tests passed.\n- No protected path changed.\n\n## Commands\n| Command | Exit | Time |\n|---|---|---|\n| npx tsc --noEmit | 0 | 6s |\n`;
const SCORE = (verdict: string): string =>
  `Result: ${verdict}\n\n## Summary\n- Criteria met.\n- The loop should be split.\n\n# Tester Rubric\n\n| Dimension | Score |\n|---|---|\n| Code Quality | 3 |\n| Type Safety | 2 |\n| Test Coverage | 1 |\n\n## Critiques\n- one critique\n`;

describe("card view: gate and score files", () => {
  beforeEach(async () => {
    await writeSlice(root, "slice-001", "testing");
    await writeRubric(root, "slice-001-gate-1.md", GATE("FAIL"));
    await writeRubric(root, "slice-001-gate-2.md", GATE("PASS"));
    await writeRubric(root, "slice-001-score-2.md", SCORE("CONDITIONAL PASS"));
  });

  it("a gate or score file opens with its verdict badge, then a SUMMARY box with its Summary bullets", async () => {
    const gate = draw(await opened("slice-001", "gate-2.md"));
    const badge = rowOf(gate, "✓ PASS");
    expect(gate[badge]).toMatch(/✓ PASS\s+gate · round 2 · commit 4be7d10/);
    const top = rowOf(gate, "╭─ SUMMARY");
    const bottom = rowOf(gate, "╰", top);
    expect(top - badge).toBeGreaterThan(0);
    expect(top - badge).toBeLessThanOrEqual(2);
    const box = gate.slice(top, bottom).join("\n");
    expect(box).toContain("• Typecheck, build and 12 tests passed.");
    expect(box).toContain("• No protected path changed.");
    expect(rowOf(gate, "Commands")).toBeGreaterThan(bottom);
    for (const raw of ["GATE:", "COMMIT:", "## Summary"]) expect(gate.join("\n")).not.toContain(raw);

    const score = draw(await opened("slice-001", "score-2.md"));
    expect(score[rowOf(score, "~ CONDITIONAL PASS")]).toMatch(/~ CONDITIONAL PASS\s+review · round 2$|~ CONDITIONAL PASS\s+review · round 2\s/);
    expect(rowOf(score, "╭─ SUMMARY")).toBeGreaterThan(rowOf(score, "~ CONDITIONAL PASS"));
    expect(rowOf(score, "• Criteria met.")).toBeGreaterThan(rowOf(score, "╭─ SUMMARY"));
    expect(rowOf(score, "Tester Rubric")).toBeGreaterThan(rowOf(score, "• The loop should be split."));
    expect(draw(await opened("slice-001", "gate-1.md")).join("\n")).toContain("✗ FAIL");
  });

  it("colours the verdict badge green, yellow or red", async () => {
    const bg = async (file: string, badge: string): Promise<string | undefined> => styleOf(draw(await opened("slice-001", file), SIZE, true), badge).at(-1);
    expect(await bg("gate-2.md", "✓ PASS")).toBe("42");
    expect(await bg("score-2.md", "~ CONDITIONAL PASS")).toBe("43");
    expect(await bg("gate-1.md", "✗ FAIL")).toBe("41");
  });
});

describe("card view: slice files", () => {
  const HEADER = "**Size:** M | **Model:** opus\n**Blocked by:** None\n";
  const BODY = "\n## What to build\nDraw the **cards** in `boxes`.\n\n## Acceptance criteria\n- [ ] one\n  Verify: `npx vitest run tests/cli`\n";
  const TAIL = "\nCommits: abc1234, def5678\nVerified: npm test 12 passed\nValidated: 2026-12-14 | Result: PASS | Score: s.md\n";

  /** The rows of the box whose top edge has `title`, top to bottom edge. */
  function box(lines: string[], title: string): string[] {
    const top = rowOf(lines, `╭─ ${title} `);
    expect(top).toBeGreaterThanOrEqual(0);
    return lines.slice(top, rowOf(lines, "╰", top) + 1);
  }

  it("a slice file shows the WHAT TO BUILD box, then the header as keys and values with the real state", async () => {
    // Moved to done/ by hand: its Status line still says testing.
    await mkdir(join(root, "ai/slices/done"), { recursive: true });
    await writeFile(join(root, "ai/slices/done/slice-002.md"), `# slice-002 — Boxes\n**Status:** testing\n${HEADER}${BODY}${TAIL}`);
    const lines = draw(await opened("slice-002"));
    expect(lines.join("\n")).toContain("slice-002 · done · round 1 of 3 · M · opus");
    const what = box(lines, "WHAT TO BUILD");
    expect(what.join("\n")).toContain("Draw the cards in boxes.");
    const keys = ["status", "size", "model", "blocked by", "commits", "verified", "validated"];
    const rows = keys.map((k) => rowOf(lines, `${k}  `, rowOf(lines, what[what.length - 1])));
    expect(rows.every((r, i) => r > 0 && (i === 0 || r > rows[i - 1]))).toBe(true);
    const value = (row: number, key: string): string => lines[row].slice(lines[row].indexOf(key)).replace(key, "");
    expect(value(rows[0], "status").trim()).toBe("done");
    expect(value(rows[1], "size").trim()).toBe("M");
    expect(value(rows[4], "commits").trim()).toBe("abc1234, def5678");
    expect(value(rows[6], "validated").trim()).toBe("2026-12-14 | Result: PASS | Score: s.md");
    // Values line up in one column.
    expect(new Set(rows.map((r, i) => lines[r].indexOf(keys[i]) + keys[i].length + value(r, keys[i]).search(/\S/))).size).toBe(1);
    expect(rowOf(lines, "Acceptance criteria")).toBeGreaterThan(rows[rows.length - 1]);
    expect(lines.join("\n")).not.toMatch(/Status:|Commits:|testing/);
  });

  it("a blocked slice opens on a red NEEDS YOU box with its Blocker question, above WHAT TO BUILD", async () => {
    await writeSlice(root, "slice-003", "blocked", `**Blocker:** which date format?\n${HEADER}${BODY}`);
    const lines = draw(await opened("slice-003"));
    const needs = box(lines, "NEEDS YOU");
    expect(needs.join("\n")).toContain("which date format?");
    expect(rowOf(lines, "╭─ NEEDS YOU")).toBeLessThan(rowOf(lines, "╭─ WHAT TO BUILD"));
    expect(rowOf(lines, "status")).toBeGreaterThan(rowOf(lines, "╭─ WHAT TO BUILD"));
    expect(lines[rowOf(lines, "status  ")]).toMatch(/status\s+needs you/);
    const coloured = draw(await opened("slice-003"), SIZE, true);
    expect(styleOf(coloured, "╭─ NEEDS YOU")).toContain("31");
    expect(styleOf(coloured, "NEEDS YOU")).toContain("31");
    expect(styleOf(coloured, "╭─ WHAT TO BUILD")).not.toContain("31");
  });
});

describe("card view: markdown", () => {
  const SPEC = [
    "<!-- a note for agents -->",
    "# Board look",
    "Intro with **bold** and `code` text.",
    "<!--",
    "a comment over",
    "two lines -->",
    "## Acceptance criteria",
    "- [ ] open box",
    "  Verify: `npx vitest run tests/cli`",
    "- [x] done box",
    "- a bullet",
    "### Small heading",
    "| Dimension | Score |",
    "|---|---|",
    "| Code Quality | 3 |",
    "| Type Safety | 2 |",
    "| Test Coverage | 1 |",
    "```ts",
    "const x = 1;",
    "```",
  ].join("\n");

  beforeEach(async () => {
    await mkdir(join(root, "ai/specs"), { recursive: true });
    await writeFile(join(root, "ai/specs/s.md"), SPEC);
    await writeSlice(root, "slice-004", "todo", "**Spec:** ai/specs/s.md\n");
  });

  it("draws no **, # heading marks, backticks or HTML comments", async () => {
    const text = draw(await opened("slice-004", "s.md")).join("\n");
    for (const mark of ["**", "`", "<!--", "-->", "a note for agents", "a comment over", "two lines"]) expect(text).not.toContain(mark);
    expect(text).not.toMatch(/#{1,6} /);
    for (const shown of ["Board look", "Intro with bold and code text.", "Acceptance criteria", "Small heading", "const x = 1;"]) expect(text).toContain(shown);
  });

  it("draws checkboxes, bullets, Verify lines and tables as described", async () => {
    const lines = draw(await opened("slice-004", "s.md"));
    const open = lines[rowOf(lines, "○ open box")];
    expect(open).toBeDefined();
    expect(lines.join("\n")).toContain("✓ done box");
    expect(lines.join("\n")).toContain("• a bullet");
    const verify = lines[rowOf(lines, "open box") + 1];
    expect(verify).toMatch(/verify\s+npx vitest run tests\/cli/);
    expect(verify.indexOf("verify")).toBeGreaterThan(open.indexOf("○"));
    const head = rowOf(lines, "Dimension");
    expect(lines[head + 1].trim()).toMatch(/^─+$/);
    const scoreAt = lines[head].indexOf("Score");
    for (const [name, score] of [["Code Quality", "3"], ["Type Safety", "2"], ["Test Coverage", "1"]]) expect(lines[rowOf(lines, name)][scoreAt]).toBe(score);
  });

  it("colours ## headings, inline code, code fences, checkboxes, dimmed Verify lines and rubric scores", async () => {
    const lines = draw(await opened("slice-004", "s.md"), SIZE, true);
    expect(styleOf(lines, "Acceptance criteria")).toEqual(expect.arrayContaining(["1", "95"]));
    expect(styleOf(lines, "Board look")).not.toContain("95");
    expect(styleOf(lines, "code text")).toContain("33");
    expect(styleOf(lines, "const x")).toContain("33");
    expect(styleOf(lines, "✓ done")).toContain("32");
    expect(styleOf(lines, "npx vitest")).toContain("37");
    const score = (name: string): string[] => {
      const { text, styles } = decode(lines.find((l) => l.includes(name))!);
      return styles[text.lastIndexOf(text.trim().split(/\s+/).pop()!)].split(";");
    };
    expect(score("Code Quality")).toContain("32");
    expect(score("Type Safety")).toContain("33");
    expect(score("Test Coverage")).toContain("31");
  });
});

describe("card view: widths", () => {
  const LONG = "x".repeat(300);
  const WIDE_TEXT = "漢字".repeat(80);
  const MARKDOWN = `\n## What to build\nA ${LONG} word and ${WIDE_TEXT}.\n\n| a | ${LONG} | c |\n|---|---|---|\n| 1 | 2 | 3 |\n\n\`\`\`\n${LONG}\n\`\`\`\n- [ ] ${"many words ".repeat(40)}\n  Verify: \`${LONG}\`\n`;

  /** Each box's right edge stays in the column of its top-right corner, down to its bottom (or the pane's end). */
  function boxesClosed(lines: string[]): boolean {
    const cells = lines.map(screenCells);
    return cells.every((row, y) => {
      const corner = row.indexOf("╮");
      if (corner < 0 || !row.includes("╭")) return true;
      for (let i = y + 1; i < cells.length - 2 && !cells[i].includes("╰"); i++) if (cells[i][corner] !== "│") return false;
      return true;
    });
  }

  it("every line fits the width at 60 and at 200 columns, with boxes closed and a scrollbar on a long file", async () => {
    await mkdir(join(root, "ai/specs"), { recursive: true });
    await writeFile(join(root, "ai/specs/s.md"), MARKDOWN);
    await writeSlice(root, "slice-005", "blocked", `**Blocker:** ${"why ".repeat(40)}${LONG}\n**Spec:** ai/specs/s.md\n${MARKDOWN}`);
    await writeRubric(root, "slice-005-gate-1.md", `GATE: FAIL\nCOMMIT: ${LONG}\n\n## Summary\n- ${LONG}\n- ${WIDE_TEXT}\n${MARKDOWN}`);
    const detail = await opened("slice-005");
    for (const size of [{ columns: 60, rows: 30 }, { columns: 200, rows: 60 }]) {
      for (const color of [false, true]) {
        detail.files.forEach((_, chosen) => {
          const lines = draw({ ...detail, chosen }, size, color);
          expect(lines.length).toBe(size.rows);
          for (const line of lines) expect(screenWidth(line)).toBeLessThanOrEqual(size.columns);
          if (!color) expect(boxesClosed(lines)).toBe(true);
          // At 60 columns every one of these files is longer than the pane.
          if (!color && size.columns === 60) expect(lines.some((l) => screenCells(l)[size.columns - 2] === "┃")).toBe(true);
        });
      }
    }
  });
});
