import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { readBoard } from "../../../src/cli/commands/board.js";
import type { Board } from "../../../src/cli/board/columns.js";
import { renderFrame } from "../../../src/cli/board/frame.js";
import { applyKey, initialSelection, readKeys, type Selection } from "../../../src/cli/board/keys.js";

const WIDE = { columns: 160, rows: 80 };

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "meto-board-"));
  await mkdir(join(root, "ai/slices/done"), { recursive: true });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const slice = (id: string, status: string, extra = "") => `# ${id} — Title of ${id}\n**Status:** ${status}\n${extra}`;

async function write(id: string, status: string, extra = ""): Promise<void> {
  const folder = status === "done" ? "ai/slices/done" : "ai/slices";
  await writeFile(join(root, folder, `${id}.md`), slice(id, status, extra));
}

/** One of each status, two ready. */
async function everyStatus(): Promise<void> {
  await write("slice-001", "backlog");
  await write("slice-002", "todo");
  await write("slice-003", "todo");
  await write("slice-004", "in-progress");
  await write("slice-005", "testing");
  await write("slice-006", "blocked", "**Blocker:** which date format?\n");
  await write("slice-010", "done");
  await write("slice-011", "done");
  await write("slice-012", "done");
}

const isRule = (line: string): boolean => /^[─┼]+$/.test(line);

/** The column titles row: the line above the rule. */
function titleRow(frame: string[]): number {
  const i = frame.findIndex(isRule) - 1;
  expect(i).toBeGreaterThanOrEqual(0);
  return i;
}

const titles = (frame: string[]): string[] => frame[titleRow(frame)].split("│").map((c) => c.trim());

/** The non-blank text of one column, top to bottom, read under its title. */
function column(frame: string[], name: string): string[] {
  const row = titleRow(frame);
  const i = titles(frame).findIndex((t) => t.startsWith(name));
  expect(i).toBeGreaterThanOrEqual(0);
  return frame
    .slice(row + 1)
    .filter((l) => !isRule(l))
    .map((l) => (l.split("│")[i] ?? "").trim())
    .filter((c) => c !== "");
}

/** The ID lines of a column (a card's first line, ">" marking the selected one). */
const ids = (cells: string[]): string[] => cells.filter((c) => /^>?slice-\d+$/.test(c)).map((c) => c.replace(/^>/, ""));

/** The selection after the terminal sends `input` (raw bytes, as a keypress arrives). */
const press = (board: Board, selection: Selection, input: string): Selection =>
  readKeys(input).reduce((sel, key) => applyKey(board, sel, key), selection);

async function frameOf(size = WIDE): Promise<string[]> {
  const board = await readBoard(root);
  return renderFrame(board, size, initialSelection(board));
}

describe("board frame", () => {
  it("renders five columns with the right cards and counts", async () => {
    await everyStatus();
    const frame = await frameOf();
    expect(titles(frame)).toEqual(["Ready 2", "Building 1", "Testing 1", "Needs you 1", "Done 3"]);
    expect(ids(column(frame, "Ready"))).toEqual(["slice-002", "slice-003"]);
    expect(ids(column(frame, "Building"))).toEqual(["slice-004"]);
    expect(ids(column(frame, "Testing"))).toEqual(["slice-005"]);
    expect(ids(column(frame, "Needs you"))).toEqual(["slice-006"]);
    expect(ids(column(frame, "Done")).sort()).toEqual(["slice-010", "slice-011", "slice-012"]);
    expect(column(frame, "Ready")).toContain("Title of slice-002");
  });

  it("shows one chip row per round from History, and a blocked card's Blocker", async () => {
    await everyStatus();
    await write(
      "slice-005",
      "testing",
      [
        "**Epic:** E2",
        "",
        "## History",
        "- Round 1: gate FAIL (ai/rubric/slice-005-gate-1.md)",
        "- Round 2: gate PASS (ai/rubric/slice-005-gate-2.md); score FAIL (ai/rubric/slice-005-2.md)",
        "- New budget",
        "- Round 1: gate PASS (ai/rubric/slice-005-gate-3.md); score CONDITIONAL PASS (ai/rubric/slice-005-3.md)",
        "",
      ].join("\n"),
    );
    const frame = await frameOf();
    expect(column(frame, "Testing")).toEqual([
      "slice-005",
      "Title of slice-005",
      "E2",
      "R1 G✗",
      "R2 G✓ S✗",
      "new budget",
      "R1 G✓ S~",
    ]);
    expect(column(frame, "Needs you")).toEqual(["slice-006", "Title of slice-006", "Blocker: which date format?"]);
    expect(column(frame, "Ready")).not.toContain("R1 G✗");
  });

  it("shows no waiting line when all blockers are done", async () => {
    await write("slice-010", "done");
    await write("slice-002", "todo", "**Blocked by:** slice-010\n");
    const frame = await frameOf();
    expect(column(frame, "Ready").map((c) => c.replace(/^>/, ""))).toEqual(["slice-002", "Title of slice-002"]);
  });

  it("shows waiting on with only the blockers that are not done", async () => {
    await write("slice-010", "done");
    await write("slice-004", "in-progress");
    await write("slice-005", "testing");
    await write("slice-002", "todo", "**Blocked by:** slice-010, slice-004, slice-005\n");
    const frame = await frameOf({ columns: 220, rows: 40 });
    expect(column(frame, "Ready").map((c) => c.replace(/^>/, ""))).toEqual(["slice-002", "Title of slice-002", "waiting on slice-004, slice-005"]);
  });

  it("lists slices that can start before waiting ones in Ready", async () => {
    await write("slice-004", "in-progress");
    await write("slice-002", "todo", "**Blocked by:** slice-004\n");
    await write("slice-003", "todo");
    await write("slice-005", "todo");
    const frame = await frameOf();
    expect(ids(column(frame, "Ready"))).toEqual(["slice-003", "slice-005", "slice-002"]);
  });

  it("cuts the waiting line to fit at 60 columns", async () => {
    await write("slice-004", "in-progress");
    await write("slice-002", "todo", "**Blocked by:** slice-004, Lom_Slice-0100, Lom_Slice-0101, Lom_Slice-0102\n");
    await write("slice-004", "in-progress");
    await write("Lom_Slice-0100", "in-progress");
    await write("Lom_Slice-0101", "in-progress");
    await write("Lom_Slice-0102", "in-progress");
    const frame = await frameOf({ columns: 60, rows: 40 });
    const cell = column(frame, "Ready").find((c) => c.startsWith("waiting"));
    expect(cell).toBeDefined();
    expect(cell).toMatch(/…$/);
    for (const line of frame) expect(line.length).toBeLessThanOrEqual(60);
    expect(frame.filter((l) => l.includes("│")).every((l) => l.split("│").length === 5)).toBe(true);
  });

  it("wraps a long Blocker over a few lines in a narrow column", async () => {
    await write("slice-006", "blocked", "**Blocker:** should the export keep the old column order or sort by date as the new spec says\n");
    const frame = await frameOf({ columns: 100, rows: 40 });
    const card = column(frame, "Needs you");
    expect(ids(card)).toEqual(["slice-006"]);
    const blocker = card.slice(2);
    expect(blocker.length).toBeGreaterThan(1);
    expect(blocker.length).toBeLessThanOrEqual(3);
    expect(blocker.join(" ")).toMatch(/^Blocker: should the export keep the old/);
  });

  it("counts backlog in the header, and b shows the backlog slices and back", async () => {
    await everyStatus();
    await write("slice-007", "backlog");
    const board = await readBoard(root);
    const start = initialSelection(board);
    const frame = renderFrame(board, WIDE, start);
    expect(frame[0]).toContain(basename(root));
    expect(frame[0]).toContain("backlog 2");
    expect(ids(frame.flatMap((l) => l.split("│").map((c) => c.trim())))).not.toContain("slice-001");

    const backlog = press(board, start, "b");
    const shown = renderFrame(board, WIDE, backlog);
    expect(titles(shown)).toEqual(["Backlog 2"]);
    expect(ids(column(shown, "Backlog"))).toEqual(["slice-001", "slice-007"]);

    expect(titles(renderFrame(board, WIDE, press(board, backlog, "b")))).toEqual(["Ready 2", "Building 1", "Testing 1", "Needs you 1", "Done 3"]);
  });

  it("shows the newest 10 done slices by their Validated date, and counts them all", async () => {
    for (let n = 20; n <= 33; n++) {
      const date = n <= 23 ? "2026-12-14" : `2026-12-${String(n - 23).padStart(2, "0")}`;
      await write(`slice-0${n}`, "done", `\nValidated: ${date} | Result: PASS | Score: ai/rubric/slice-0${n}-score.md\n`);
    }
    await write("slice-019", "done");
    const frame = await frameOf();
    expect(titles(frame)).toContain("Done 15");
    const newest = ["023", "022", "021", "020", "033", "032", "031", "030", "029", "028"].map((n) => `slice-${n}`);
    expect(ids(column(frame, "Done"))).toEqual(newest);
  });
});
