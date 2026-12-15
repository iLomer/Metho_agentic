import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { readBoard } from "../../../src/cli/commands/board.js";
import { renderFrame } from "../../../src/cli/board/frame.js";
import { initialSelection } from "../../../src/cli/board/keys.js";
import {
  BASIC,
  DOWN,
  NOW,
  RIGHT,
  TRUECOLOR,
  cards,
  column,
  columnCells,
  decode,
  everyStatus,
  frameOf,
  headings,
  numbers,
  press,
  screenWidth,
  spans,
  stripAnsi,
  styleOf,
  underlineRow,
  writeSlice,
} from "../../helpers/board-frame.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "meto-board-"));
  await mkdir(join(root, "ai/slices/done"), { recursive: true });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

/** The escape parameters of a card's top-left corner, found by the number on its first line. */
function cornerStyle(frame: string[], name: string, number: string): string[] {
  const rows = columnCells(frame, name);
  const head = rows.findIndex((r) => r.text.includes(`● ${number}`));
  expect(head).toBeGreaterThan(1);
  const top = rows[head - 2];
  expect(top.text.trim().startsWith("╭")).toBe(true);
  return top.styles[top.text.indexOf("╭")].split(";");
}

describe("board layout", () => {
  it("shrinks empty columns to their heading and count, and the others share the rest, at most 40 each", async () => {
    await writeSlice(root, "slice-002", "todo");
    await writeSlice(root, "slice-010", "done");
    const wide = await frameOf(root, { columns: 200, rows: 40 });
    expect(headings(wide)).toEqual(["Ready todo 1", "Building 0", "Testing 0", "Needs you 0", "Done passed 1"]);
    expect(spans(wide).map(([a, b]) => b - a)).toEqual([40, 11, 10, 12, 40]);

    const narrow = await frameOf(root, { columns: 80, rows: 40 });
    expect(spans(narrow).map(([a, b]) => b - a)).toEqual([18, 11, 10, 12, 18]);

    await everyStatus(root);
    const full = await frameOf(root, { columns: 120, rows: 40 });
    expect(spans(full).map(([a, b]) => b - a)).toEqual([22, 22, 22, 22, 22]);
  });

  it("shows the meto pill, project, branch and counts on top, and the keys and the time at the foot", async () => {
    await everyStatus(root);
    await writeSlice(root, "slice-007", "backlog");
    await writeFile(join(root, "gitconfig"), "");
    vi.stubEnv("GIT_CONFIG_GLOBAL", join(root, "gitconfig"));
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["symbolic-ref", "HEAD", "refs/heads/feature-x"], { cwd: root });
    const frame = await frameOf(root, { columns: 160, rows: 40 }, { now: new Date(2026, 11, 14, 9, 5), live: true });
    expect(frame[0]).toMatch(new RegExp(`^  meto  ${basename(root)} · feature-x +2 ready  1 building  1 testing  1 need you  3 done  2 backlog$`));
    expect(frame.at(-1)).toMatch(/^ ←→ column {2}↑↓ card {2}enter open {2}b backlog {2}o edit {2}q quit +live · 09:05$/);

    const colours = await frameOf(root, { columns: 160, rows: 40 }, BASIC);
    expect(styleOf(colours, "1 need you")).toEqual(["0", "1", "31"]);
    expect(styleOf(colours, "1 testing")).toEqual(["0", "1", "33"]);
  });

  it("underlines the selected column in violet and a Needs you column holding a card in red", async () => {
    await everyStatus(root);
    const frame = await frameOf(root, undefined, BASIC, RIGHT);
    const { styles } = decode(frame[underlineRow(frame)]);
    const under = (name: string): string[] => styles[spans(frame)[headings(frame).findIndex((h) => h.startsWith(name))][0]].split(";");
    expect(under("Building")).toEqual(["0", "95"]);
    expect(under("Needs you")).toEqual(["0", "31"]);
    expect(under("Ready")).toEqual(["0", "90"]);
  });

  it("draws done cards faded, newest first; the selected card has a violet border and is never faded", async () => {
    await everyStatus(root);
    const frame = await frameOf(root, undefined, BASIC, RIGHT.repeat(4) + DOWN);
    expect(numbers(frame, "Done")).toEqual(["012", "011", "010"]);
    const done = columnCells(frame, "Done");
    const title = (n: string): string[] => {
      const row = done.find((r) => r.text.includes(`Title of slice-${n}`))!;
      return row.styles[row.text.indexOf("Title")].split(";");
    };
    expect(title("012")).toContain("2");
    expect(title("010")).toContain("2");
    expect(title("011")).not.toContain("2");
    expect(cornerStyle(frame, "Done", "011")).toEqual(["0", "95"]);
    expect(cornerStyle(frame, "Done", "012")).toEqual(["0", "2", "90"]);
    expect(cornerStyle(frame, "Ready", "002")).toEqual(["0", "90"]);

    const truecolor = await frameOf(root, undefined, TRUECOLOR, RIGHT.repeat(4) + DOWN);
    expect(cornerStyle(truecolor, "Done", "011").join(";")).toBe("0;38;2;139;124;246");
  });

  it("scrolls a column taller than the screen to keep the selection in view, with ↑ n more and ↓ n more", async () => {
    for (let n = 40; n < 52; n++) await writeSlice(root, `slice-0${n}`, "todo");
    const board = await readBoard(root);
    const size = { columns: 60, rows: 16 };
    const first = renderFrame(board, size, initialSelection(board), { now: NOW });
    expect(first).toHaveLength(16);
    expect(numbers(first, "Ready")[0]).toBe("040");
    expect(column(first, "Ready").at(-1)).toMatch(/^↓ \d+ more$/);

    const last = renderFrame(board, size, press(board, initialSelection(board), DOWN.repeat(11)), { now: NOW, ...BASIC });
    expect(last).toHaveLength(16);
    expect(column(last, "Ready")[0]).toMatch(/^↑ \d+ more$/);
    expect(numbers(last, "Ready")).toContain("051");
    expect(numbers(last, "Ready")).not.toContain("040");
    expect(column(last, "Ready").some((l) => l.startsWith("↓"))).toBe(false);
    expect(cornerStyle(last, "Ready", "051")).toContain("95");
  });

  it("draws the backlog's cards the same way", async () => {
    await everyStatus(root);
    await writeSlice(root, "slice-007", "backlog", "**Size:** S | **Model:** haiku\n");
    const frame = await frameOf(root, undefined, {}, "b");
    expect(headings(frame)).toEqual(["Backlog 2"]);
    expect(cards(frame, "Backlog")).toEqual([["● 001", "Title of slice-001"], ["● 007 · S · haiku", "Title of slice-007"]]);
    expect(frame.at(-1)).toMatch(/b board/);
  });
});

describe("board colour and width", () => {
  const CJK = "日本語のタイトルはとても長いです";

  async function crowded(): Promise<void> {
    await everyStatus(root);
    const long = "A very long slice title that cannot possibly fit in a narrow column at all, not even close";
    await writeFile(
      join(root, "ai/slices/Lom_Slice-0593.md"),
      `# Lom_Slice-0593 — ${long}\n**Status:** testing\n**Epic:** E12-search-and-filters\n**Size:** XL | **Model:** opus\n\n## History\n- Round 12: gate PASS (g.md); score CONDITIONAL PASS (s.md)\n`,
    );
    await writeFile(join(root, "ai/slices/Lom_Slice-0594.md"), `# Lom_Slice-0594 — ${CJK}${CJK}\n**Status:** todo\n**Blocked by:** Lom_Slice-0593, slice-004, slice-005\n`);
    await writeSlice(root, "slice-006", "blocked", "**Blocker:** a-single-word-blocker-that-is-much-longer-than-any-column-could-ever-be and more\n");
  }

  it("uses 24-bit colour with COLORTERM truecolor or 24bit, only the basic 16 colours without it, and no escape codes with colour off", async () => {
    await crowded();
    const params = (frame: string[]): string[] => [...frame.join("\n").matchAll(/\u001b\[([0-9;]*)m/g)].flatMap((m) => m[1].split(";"));
    for (const value of ["truecolor", "24bit"]) {
      const frame = await frameOf(root, undefined, { color: true, env: { COLORTERM: value } });
      expect(frame.join("\n")).toMatch(/\u001b\[[0-9;]*38;2;\d+;\d+;\d+/);
    }
    const basic = await frameOf(root, undefined, { color: true, env: { COLORTERM: "" } });
    const allowed = new Set(["0", "1", "2", "22", "39", "49", ...Array.from({ length: 8 }, (_, i) => [30 + i, 40 + i, 90 + i, 100 + i].map(String)).flat()]);
    expect(params(basic).length).toBeGreaterThan(0);
    expect(params(basic).filter((p) => !allowed.has(p))).toEqual([]);
    expect((await frameOf(root, undefined, { color: false, env: { COLORTERM: "truecolor" } })).join("\n")).not.toContain("\u001b");

    vi.stubEnv("COLORTERM", "truecolor");
    const fromEnv = renderFrame(await readBoard(root), { columns: 120, rows: 40 }, initialSelection(await readBoard(root)), { color: true });
    expect(fromEnv.join("\n")).toContain("38;2;");
  });

  it("at 60 and at 200 columns every line fits the width, in every view, plain and in colour", async () => {
    await crowded();
    const board = await readBoard(root);
    for (const columns of [60, 200]) {
      for (const rows of [16, 40, Infinity]) {
        let sel = initialSelection(board);
        for (const keys of ["", RIGHT, RIGHT, RIGHT + DOWN, RIGHT, "b", DOWN]) {
          sel = press(board, sel, keys);
          for (const options of [{}, BASIC, TRUECOLOR]) {
            const frame = renderFrame(board, { columns, rows }, sel, { now: NOW, ...options });
            if (Number.isFinite(rows)) expect(frame).toHaveLength(rows);
            for (const line of frame) expect(screenWidth(line), stripAnsi(line)).toBeLessThanOrEqual(columns);
          }
        }
      }
    }
  });

  it("at 60 columns drops the subtitles, shortens a heading that does not fit, and keeps every card boxed", async () => {
    await everyStatus(root);
    const frame = await frameOf(root, { columns: 60, rows: 40 });
    expect(headings(frame)).toEqual(["Ready 2", "Building 1", "Testing 1", "You 1", "Done 3"]);
    expect(numbers(frame, "Ready")).toEqual(["002", "003"]);
    expect(cards(frame, "Done")).toHaveLength(3);
  });

  it("says so instead of drawing columns too narrow or too short for a card", async () => {
    await everyStatus(root);
    const narrow = await frameOf(root, { columns: 20, rows: 10 });
    expect(narrow).toHaveLength(1);
    expect(narrow[0].length).toBeLessThanOrEqual(20);
    expect(narrow[0]).toMatch(/^meto board: widen/);
    const short = await frameOf(root, { columns: 120, rows: 8 });
    expect(short).toEqual(["meto board: make the terminal taller to see the board"]);
  });
});
