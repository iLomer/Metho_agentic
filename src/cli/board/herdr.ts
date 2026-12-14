import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { boardColumns, type Board } from "./columns.js";

/** Where the board remembers the pane it opened, so a second `--open` can reuse it. */
const PANE_FILE = "ai/.board-pane";

/** True when the process runs inside a Herdr pane. */
export const inHerdr = (env: NodeJS.ProcessEnv): boolean => env.HERDR_ENV === "1";

/** Runs `herdr <args>`; resolves with its trimmed stdout, rejects when it fails or is missing. */
function herdr(args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    // On Windows `herdr` may be a .cmd shim, which only `cmd /c` finds on PATH.
    const [file, argv] = process.platform === "win32" ? ["cmd.exe", ["/c", "herdr", ...args]] : ["herdr", args];
    execFile(file as string, argv as string[], { env, windowsHide: true }, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout).trim());
    });
  });
}

async function rememberedPane(root: string): Promise<string> {
  try {
    return (await readFile(join(root, PANE_FILE), "utf8")).trim();
  } catch {
    return "";
  }
}

/** True when Herdr still lists the pane. */
async function paneExists(id: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  if (id === "") return false;
  try {
    return (await herdr(["pane", "list"], env)).split(/\s+/).includes(id);
  } catch {
    return false;
  }
}

/** `meto board --open`: prints the command outside Herdr; inside, opens (or reuses) a board pane to the right. */
export async function openBoard(root: string, env: NodeJS.ProcessEnv, write: (text: string) => void): Promise<number> {
  if (!inHerdr(env)) {
    write("Run this in another terminal: meto board\n");
    return 0;
  }
  if (await paneExists(await rememberedPane(root), env)) {
    write("The board is already open in its Herdr pane.\n");
    return 0;
  }
  try {
    const here = env.HERDR_PANE_ID ?? "";
    const split = ["pane", "split", ...(here ? [here] : []), "--direction", "right", "--no-focus"];
    const pane = await herdr(split, env);
    await herdr(["pane", "run", pane, "meto board"], env);
    await writeFile(join(root, PANE_FILE), pane + "\n");
    write("Opened the board in a new Herdr pane.\n");
    return 0;
  } catch (error) {
    process.stderr.write(`meto board: herdr failed: ${(error as Error).message}\n`);
    return 1;
  }
}

/** The sidebar label: what is building and what needs the owner. */
export function paneLabel(board: Board): string {
  const count = (title: string): number => boardColumns(board, "board").find((c) => c.title === title)?.count ?? 0;
  const parts: string[] = [];
  if (count("Building") > 0) parts.push(`${count("Building")} building`);
  if (count("Needs you") > 0) parts.push(`${count("Needs you")} needs you`);
  return parts.length > 0 ? parts.join(" · ") : "idle";
}

/** Sets the label of the session's pane; does nothing outside Herdr, and never throws. */
export function setPaneLabel(label: string, env: NodeJS.ProcessEnv): void {
  if (!inHerdr(env)) return;
  const here = env.HERDR_PANE_ID ?? "";
  herdr(["pane", "label", ...(here ? [here] : []), label], env).catch(() => undefined);
}
