import { spawn } from "node:child_process";
import { watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import type { Board } from "./columns.js";
import { applyDetailKey, openRequest, readDetail, renderDetail, type Detail, type OpenRequest } from "./detail.js";
import { renderFrame } from "./frame.js";
import { leaveHerdr, paneLabel, reportLabel } from "./herdr.js";
import { applyKey, initialSelection, normalize, readKeys, selectedSlice, type Key, type Selection } from "./keys.js";

/** The terminal the board draws on and reads keys from. */
export interface LiveIo {
  input: NodeJS.ReadStream;
  output: NodeJS.WriteStream;
}

/** Starts the program that opens a file; resolves when it ends. */
export type Launch = (request: OpenRequest) => Promise<void>;

export interface LiveOptions {
  launch?: Launch;
}

/** The default launch: a terminal editor needs the terminal, so the board hands it over until the editor ends. */
const spawnLaunch: Launch = (request) =>
  new Promise((resolve) => {
    const child = spawn(request.command, request.args, { stdio: "inherit" });
    child.on("error", () => resolve());
    child.on("close", () => resolve());
  });

/** Alternate screen and hidden cursor, and back. */
const ENTER = "\u001b[?1049h\u001b[?25l";
const LEAVE = "\u001b[?25h\u001b[?1049l";
/** File events come in bursts (a commit, an editor save): read once they settle. */
const SETTLE_MS = 100;
/** The board redraws this often anyway, so build times and the clock stay current. */
const TICK_MS = 30_000;
const SIGNALS: readonly [NodeJS.Signals, number][] = [
  ["SIGINT", 130],
  ["SIGTERM", 143],
  ["SIGHUP", 129],
];

/** Watches `ai/` and everything under it; where recursive watching is missing, the folders the board reads. */
function watchAi(root: string, onChange: () => void, onError: (error: Error) => void): FSWatcher[] {
  const start = (rel: string, recursive: boolean): FSWatcher => watch(join(root, rel), { recursive }, onChange).on("error", onError);
  const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";
  try {
    return [start("ai", true)];
  } catch (error) {
    if (missing(error)) return [];
  }
  const watchers: FSWatcher[] = [];
  for (const rel of ["ai", "ai/slices", "ai/slices/done", "ai/rubric"]) {
    try {
      watchers.push(start(rel, false));
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  return watchers;
}

/** The board on a terminal: redraws on file changes and resizes, moves on arrow keys, quits on `q`. */
class LiveBoard {
  private selection: Selection;
  private detail: Detail | undefined;
  private opening = false;
  /** True while an editor has the terminal. */
  private suspended = false;
  private watchers: FSWatcher[] = [];
  private timer: NodeJS.Timeout | undefined;
  private ticker: NodeJS.Timeout | undefined;
  private closed = false;
  private labelled = "";
  /** Label reports go one after another, so an older one never lands last. */
  private labelling: Promise<void> = Promise.resolve();
  private labelFailed = false;
  private resolve: (code: number) => void = () => undefined;
  private readonly onData = (chunk: string): void => this.keys(chunk);
  private readonly onResize = (): void => this.draw();
  private readonly onSignals = SIGNALS.map(([signal, code]) => [signal, () => this.finish(code)] as const);

  constructor(
    private readonly root: string,
    private board: Board,
    private readonly read: (root: string) => Promise<Board>,
    private readonly io: LiveIo,
    private readonly launch: Launch = spawnLaunch,
  ) {
    this.selection = initialSelection(board);
  }

  run(): Promise<number> {
    return new Promise((resolve) => {
      this.resolve = resolve;
      // Watch first: if that throws, the promise rejects before the terminal is touched.
      this.watchers = watchAi(this.root, () => this.refresh(), (e) => this.finish(1, `meto board: stopped watching ai/: ${e.message}`));
      const { input, output } = this.io;
      output.write(ENTER);
      input.setRawMode(true);
      input.setEncoding("utf8");
      input.on("data", this.onData);
      input.resume();
      output.on("resize", this.onResize);
      for (const [signal, handler] of this.onSignals) process.on(signal, handler);
      this.ticker = setInterval(() => this.draw(), TICK_MS);
      this.draw();
    });
  }

  /** Inside Herdr, keeps the session pane's sidebar label current; only a changed label is sent. */
  private label(): void {
    const text = paneLabel(this.board);
    if (text === this.labelled) return;
    this.labelled = text;
    this.labelling = this.labelling.then(() => reportLabel(text, process.env)).catch((error: Error) => this.labelError(error));
  }

  /** A failed report costs only the label: the first failure prints one line, and the board goes on. */
  private labelError(error: Error): void {
    if (this.labelFailed || this.closed) return;
    this.labelFailed = true;
    process.stderr.write(`meto board: ${error.message}\n`);
  }

  private draw(): void {
    if (this.closed || this.suspended) return;
    this.label();
    const { output } = this.io;
    const size = { columns: output.columns || 80, rows: output.rows || 24 };
    try {
      const options = { color: true, live: true };
      const lines = this.detail ? renderDetail(this.detail, size, { ...options, board: this.board }) : renderFrame(this.board, size, this.selection, options);
      // Each line erases its row first; rows below the frame are erased after it, without scrolling.
      const tail = lines.length < size.rows ? "\r\n\u001b[J" : "";
      output.write("\u001b[H" + lines.map((l) => "\u001b[2K" + l).join("\r\n") + tail);
    } catch (error) {
      this.finish(1, `meto board: ${(error as Error).message}`);
    }
  }

  private keys(chunk: string): void {
    for (const key of readKeys(chunk)) {
      if (key === "quit") return this.finish(0);
      if (this.detail) this.detailKey(key);
      else if (key === "enter") this.openCard();
      else if (key === "open") this.openSelected();
      else this.selection = applyKey(this.board, this.selection, key);
    }
    this.draw();
  }

  private detailKey(key: Key): void {
    if (!this.detail) return;
    const chosen = this.detail.files[this.detail.chosen];
    if (key !== "open") this.detail = applyDetailKey(this.detail, key, { columns: this.io.output.columns || 80, rows: this.io.output.rows || 24 });
    else if (chosen) this.openFile(chosen.path);
  }

  /** Reads the selected card's files, then shows them; keys pressed meanwhile still move the board. */
  private openCard(): void {
    const slice = selectedSlice(this.board, this.selection);
    if (!slice || this.opening) return;
    this.opening = true;
    readDetail(this.root, slice).then(
      (detail) => {
        this.opening = false;
        this.detail = detail;
        this.draw();
      },
      (error: Error) => this.finish(1, `meto board: cannot read the slice's files: ${error.message}`),
    );
  }

  /** On the board, `o` opens the selected card's slice file. */
  private openSelected(): void {
    const slice = selectedSlice(this.board, this.selection);
    if (slice) this.openFile(slice.file);
  }

  /** Asks the owner's editor to open a project file; the terminal is theirs while it runs. */
  private openFile(path: string): void {
    const { input, output } = this.io;
    this.suspended = true;
    input.off("data", this.onData);
    input.setRawMode(false);
    output.write(LEAVE);
    this.launch(openRequest(process.env, process.platform, join(this.root, path))).finally(() => {
      if (this.closed) return;
      this.suspended = false;
      output.write(ENTER);
      input.setRawMode(true);
      input.on("data", this.onData);
      this.draw();
    });
  }

  private refresh(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.read(this.root).then(
        (board) => {
          this.board = board;
          this.selection = normalize(board, this.selection);
          this.reloadDetail();
        },
        (error: Error) => this.finish(1, `meto board: cannot read the slices: ${error.message}`),
      );
    }, SETTLE_MS);
  }

  /** The open card's files read again, after a change on disk; the chosen file stays chosen. */
  private reloadDetail(): void {
    const open = this.detail;
    if (!open) return this.draw();
    const slice = [...this.board.slices.open, ...this.board.slices.done].find((s) => s.id === open.slice.id);
    if (!slice) {
      this.detail = undefined;
      return this.draw();
    }
    const chosenPath = open.files[open.chosen]?.path;
    readDetail(this.root, slice).then(
      (next) => {
        if (this.detail?.slice.id !== slice.id) return;
        this.detail = { ...next, chosen: Math.max(next.files.findIndex((f) => f.path === chosenPath), 0) };
        this.draw();
      },
      (error: Error) => this.finish(1, `meto board: cannot read the slice's files: ${error.message}`),
    );
  }

  /** Restores the terminal (raw mode off, main screen, cursor shown) and stops watching. */
  private finish(code: number, message?: string): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    clearInterval(this.ticker);
    for (const w of this.watchers) w.close();
    for (const [signal, handler] of this.onSignals) process.off(signal, handler);
    const { input, output } = this.io;
    input.off("data", this.onData);
    output.off("resize", this.onResize);
    input.setRawMode(false);
    input.pause();
    output.write(LEAVE);
    if (message) process.stderr.write(message + "\n");
    // Pending label reports land first, so none arrives after the clear.
    void this.labelling.then(() => leaveHerdr(this.root, process.env)).finally(() => this.resolve(code));
  }
}

/** Runs the board until `q`; resolves with the exit code. `read` reloads the board when files under `ai/` change. */
export function runLive(
  root: string,
  board: Board,
  read: (root: string) => Promise<Board>,
  io: LiveIo = { input: process.stdin, output: process.stdout },
  options: LiveOptions = {},
): Promise<number> {
  return new LiveBoard(root, board, read, io, options.launch).run();
}
