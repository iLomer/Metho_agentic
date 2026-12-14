import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readBoard } from "../../../src/cli/commands/board.js";
import type { Board } from "../../../src/cli/board/columns.js";
import { renderFrame } from "../../../src/cli/board/frame.js";
import { applyKey, initialSelection, readKeys, type Selection } from "../../../src/cli/board/keys.js";
import { applyDetailKey, openRequest, readDetail, renderDetail, type Detail, type OpenRequest } from "../../../src/cli/board/detail.js";
import { runLive, type LiveIo } from "../../../src/cli/board/live.js";
import { decode } from "../../helpers/board-frame.js";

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

  /** The row of the rule under the card's header. */
  const ruleRow = (lines: string[]): number => lines.findIndex((l) => /^ ─+$/.test(l));
  /** The sidebar as read, top to bottom: group headings and "● label verdict" rows. */
  const sidebar = (lines: string[]): string[] =>
    lines
      .slice(ruleRow(lines) + 1, -1)
      .flatMap((l) => /^ [▌ ] (SLICE|ROUND \d+|● \w+(?: +(?:pass|fail|notes)(?= |$))?)/.exec(l)?.[1].replace(/ +/g, " ") ?? []);

  it("the sidebar groups the files under SLICE and ROUND n, each with its verdict and a dot in its colour", async () => {
    await seed();
    const detail = await detailOf("slice-005");
    expect(sidebar(renderDetail(detail, WIDE))).toEqual(["SLICE", "● slice", "● spec", "ROUND 1", "● gate pass", "● review fail", "ROUND 2", "● gate fail", "● review notes"]);
    const coloured = renderDetail(detail, WIDE, { color: true, env: {} });
    const dots = coloured.map(decode).filter((r) => /^ [▌ ] ● (gate|review)/.test(r.text)).map((r) => r.styles[r.text.indexOf("●")].split(";"));
    expect(dots.map((d) => ["32", "31", "33"].find((c) => d.includes(c)))).toEqual(["32", "31", "31", "33"]);
  });

  it("lists 2.0 score files under their rounds, with the verdict from their Outcome", async () => {
    await write("slice-009", "done");
    await mkdir(join(root, "ai/rubric"), { recursive: true });
    await writeFile(join(root, "ai/rubric/slice-009-score.md"), "# Tester Rubric — Slice slice-009\n\n## Outcome\n\nCONDITIONAL PASS\n");
    await writeFile(join(root, "ai/rubric/slice-009-retest-score.md"), "# Tester Rubric\n\n## Outcome\n\n**PASS**\n");
    const detail = await detailOf("slice-009");
    expect(sidebar(renderDetail(detail, WIDE))).toEqual(["SLICE", "● slice", "ROUND 1", "● review notes", "ROUND 2", "● review pass"]);
    const review = renderDetail({ ...detail, chosen: 1 }, WIDE);
    expect(review.join("\n")).toMatch(/~ CONDITIONAL PASS\s+review · round 1/);
  });

  it("after a new budget shows every round's files and round 1 of 3 for round 4", async () => {
    await seed();
    await write(
      "slice-006",
      "testing",
      "\n## History\n- Round 1: gate FAIL (ai/rubric/slice-006-gate-1.md)\n- Round 2: gate FAIL (ai/rubric/slice-006-gate-2.md)\n- Round 3: gate FAIL (ai/rubric/slice-006-gate-3.md)\n- New budget\n",
    );
    for (const n of [1, 2, 3, 4]) await writeFile(join(root, `ai/rubric/slice-006-gate-${n}.md`), `GATE: FAIL\nCOMMIT: c${n}\n`);
    const lines = renderDetail(await detailOf("slice-006"), WIDE);
    expect(lines.find((l) => l.includes("slice-006 · testing"))).toContain("round 1 of 3");
    expect(sidebar(lines).filter((r) => r.startsWith("ROUND") || r.startsWith("● gate"))).toEqual(["ROUND 1", "● gate fail", "ROUND 2", "● gate fail", "ROUND 3", "● gate fail", "ROUND 4", "● gate fail"]);
  });

  it("opens a blocked slice on its slice file with the NEEDS YOU box first", async () => {
    await write("slice-006", "blocked", "**Blocker:** which date format?\n");
    const detail = await detailOf("slice-006");
    expect(detail.files[detail.chosen].path).toBe("ai/slices/slice-006.md");
    const lines = renderDetail(detail, WIDE);
    expect(lines.findIndex((l) => l.includes("╭─ NEEDS YOU"))).toBe(ruleRow(lines) + 2);
  });

  describe("long files", () => {
    const SMALL = { columns: 80, rows: 20 };
    const numbered = (n: number): string => Array.from({ length: n }, (_, i) => `row ${i + 1}`).join("\n") + "\n";
    const PGDN = "\u001b[6~";
    const PGUP = "\u001b[5~";
    const HOME = "\u001b[H";
    const END = "\u001b[F";

    async function longDetail(): Promise<Detail> {
      await write("slice-007", "todo", `\n${numbered(100)}`);
      return detailOf("slice-007");
    }
    const keysOn = (d: Detail, input: string): Detail =>
      readKeys(input).reduce((cur, key) => applyDetailKey(cur, key, SMALL) ?? cur, d);
    /** The numbered rows the pane shows, top to bottom. */
    const shown = (d: Detail): number[] => renderDetail(d, SMALL).flatMap((l) => /\brow (\d+)\b/.exec(l)?.[1] ?? []).map(Number);
    /** The column the scrollbar takes, from the row under the header's rule to the row above the hint. */
    const scrollbar = (d: Detail): string => {
      const lines = renderDetail(d, SMALL);
      return lines.slice(ruleRow(lines) + 1, -1).map((l) => l[SMALL.columns - 2] ?? " ").join("");
    };

    it("shows the first screen and a scrollbar when the file does not fit", async () => {
      const d = await longDetail();
      const lines = renderDetail(d, SMALL);
      expect(lines.length).toBe(SMALL.rows);
      expect(shown(d)[0]).toBe(1);
      expect(shown(d)).not.toContain(100);
      expect(scrollbar(d)).toMatch(/^ *┃+│+ *$/);
    });

    it("shows no scrollbar when the file fits", async () => {
      await write("slice-008", "todo");
      expect(scrollbar(await detailOf("slice-008")).trim()).toBe("");
    });

    it("moves by page and by line, to the ends, and stays in bounds", async () => {
      const d = await longDetail();
      const view = shown(d).length;
      const lineDown = keysOn(d, "j");
      expect(lineDown.scroll).toBe(1);
      expect(keysOn(lineDown, "k").scroll).toBe(0);
      expect(keysOn(d, "k").scroll).toBe(0);
      expect(keysOn(d, PGUP).scroll).toBe(0);
      const page = keysOn(d, PGDN);
      expect(shown(page)[0]).toBe(shown(d)[view - 1] + 1);
      expect(keysOn(page, PGUP).scroll).toBe(0);
      const end = keysOn(d, END);
      expect(shown(end).at(-1)).toBe(100);
      expect(scrollbar(end)).toMatch(/^ *│+┃+ *$/);
      expect(keysOn(end, "j").scroll).toBe(end.scroll);
      expect(keysOn(end, PGDN).scroll).toBe(end.scroll);
      expect(shown(keysOn(end, HOME))[0]).toBe(1);
    });

    it("choosing another file starts it at its top", async () => {
      const d = await longDetail();
      const down = keysOn(d, END);
      const other = { ...down, files: [...down.files, { ...down.files[0], path: "x.md" }] };
      const next = applyDetailKey(other, "down", SMALL)!;
      expect(next.scroll).toBe(0);
      expect(next.chosen).toBe(1);
    });

    it("the card view's key hint names the scroll keys, q and Esc, and fits 60 columns", async () => {
      const d = await longDetail();
      for (const columns of [60, 80, 120]) {
        const last = renderDetail(d, { columns, rows: 40 }).at(-1) ?? "";
        expect(last.length).toBeLessThanOrEqual(columns);
        for (const t of ["pgup/pgdn", "j/k", "home/end", "esc back", "q quit"]) expect(last).toContain(t);
      }
    });

    it("help and the key hint name Enter, not clicks", async () => {
      const board = await readBoard(root);
      const frame = renderFrame(board, WIDE, initialSelection(board)).join("\n");
      expect(frame).toContain("enter open");
      expect(frame).not.toMatch(/click/i);
      const help = await readFile(join(process.cwd(), "src/cli/index.ts"), "utf8");
      expect(help).toContain("enter opens a card");
      expect(help).not.toMatch(/click/i);
    });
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
    const frames = output.text.split("\u001b[H");
    expect(frames[frames.length - 1].replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "")).not.toContain("round 1 of 3");
    // Back on the board the same card is selected: o opens its slice file.
    input.emit("data", "o");
    await new Promise((r) => setTimeout(r, 10));
    input.emit("data", "q");
    expect(await done).toBe(0);
    expect(launched[1]).toEqual({ command: "myvi", args: ["-w", join(root, "ai/slices/slice-005.md")] });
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
