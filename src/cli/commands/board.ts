import { basename } from "node:path";
import type { Board } from "../board/columns.js";
import { renderFrame } from "../board/frame.js";
import { initialSelection } from "../board/keys.js";
import { openBoard } from "../board/herdr.js";
import { runLive } from "../board/live.js";
import { readFileRounds } from "../board/rounds.js";
import { currentBranch } from "../git.js";
import { findProjectRoot } from "../project-root.js";
import { readSlices } from "../slices/read.js";

/** Width of the one frame printed when the output is not a terminal. */
const PLAIN_COLUMNS = 100;

/** The project's slices and the rounds their files show, read for the board; the project is named after its folder. */
export async function readBoard(root: string): Promise<Board> {
  const slices = await readSlices(root);
  const ids = [...slices.open, ...slices.done].map((s) => s.id);
  const [branch, rounds] = await Promise.all([currentBranch(root), readFileRounds(root, ids)]);
  return { project: basename(root), branch, slices, rounds };
}

/** `meto board`: the live Board on a terminal; anywhere else, one plain frame. */
export async function runBoard(args: string[], cwd: string): Promise<number> {
  const open = args[0] === "--open";
  const unknown = open ? args[1] : args[0];
  if (unknown !== undefined) {
    process.stderr.write(`unknown option: ${unknown}\n`);
    return 1;
  }
  const root = await findProjectRoot(cwd);
  if (open) return openBoard(root, process.env, (text) => process.stdout.write(text));
  const board = await readBoard(root);
  const { stdin, stdout } = process;
  if (!stdin.isTTY || !stdout.isTTY) {
    const size = { columns: stdout.columns || PLAIN_COLUMNS, rows: Infinity };
    stdout.write(renderFrame(board, size, initialSelection(board)).join("\n") + "\n");
    return 0;
  }
  return runLive(root, board, readBoard);
}
