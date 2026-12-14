import { watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import type { Board } from "./columns.js";
import { renderFrame } from "./frame.js";
import { applyKey, initialSelection, normalize, readKeys, type Selection } from "./keys.js";

/** The terminal the board draws on and reads keys from. */
export interface LiveIo {
  input: NodeJS.ReadStream;
  output: NodeJS.WriteStream;
}

/** Alternate screen and hidden cursor, and back. */
const ENTER = "\u001b[?1049h\u001b[?25l";
const LEAVE = "\u001b[?25h\u001b[?1049l";
/** File events come in bursts (a commit, an editor save): read once they settle. */
const SETTLE_MS = 100;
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
  private watchers: FSWatcher[] = [];
  private timer: NodeJS.Timeout | undefined;
  private closed = false;
  private resolve: (code: number) => void = () => undefined;
  private readonly onData = (chunk: string): void => this.keys(chunk);
  private readonly onResize = (): void => this.draw();
  private readonly onSignals = SIGNALS.map(([signal, code]) => [signal, () => this.finish(code)] as const);

  constructor(
    private readonly root: string,
    private board: Board,
    private readonly read: (root: string) => Promise<Board>,
    private readonly io: LiveIo,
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
      this.draw();
    });
  }

  private draw(): void {
    if (this.closed) return;
    const { output } = this.io;
    const size = { columns: output.columns || 80, rows: output.rows || 24 };
    try {
      const lines = renderFrame(this.board, size, this.selection, { color: true });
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
      this.selection = applyKey(this.board, this.selection, key);
    }
    this.draw();
  }

  private refresh(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.read(this.root).then(
        (board) => {
          this.board = board;
          this.selection = normalize(board, this.selection);
          this.draw();
        },
        (error: Error) => this.finish(1, `meto board: cannot read the slices: ${error.message}`),
      );
    }, SETTLE_MS);
  }

  /** Restores the terminal (raw mode off, main screen, cursor shown) and stops watching. */
  private finish(code: number, message?: string): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    for (const w of this.watchers) w.close();
    for (const [signal, handler] of this.onSignals) process.off(signal, handler);
    const { input, output } = this.io;
    input.off("data", this.onData);
    output.off("resize", this.onResize);
    input.setRawMode(false);
    input.pause();
    output.write(LEAVE);
    if (message) process.stderr.write(message + "\n");
    this.resolve(code);
  }
}

/** Runs the board until `q`; resolves with the exit code. `read` reloads the board when files under `ai/` change. */
export function runLive(
  root: string,
  board: Board,
  read: (root: string) => Promise<Board>,
  io: LiveIo = { input: process.stdin, output: process.stdout },
): Promise<number> {
  return new LiveBoard(root, board, read, io).run();
}
