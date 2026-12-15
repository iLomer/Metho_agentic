import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readBoard } from "../../../src/cli/commands/board.js";
import type { Board } from "../../../src/cli/board/columns.js";
import { renderFrame } from "../../../src/cli/board/frame.js";
import { initialSelection, selectedSlice, type Selection } from "../../../src/cli/board/keys.js";
import { BASIC, DOWN, LEFT, NOW, RIGHT, UP, WIDE, columnCells, everyStatus, headings, press, writeSlice } from "../../helpers/board-frame.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "meto-board-"));
  await mkdir(join(root, "ai/slices/done"), { recursive: true });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("board keys", () => {
  const selected = (board: Board, selection: Selection): string | undefined => selectedSlice(board, selection)?.id;

  /** The number on the card drawn with a violet border (basic colours), or undefined when none is. */
  function violet(board: Board, selection: Selection): string | undefined {
    const frame = renderFrame(board, WIDE, selection, { now: NOW, ...BASIC });
    for (const name of headings(frame).map((h) => h.split(" ")[0])) {
      const rows = columnCells(frame, name);
      const top = rows.findIndex((r) => r.text.includes("╭") && r.styles[r.text.indexOf("╭")] === "0;95");
      if (top >= 0) return /● (\d+)/.exec(rows[top + 2].text)?.[1];
    }
    return undefined;
  }

  it("arrows move the selection across cards and columns and stay in bounds", async () => {
    await everyStatus(root);
    const board = await readBoard(root);
    let sel = initialSelection(board);
    expect(selected(board, sel)).toBe("slice-002");
    expect(violet(board, sel)).toBe("002");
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
    expect(violet(board, sel)).toBe("010");
    sel = press(board, sel, UP.repeat(9));
    expect(selected(board, sel)).toBe("slice-012");
    sel = press(board, sel, LEFT.repeat(9) + UP);
    expect(selected(board, sel)).toBe("slice-002");
    expect(press(board, sel, "\u001bOC")).toEqual(press(board, sel, RIGHT));
    expect(press(board, sel, "xz?")).toEqual(sel);
  });

  it("left and right move only between columns that hold cards, and an empty board has nothing selected", async () => {
    await writeSlice(root, "slice-004", "in-progress");
    await writeSlice(root, "slice-006", "blocked", "**Blocker:** a question\n");
    const board = await readBoard(root);
    let sel = initialSelection(board);
    expect(selected(board, sel)).toBe("slice-004");
    sel = press(board, sel, RIGHT);
    expect(selected(board, sel)).toBe("slice-006");
    expect(violet(board, sel)).toBe("006");
    expect(selected(board, press(board, sel, LEFT))).toBe("slice-004");

    await rm(join(root, "ai/slices"), { recursive: true });
    const empty = await readBoard(root);
    const none = press(empty, initialSelection(empty), UP + RIGHT + DOWN + LEFT + "b" + DOWN);
    expect(selected(empty, none)).toBeUndefined();
    expect(violet(empty, none)).toBeUndefined();
  });

  it("b shows the backlog's cards and goes back to the board", async () => {
    await everyStatus(root);
    await writeSlice(root, "slice-007", "backlog");
    const board = await readBoard(root);
    const backlog = press(board, initialSelection(board), "b");
    expect(headings(renderFrame(board, WIDE, backlog, { now: NOW }))).toEqual(["Backlog 2"]);
    expect(selected(board, press(board, backlog, DOWN))).toBe("slice-007");
    expect(headings(renderFrame(board, WIDE, press(board, backlog, "b"), { now: NOW }))[0]).toBe("Ready todo 2");
  });
});
