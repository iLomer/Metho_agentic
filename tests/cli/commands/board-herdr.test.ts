import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, readdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { readBoard, runBoard } from "../../../src/cli/commands/board.js";
import { runLive, type LiveIo } from "../../../src/cli/board/live.js";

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

describe("board in Herdr", () => {
  let bin: string;

  /**
   * A fake `herdr` first on PATH that replays Herdr v0.9.5: a JSON envelope on stdout, a JSON error on stderr with
   * exit 1 (`not_found` for a pane that is gone), exit 2 for a command Herdr does not have. It records each call.
   * Live panes are kept in state.json; FAKE_HERDR_FAIL=<subcommand> makes that subcommand fail.
   */
  async function fakeHerdr(): Promise<void> {
    bin = join(root, "bin");
    await mkdir(bin);
    const js = [
      'const fs = require("fs"), path = require("path");',
      "const args = process.argv.slice(2);",
      'fs.appendFileSync(path.join(__dirname, "calls.log"), JSON.stringify(args) + "\\n");',
      'const file = path.join(__dirname, "state.json");',
      'const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { live: ["w1:p1"], next: 2 };',
      'const id = "cli:" + args.slice(0, 2).join(".");',
      "const reply = (result) => console.log(JSON.stringify({ id, result }));",
      "const fail = (code, message) => { console.error(JSON.stringify({ id, error: { code, message } })); process.exit(1); };",
      'const info = (p, cwd) => ({ pane_id: p, terminal_id: "t" + p.split(":p")[1], workspace_id: "w1", tab_id: "w1:t1", focused: false, agent_status: "unknown", revision: 1, cwd: cwd || null });',
      "const [group, sub, target] = args;",
      'if (group !== "pane" || !["split", "get", "run", "report-metadata", "close"].includes(sub)) { console.error("herdr pane commands: ..."); process.exit(2); }',
      'if (process.env.FAKE_HERDR_FAIL === sub) fail("server_error", "the server is busy");',
      'if (sub === "split") {',
      '  if (args.includes("--current") && !process.env.HERDR_PANE_ID) fail("invalid_request", "--current needs a calling pane");',
      '  const p = "w1:p" + state.next++;',
      "  state.live.push(p);",
      "  fs.writeFileSync(file, JSON.stringify(state));",
      '  reply({ type: "pane_created", pane: info(p, args.includes("--cwd") ? args[args.indexOf("--cwd") + 1] : null) });',
      '} else if (!state.live.includes(target)) fail("not_found", "pane " + target + " not found");',
      'else if (sub === "close") { state.live = state.live.filter((p) => p !== target); fs.writeFileSync(file, JSON.stringify(state)); reply({ type: "ok" }); }',
      'else reply(sub === "get" ? { type: "pane_info", pane: info(target) } : { type: "ok" });',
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

  async function closePane(id: string): Promise<void> {
    const file = join(bin, "state.json");
    const state = JSON.parse(await readFile(file, "utf8")) as { live: string[]; next: number };
    await writeFile(file, JSON.stringify({ ...state, live: state.live.filter((p) => p !== id) }));
  }

  const printed = (spy: { mock: { calls: unknown[][] } }): string => spy.mock.calls.map((c) => String(c[0])).join("");

  /** Runs `meto board --open`: its exit code and what it printed on stdout and stderr. */
  async function open(): Promise<{ code: number; out: string; err: string }> {
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const code = await runBoard(["--open"], root);
      return { code, out: printed(out), err: printed(err) };
    } finally {
      out.mockRestore();
      err.mockRestore();
    }
  }

  /** The live board on fake streams; `frames` counts what it has drawn. */
  async function startBoard(): Promise<{ input: EventEmitter; frames: () => number; done: Promise<number> }> {
    let frames = 0;
    const input = Object.assign(new EventEmitter(), { setRawMode: () => input, setEncoding: () => input, resume: () => input, pause: () => input });
    const output = Object.assign(new EventEmitter(), { columns: 120, rows: 40, write: (s: string) => ((frames += s.includes("\u001b[H") ? 1 : 0), true) });
    const done = runLive(root, await readBoard(root), readBoard, { input, output } as unknown as LiveIo);
    return { input, frames: () => frames, done };
  }

  const listAi = async (): Promise<string[]> => (await readdir(join(root, "ai"), { recursive: true })).map(String).sort();

  beforeEach(async () => {
    await fakeHerdr();
    const gitconfig = join(bin, "gitconfig");
    await writeFile(gitconfig, "");
    vi.stubEnv("GIT_CONFIG_GLOBAL", gitconfig);
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    execFileSync("git", ["init", "-q"], { cwd: root });
    vi.stubEnv("HERDR_PANE_ID", "w1:p1");
    vi.stubEnv("METO_SESSION_PANE", "");
    vi.stubEnv("FAKE_HERDR_FAIL", "");
  });
  afterEach(() => (vi.unstubAllEnvs(), vi.restoreAllMocks()));

  it("outside Herdr says no pane opened and prints a command any terminal can run, with the folder, calling no herdr command", async () => {
    vi.stubEnv("HERDR_ENV", "");
    const { version } = JSON.parse(await readFile(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string };
    const { code, out } = await open();
    expect(code).toBe(0);
    expect(out).toContain("Not inside Herdr");
    expect(out).toContain(root);
    expect(out).toContain(`npx meto-cli@${version} board`);
    // `meto` is on PATH only in Claude Code's shell, so a bare `meto board` fails in another terminal.
    expect(out).not.toMatch(/(^|[^-])meto board/m);
    expect(await calls()).toEqual([]);
  });

  it("--open splits the calling pane right, without focus, in the project, and runs the board in the pane Herdr's JSON names", async () => {
    vi.stubEnv("HERDR_ENV", "1");
    const { code, out } = await open();
    expect(code).toBe(0);
    expect(out).toContain("Opened the board");
    const [split, run] = await calls();
    expect(split.slice(0, 2)).toEqual(["pane", "split"]);
    expect(split).toContain("--current");
    expect(split[split.indexOf("--direction") + 1]).toBe("right");
    expect(split).toContain("--no-focus");
    expect(split[split.indexOf("--cwd") + 1]).toBe(root);
    expect(run.slice(0, 3)).toEqual(["pane", "run", "w1:p2"]);
  });

  it("runs the board with this node and this script, quoted for the pane's shell, never a bare meto", async () => {
    vi.stubEnv("HERDR_ENV", "1");
    const script = process.argv[1];
    const odd = join(root, "it's mine", "index.js");
    process.argv[1] = odd;
    try {
      await open();
    } finally {
      process.argv[1] = script;
    }
    const command = (await calls()).find((c) => c[1] === "run")?.[3];
    // Herdr's default pane shell is PowerShell on Windows and a POSIX shell elsewhere.
    const expected =
      process.platform === "win32"
        ? `& '${process.execPath}' '${odd.replace("'", "''")}' board`
        : `'${process.execPath}' '${odd.replace("'", "'\\''")}' board`;
    expect(command).toBe(expected);
    expect(command).not.toMatch(/(^|\s)meto(\s|$)/);
  });

  it("a second --open reuses the board pane while pane get finds it, and opens a new one after not_found", async () => {
    vi.stubEnv("HERDR_ENV", "1");
    await open();
    const again = await open();
    expect(again.code).toBe(0);
    expect(again.out).toContain("already open");
    expect(await calls()).toContainEqual(["pane", "get", "w1:p2"]);
    expect((await calls()).filter((c) => c[1] === "split")).toHaveLength(1);

    await closePane("w1:p2");
    expect((await open()).code).toBe(0);
    const after = await calls();
    expect(after.filter((c) => c[1] === "split")).toHaveLength(2);
    expect(after[after.length - 1].slice(0, 3)).toEqual(["pane", "run", "w1:p3"]);
    expect((await open()).out).toContain("already open");
    expect((await calls()).filter((c) => c[1] === "split")).toHaveLength(2);
  });

  it("keeps the board pane's ID in the git folder and writes nothing under ai/", async () => {
    vi.stubEnv("HERDR_ENV", "1");
    const before = await listAi();
    await open();
    expect(await listAi()).toEqual(before);
    const git = join(root, ".git");
    const held: string[] = [];
    for (const f of await readdir(git, { withFileTypes: true })) {
      if (f.isFile() && (await readFile(join(git, f.name), "utf8")).trim() === "w1:p2") held.push(f.name);
    }
    expect(held).toHaveLength(1);
  });

  it("reports the counts on the session's pane with report-metadata --source meto, never pane label", async () => {
    vi.stubEnv("HERDR_ENV", "1");
    await open();
    const split = (await calls())[0];
    expect(split[split.indexOf("--env") + 1]).toBe("METO_SESSION_PANE=w1:p1");
    // The board pane as Herdr starts it: its own pane ID, and the session's pane passed along.
    vi.stubEnv("HERDR_PANE_ID", "w1:p2");
    vi.stubEnv("METO_SESSION_PANE", "w1:p1");
    await write("slice-004", "in-progress");
    await write("slice-005", "in-progress");
    await write("slice-006", "blocked", "**Blocker:** q\n");
    const { input, done } = await startBoard();
    const report = ["pane", "report-metadata", "w1:p1", "--source", "meto", "--token", "meto=2 building · 1 needs you"];
    // A busy machine can take over a second to start the board.
    await vi.waitFor(async () => expect(await calls()).toContainEqual(report), { timeout: 10_000 });
    input.emit("data", "q");
    expect(await done).toBe(0);
    expect((await calls()).filter((c) => c[1] === "label")).toEqual([]);
  });

  async function openedBoard(): Promise<{ input: EventEmitter; done: Promise<number> }> {
    vi.stubEnv("HERDR_ENV", "1");
    await open();
    vi.stubEnv("HERDR_PANE_ID", "w1:p2");
    vi.stubEnv("METO_SESSION_PANE", "w1:p1");
    vi.stubEnv("METO_OWNS_PANE", "1");
    return startBoard();
  }

  it("quitting a board that --open started clears the label on the session pane, closes its own pane and forgets it", async () => {
    const { input, done } = await openedBoard();
    input.emit("data", "q");
    expect(await done).toBe(0);
    const all = await calls();
    expect(all).toContainEqual(["pane", "report-metadata", "w1:p1", "--source", "meto", "--clear-token", "meto"]);
    expect(all.filter((c) => c[1] === "report-metadata" && c[2] === "w1:p2")).toEqual([]);
    expect(all.filter((c) => c[1] === "close")).toEqual([["pane", "close", "w1:p2"]]);
    expect(await readdir(join(root, ".git"))).not.toContain("meto-board-pane");
    vi.stubEnv("HERDR_PANE_ID", "w1:p1");
    expect((await open()).out).toContain("Opened the board");
    expect((await calls()).filter((c) => c[1] === "split")).toHaveLength(2);
  });

  it("a board started by hand inside Herdr never closes a pane, even on a signal", async () => {
    vi.stubEnv("HERDR_ENV", "1");
    vi.stubEnv("HERDR_PANE_ID", "w1:p1");
    const { done } = await startBoard();
    process.emit("SIGTERM");
    expect(await done).toBe(143);
    expect((await calls()).filter((c) => c[1] === "close")).toEqual([]);
  });

  it("when herdr fails at quit the board still exits 0, prints nothing and restores the terminal", async () => {
    const { input, done } = await openedBoard();
    vi.stubEnv("FAKE_HERDR_FAIL", "close");
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    input.emit("data", "q");
    expect(await done).toBe(0);
    expect(printed(err)).toBe("");
  });

  it("a failing Herdr call prints one clear line: --open exits 1, the board keeps working", async () => {
    vi.stubEnv("HERDR_ENV", "1");
    vi.stubEnv("FAKE_HERDR_FAIL", "split");
    const opened = await open();
    expect(opened.code).toBe(1);
    expect(opened.err.trim().split("\n")).toHaveLength(1);
    expect(opened.err).toContain("the server is busy");
    expect(opened.err).not.toContain("{");

    vi.stubEnv("FAKE_HERDR_FAIL", "report-metadata");
    vi.stubEnv("METO_SESSION_PANE", "w1:p1");
    await write("slice-004", "in-progress");
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const { input, frames, done } = await startBoard();
      await vi.waitFor(() => expect(printed(err)).toContain("the server is busy"));
      const drawn = frames();
      input.emit("data", "\u001b[C");
      expect(frames()).toBeGreaterThan(drawn);
      input.emit("data", "q");
      expect(await done).toBe(0);
      expect(printed(err).split("\n").filter((l) => l.startsWith("meto board"))).toHaveLength(1);
    } finally {
      err.mockRestore();
    }
  });
});
