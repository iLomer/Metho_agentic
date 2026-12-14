import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

/** The selection after the terminal sends `input` (raw bytes, as a keypress arrives). */
const press = (board: Board, selection: Selection, input: string): Selection =>
  readKeys(input).reduce((sel, key) => applyKey(board, sel, key), selection);

async function frameOf(size = WIDE): Promise<string[]> {
  const board = await readBoard(root);
  return renderFrame(board, size, initialSelection(board));
}

describe("board in a narrow terminal", () => {
  const stripAnsi = (s: string): string => s.replace(/\u001b\[[0-9;]*m/g, "");
  /** Columns on screen: the CJK characters used below take two, everything else one. */
  const screenWidth = (s: string): number => [...stripAnsi(s)].reduce((w, ch) => w + (/[　-鿿]/.test(ch) ? 2 : 1), 0);
  /** Screen columns where each separator sits. */
  const separators = (line: string): number[] => {
    const at: number[] = [];
    let w = 0;
    for (const ch of stripAnsi(line)) {
      if (ch === "│" || ch === "┼") at.push(w);
      w += screenWidth(ch);
    }
    return at;
  };

  async function crowded(): Promise<void> {
    await everyStatus();
    const long = "A very long slice title that cannot possibly fit in a narrow column";
    await writeFile(
      join(root, "ai/slices/Lom_Slice-0593.md"),
      `# Lom_Slice-0593 — ${long}\n**Status:** testing\n**Epic:** E12-search-and-filters\n\n## History\n- Round 12: gate PASS (g.md); score CONDITIONAL PASS (s.md)\n`,
    );
    await writeFile(join(root, "ai/slices/Lom_Slice-0594.md"), "# Lom_Slice-0594 — 日本語のタイトルはとても長いです\n**Status:** todo\n");
    await write("slice-006", "blocked", "**Blocker:** a-single-word-blocker-that-is-much-longer-than-any-column-could-ever-be and more\n");
  }

  it("at 60 columns every line of the frame fits the width, in colour too", async () => {
    await crowded();
    const board = await readBoard(root);
    const size = { columns: 60, rows: 40 };
    let sel = initialSelection(board);
    for (const keys of ["", "\u001b[C", "\u001b[C\u001b[C", "\u001b[C", "b"]) {
      sel = press(board, sel, keys);
      for (const color of [false, true]) {
        const frame = renderFrame(board, size, sel, { color });
        expect(frame.length).toBeGreaterThan(3);
        for (const line of frame) expect(screenWidth(line), line).toBeLessThanOrEqual(60);
      }
    }
  });

  it("keeps the columns aligned on every line", async () => {
    await crowded();
    const board = await readBoard(root);
    const frame = renderFrame(board, { columns: 60, rows: 40 }, initialSelection(board), { color: true });
    const rule = frame.findIndex((l) => /^[─┼]+$/.test(l));
    const expected = separators(frame[rule]);
    expect(expected).toHaveLength(4);
    for (const line of frame.slice(rule - 1)) expect(separators(line), line).toEqual(expected);
  });

  it("never draws more lines than the terminal has rows, and keeps the selected card in view", async () => {
    for (let n = 40; n < 52; n++) await write(`slice-0${n}`, "todo");
    const board = await readBoard(root);
    const size = { columns: 60, rows: 16 };
    let sel = initialSelection(board);
    expect(renderFrame(board, size, sel).length).toBeLessThanOrEqual(16);
    sel = press(board, sel, "\u001b[B".repeat(11));
    const frame = renderFrame(board, size, sel);
    expect(frame.length).toBeLessThanOrEqual(16);
    const cells = frame.map((l) => l.split("│")[0].trim());
    expect(cells).toContain(">slice-051");
    expect(cells.some((c) => /^↑ \d+ more$/.test(c))).toBe(true);
    expect(cells).not.toContain("slice-040");
  });

  it("says so instead of drawing columns too narrow for a card", async () => {
    await everyStatus();
    const board = await readBoard(root);
    const frame = renderFrame(board, { columns: 20, rows: 10 }, initialSelection(board));
    expect(frame).toHaveLength(1);
    expect(frame[0].length).toBeLessThanOrEqual(20);
    expect(frame[0]).toMatch(/^meto board: widen/);
  });
});

describe("board keys", () => {
  const UP = "\u001b[A";
  const DOWN = "\u001b[B";
  const RIGHT = "\u001b[C";
  const LEFT = "\u001b[D";

  /** The ID the frame marks as selected. */
  function selected(board: Board, selection: Selection): string | undefined {
    const cells = renderFrame(board, WIDE, selection).flatMap((l) => l.split("│").map((c) => c.trim()));
    const marked = cells.filter((c) => c.startsWith(">"));
    expect(marked.length).toBeLessThanOrEqual(1);
    return marked[0]?.slice(1);
  }

  it("arrows move the selection across cards and columns and stay in bounds", async () => {
    await everyStatus();
    const board = await readBoard(root);
    let sel = initialSelection(board);
    expect(selected(board, sel)).toBe("slice-002");
    sel = press(board, sel, DOWN);
    expect(selected(board, sel)).toBe("slice-003");
    sel = press(board, sel, DOWN + DOWN);
    expect(selected(board, sel)).toBe("slice-003");
    sel = press(board, sel, RIGHT);
    expect(selected(board, sel)).toBe("slice-004");
    sel = press(board, sel, RIGHT + RIGHT);
    expect(selected(board, sel)).toBe("slice-006");
    sel = press(board, sel, RIGHT.repeat(5) + DOWN.repeat(5));
    expect(selected(board, sel)).toBe("slice-010");
    sel = press(board, sel, UP.repeat(9));
    expect(selected(board, sel)).toBe("slice-012");
    sel = press(board, sel, LEFT.repeat(9) + UP);
    expect(selected(board, sel)).toBe("slice-002");
    expect(press(board, sel, "\u001bOC")).toEqual(press(board, sel, RIGHT));
    expect(press(board, sel, "xz?")).toEqual(sel);
  });

  it("arrows skip empty columns, and an empty board has nothing selected", async () => {
    await write("slice-004", "in-progress");
    await write("slice-006", "blocked", "**Blocker:** a question\n");
    const board = await readBoard(root);
    let sel = initialSelection(board);
    expect(selected(board, sel)).toBe("slice-004");
    sel = press(board, sel, RIGHT);
    expect(selected(board, sel)).toBe("slice-006");
    expect(selected(board, press(board, sel, LEFT))).toBe("slice-004");

    await rm(join(root, "ai/slices"), { recursive: true });
    const empty = await readBoard(root);
    const none = press(empty, initialSelection(empty), UP + RIGHT + DOWN + LEFT + "b" + DOWN);
    expect(selected(empty, none)).toBeUndefined();
  });
});


describe("board uses its width", () => {
  const long40 = "Make the export keep the old column order";
  const cells = (frame: string[]): string[] => frame.flatMap((l) => l.split("│").map((c) => c.trim()));

  it("shows a 40-character title whole at 140 columns with two empty columns", async () => {
    const title = long40.slice(0, 40).trim();
    await writeFile(join(root, "ai/slices/slice-001.md"), `# slice-001 — ${title}\n**Status:** todo\n`);
    await write("slice-002", "in-progress");
    await write("slice-003", "testing");
    const frame = await frameOf({ columns: 140, rows: 40 });
    expect(title.length).toBeGreaterThanOrEqual(38);
    expect(cells(frame)).toContain(title);
  });

  it("wraps a title too long for one line onto a second line, and cuts only after that", async () => {
    const title = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon";
    await writeFile(join(root, "ai/slices/slice-001.md"), `# slice-001 — ${title}\n**Status:** todo\n`);
    await write("slice-004", "blocked");
    const frame = await frameOf({ columns: 100, rows: 40 });
    const ready = column(frame, "Ready").map((c) => c.replace(/^>/, ""));
    expect(ready[0]).toBe("slice-001");
    expect(ready[1]).toMatch(/^alpha beta/);
    expect(ready[1]).not.toMatch(/…$/);
    expect(ready[2]).toMatch(/…$/);
    expect(ready).toHaveLength(3);
    const short = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi";
    await writeFile(join(root, "ai/slices/slice-001.md"), `# slice-001 — ${short}\n**Status:** todo\n`);
    const second = column(await frameOf({ columns: 100, rows: 40 }), "Ready").map((c) => c.replace(/^>/, ""));
    expect(second.join(" ")).toContain(short);
  });

  it("makes an empty column no wider than its heading and count", async () => {
    await write("slice-002", "todo");
    const frame = await frameOf({ columns: 140, rows: 40 });
    const row = frame[titleRow(frame)].split("│");
    expect(row[1]).toBe(" Building 0 ");
    expect(row[2]).toBe(" Testing 0 ");
    expect(row[3]).toBe(" Needs you 0 ");
    expect(row[4]).toBe(" Done 0 ");
  });

  it("at 60 columns shows every heading in full with short names and fits the width", async () => {
    await everyStatus();
    const frame = await frameOf({ columns: 60, rows: 40 });
    expect(titles(frame)).toEqual(["Ready 2", "Build 1", "Test 1", "You 1", "Done 3"]);
    for (const line of frame) expect(line.length).toBeLessThanOrEqual(60);
  });
});
