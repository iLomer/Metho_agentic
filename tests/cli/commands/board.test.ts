import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";
import { readBoard, runBoard } from "../../../src/cli/commands/board.js";
import type { Board } from "../../../src/cli/board/columns.js";
import { renderFrame } from "../../../src/cli/board/frame.js";
import { applyKey, initialSelection, readKeys, type Selection } from "../../../src/cli/board/keys.js";
import { openRequest, readDetail, renderDetail, type Detail, type OpenRequest } from "../../../src/cli/board/detail.js";
import { runLive, type LiveIo } from "../../../src/cli/board/live.js";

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

describe("board detail", () => {
  const RIGHT = "\u001b[C";
  const DOWN = "\u001b[B";
  const ESC = "\u001b";
  const SCORE = "Result: FAIL\n\n## Findings\nthe findings\n\n## Summary\nthe summary\n\n## Details\nthe details\n";

  async function seed(): Promise<void> {
    await mkdir(join(root, "ai/rubric"), { recursive: true });
    await mkdir(join(root, "ai/specs"), { recursive: true });
    await writeFile(join(root, "ai/specs/s.md"), "# Spec\n");
    await write("slice-005", "testing", "**Spec:** ai/specs/s.md\n");
    await writeFile(join(root, "ai/rubric/slice-005-gate-1.md"), "GATE: PASS\nCOMMIT: abc\n\ngate log\n");
    await writeFile(join(root, "ai/rubric/slice-005-score-1.md"), SCORE);
    await writeFile(join(root, "ai/rubric/slice-005-gate-2.md"), "GATE: FAIL\nCOMMIT: def\n");
    await writeFile(join(root, "ai/rubric/slice-005-score-2.md"), "Result: CONDITIONAL PASS\n");
  }

  async function detailOf(id: string): Promise<Detail> {
    const board = await readBoard(root);
    const found = [...board.slices.open, ...board.slices.done].find((s) => s.id === id);
    return readDetail(root, found!);
  }

  const bodyOf = (lines: string[]): string[] => lines.slice(lines.findIndex(isRule) + 1);
  const line = (lines: string[], text: string): string => lines.find((l) => l.includes(text)) ?? "";

  it("lists the files grouped as Slice and Round N, with a dot from each first line", async () => {
    await seed();
    const lines = renderDetail(await detailOf("slice-005"), WIDE, { color: true });
    const groups = ["Slice", "Round 1", "Round 2"].map((g) => lines.findIndex((l) => l.trim() === g));
    expect(groups.every((i) => i >= 0)).toBe(true);
    expect([...groups].sort((a, b) => a - b)).toEqual(groups);
    expect(lines[0]).toContain("slice-005");
    expect(lines[0]).toContain("testing");
    expect(lines[0]).toContain("round 1 of 3");
    expect(lines.join("\n")).toContain("Title of slice-005");
    expect(line(lines, "slice-005.md")).not.toMatch(/\u001b\[3[12]m●/);
    expect(line(lines, "s.md")).toContain("●");
    expect(line(lines, "slice-005-gate-1.md")).toContain("\u001b[32m●");
    expect(line(lines, "slice-005-score-1.md")).toContain("\u001b[31m●");
    expect(line(lines, "slice-005-gate-2.md")).toContain("\u001b[31m●");
    expect(line(lines, "slice-005-score-2.md")).not.toMatch(/\u001b\[3[12]m●/);
  });

  it("shows a gate or score file's verdict and Summary before the rest", async () => {
    await seed();
    const detail = await detailOf("slice-005");
    const chosen = detail.files.findIndex((f) => f.path.endsWith("slice-005-score-1.md"));
    const body = bodyOf(renderDetail({ ...detail, chosen }, WIDE)).join("\n");
    const at = (t: string): number => body.indexOf(t);
    expect(at("Result: FAIL")).toBeGreaterThanOrEqual(0);
    expect(at("Result: FAIL")).toBeLessThan(at("## Summary"));
    expect(at("## Summary")).toBeLessThan(at("the summary"));
    expect(at("the summary")).toBeLessThan(at("## Findings"));
    expect(at("the findings")).toBeLessThan(at("## Details"));
    expect(at("the details")).toBeGreaterThan(0);
  });

  it("opens a blocked slice on its slice file with the Blocker first", async () => {
    await write("slice-006", "blocked", "**Blocker:** which date format?\n");
    const detail = await detailOf("slice-006");
    expect(detail.files[detail.chosen].path).toBe("ai/slices/slice-006.md");
    expect(bodyOf(renderDetail(detail, WIDE))[0]).toBe("Blocker: which date format?");
  });

  /** A terminal that records what the board writes and lets a test press keys. */
  function fakeIo() {
    const input = Object.assign(new EventEmitter(), { setRawMode: () => input, setEncoding: () => input, resume: () => input, pause: () => input });
    const output = Object.assign(new EventEmitter(), { columns: 120, rows: 40, text: "", write: (s: string) => ((output.text += s), true) });
    return { input, output, io: { input, output } as unknown as LiveIo };
  }

  it("Esc returns to the board with the same card selected, and o launches the editor", async () => {
    await seed();
    await write("slice-002", "todo");
    const { input, output, io } = fakeIo();
    const launched: OpenRequest[] = [];
    vi.stubEnv("VISUAL", "myvi -w");
    const done = runLive(root, await readBoard(root), readBoard, io, { launch: async (r) => void launched.push(r) });
    input.emit("data", RIGHT + RIGHT);
    input.emit("data", "\r");
    await vi.waitFor(() => expect(output.text).toContain("round 1 of 3"));
    input.emit("data", DOWN + DOWN + "o");
    expect(launched).toEqual([{ command: "myvi", args: ["-w", join(root, "ai/rubric/slice-005-gate-1.md")] }]);
    await new Promise((r) => setTimeout(r, 10));
    input.emit("data", ESC);
    input.emit("data", "q");
    expect(await done).toBe(0);
    const frames = output.text.split("\u001b[H");
    const last = frames[frames.length - 1].replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
    expect(last).toContain(">slice-005");
    expect(last).not.toContain("round 1 of 3");
    vi.unstubAllEnvs();
  });

  it("opens with VISUAL, then EDITOR, then the system's opener", () => {
    expect(openRequest({ VISUAL: "a", EDITOR: "b" }, "linux", "/p/f.md")).toEqual({ command: "a", args: ["/p/f.md"] });
    expect(openRequest({ VISUAL: " ", EDITOR: "b" }, "linux", "/p/f.md")).toEqual({ command: "b", args: ["/p/f.md"] });
    expect(openRequest({}, "linux", "/p/f.md")).toEqual({ command: "xdg-open", args: ["/p/f.md"] });
    expect(openRequest({}, "darwin", "/p/f.md")).toEqual({ command: "open", args: ["/p/f.md"] });
    expect(openRequest({}, "win32", "C:\\p\\f.md")).toEqual({ command: "cmd", args: ["/c", "start", "", "C:\\p\\f.md"] });
  });
});

describe("board in Herdr", () => {
  let bin: string;

  /** A fake `herdr` first on PATH: records each call as a JSON line, lists the panes it split, prints a new pane id on split. */
  async function fakeHerdr(): Promise<void> {
    bin = join(root, "bin");
    await mkdir(bin);
    const js = [
      'const fs = require("fs"), path = require("path");',
      "const args = process.argv.slice(2);",
      'fs.appendFileSync(path.join(__dirname, "calls.log"), JSON.stringify(args) + "\\n");',
      'const panes = path.join(__dirname, "panes.txt");',
      'if (args[1] === "split") { fs.appendFileSync(panes, "pane-2\\n"); console.log("pane-2"); }',
      'if (args[1] === "list") console.log("pane-1\\n" + (fs.existsSync(panes) ? fs.readFileSync(panes, "utf8") : ""));',
    ].join("\n");
    await writeFile(join(bin, "herdr.js"), js);
    await writeFile(join(bin, "herdr.cmd"), '@node "%~dp0herdr.js" %*\r\n');
    await writeFile(join(bin, "herdr"), '#!/bin/sh\nexec node "$(dirname "$0")/herdr.js" "$@"\n', { mode: 0o755 });
    vi.stubEnv("PATH", bin + delimiter + (process.env.PATH ?? ""));
  }

  const calls = async (): Promise<string[][]> => {
    const text = await readFile(join(bin, "calls.log"), "utf8").catch(() => "");
    return text.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l) as string[]);
  };

  /** Runs `meto board --open` and returns what it printed. */
  async function open(): Promise<string> {
    const spy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      expect(await runBoard(["--open"], root)).toBe(0);
      return spy.mock.calls.map((c) => String(c[0])).join("");
    } finally {
      spy.mockRestore();
    }
  }

  beforeEach(async () => {
    await fakeHerdr();
    vi.stubEnv("HERDR_PANE_ID", "pane-1");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("prints the command outside Herdr and calls no herdr command", async () => {
    vi.stubEnv("HERDR_ENV", "");
    expect(await open()).toContain("meto board");
    expect(await calls()).toEqual([]);
  });

  it("splits right without focus and runs the board in the new pane", async () => {
    vi.stubEnv("HERDR_ENV", "1");
    await open();
    expect(await calls()).toEqual([
      ["pane", "split", "pane-1", "--direction", "right", "--no-focus"],
      ["pane", "run", "pane-2", "meto board"],
    ]);
  });

  it("a second --open while the board pane exists opens nothing new", async () => {
    vi.stubEnv("HERDR_ENV", "1");
    await open();
    await open();
    expect((await calls()).filter((c) => c[1] === "split")).toHaveLength(1);
  });

  it("labels the session's pane with the counts, once per change", async () => {
    vi.stubEnv("HERDR_ENV", "1");
    await write("slice-004", "in-progress");
    await write("slice-005", "in-progress");
    await write("slice-006", "blocked", "**Blocker:** q\n");
    const input = Object.assign(new EventEmitter(), { setRawMode: () => input, setEncoding: () => input, resume: () => input, pause: () => input });
    const output = Object.assign(new EventEmitter(), { columns: 120, rows: 40, write: () => true });
    const done = runLive(root, await readBoard(root), readBoard, { input, output } as unknown as LiveIo);
    await vi.waitFor(async () => expect(await calls()).toContainEqual(["pane", "label", "pane-1", "2 building · 1 needs you"]));
    input.emit("data", "q");
    expect(await done).toBe(0);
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
