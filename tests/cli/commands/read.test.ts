import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runRead } from "../../../src/cli/commands/read.js";

let dir: string;
let stdout: string;
let stderr: string;

const noReader = "meto read: no reader in the policy; read it yourself.\n";
const readerFailed = "meto read: the reader failed; do this chore yourself.\n";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "meto-read-"));
  stdout = "";
  stderr = "";
  vi.stubEnv("METO_POLICY", undefined);
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((stdout += String(chunk)), true));
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => ((stderr += String(chunk)), true));
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

async function setPolicy(reader?: string): Promise<void> {
  const policy = join(dir, "policy.md");
  await writeFile(policy, reader === undefined ? "## meto\n" : `## meto\n- reader: ${reader}\n`);
  vi.stubEnv("METO_POLICY", policy);
}

async function setReader(template: string, exitCode = 0): Promise<void> {
  const script = join(dir, "fake reader.cjs");
  await writeFile(script, `
    (async () => {
      process.stdin.setEncoding("utf8");
      let stdin = "";
      for await (const chunk of process.stdin) stdin += chunk;
      console.log(JSON.stringify({ args: process.argv.slice(2), stdin }));
      if (${exitCode}) console.error("fake reader diagnostic");
      process.exitCode = ${exitCode};
    })();
  `);
  await setPolicy(`"${process.execPath}" "${script}" ${template}`);
}

describe("meto read", () => {
  it("passes the task, absolute file list, chore and project as distinct arguments", async () => {
    const task = 'Read "these notes" & summarize {chore}';
    const first = "first note.txt";
    const second = join(dir, "second.txt");
    await writeFile(join(dir, first), "");
    await writeFile(second, "");
    await setReader('{task} [-File {files}] "{chore}" {project}');

    expect(await runRead([task, "--file", `${first},${second}`, "--chore", "check notes"], dir, {})).toBe(0);
    expect(JSON.parse(stdout)).toEqual({
      args: [task, "-File", `${join(dir, first)},${second}`, "check notes", basename(dir)],
      stdin: "",
    });
    expect(stderr).toBe("");
  });

  it("drops the empty file block, defaults the chore and forwards input", async () => {
    await setReader('{task} [-File {files}] "{chore}"');
    const stdin = Readable.from(["hello\n", "reader\n"]);

    expect(await runRead(["summarize", "--stdin"], dir, { stdin })).toBe(0);
    expect(JSON.parse(stdout)).toEqual({ args: ["summarize", "misc"], stdin: "hello\nreader\n" });
    expect(stderr).toBe("");
  });

  it("passes no input without --stdin, so a never-ending input can't hang the reader", async () => {
    await setReader("{task}");
    const stdin = new Readable({ read() {} });
    expect(await runRead(["summarize"], dir, { stdin })).toBe(0);
    expect(JSON.parse(stdout)).toEqual({ args: ["summarize"], stdin: "" });
  });

  it("refuses Claude-only files before starting the reader", async () => {
    const file = join("notes", "private-1.txt");
    const workflows = join(dir, "ai", "workflows");
    await mkdir(workflows, { recursive: true });
    await mkdir(join(dir, "notes"));
    await writeFile(join(dir, file), "");
    await writeFile(join(workflows, "definition-of-done.md"), "## Claude-only paths\n- `notes/private-?.txt`\n");
    await setReader("{task} {files}");

    expect(await runRead(["summarize", "--file", file], dir, {})).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toBe(`meto read: ${file} is Claude-only; read it yourself.\n`);
  });

  it("reports an unset policy", async () => {
    expect(await runRead(["summarize"], dir, {})).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toBe(noReader);
  });

  it("reports a policy without a reader", async () => {
    await setPolicy();
    expect(await runRead(["summarize"], dir, {})).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toBe(noReader);
  });

  it("reports a missing file before starting the reader", async () => {
    await setReader("{task} {files}");
    expect(await runRead(["summarize", "--file", "missing.txt"], dir, {})).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toBe("meto read: missing.txt not found; do this chore yourself.\n");
  });

  it("reports a reader that cannot start", async () => {
    await setPolicy(`"${join(dir, "missing fake reader")}" {task}`);
    expect(await runRead(["summarize"], dir, {})).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toBe(readerFailed);
  });

  it("preserves reader output and exit code and adds one fallback line", async () => {
    await setReader("{task}", 17);
    expect(await runRead(["summarize"], dir, {})).toBe(17);
    expect(JSON.parse(stdout)).toEqual({ args: ["summarize"], stdin: "" });
    expect(stderr).toBe("fake reader diagnostic\n" + readerFailed);
  });
});

async function claudeOnly(project: string, pattern: string): Promise<void> {
  await mkdir(join(project, "ai", "workflows"), { recursive: true });
  await writeFile(join(project, "ai", "workflows", "definition-of-done.md"), `## Claude-only paths\n- \`${pattern}\`\n`);
}

describe("Claude-only files: case, other projects, folders and chores", () => {
  it.skipIf(process.platform !== "win32")("ignores case on Windows", async () => {
    await claudeOnly(dir, "Notes/Private-?.txt");
    await mkdir(join(dir, "notes"));
    await writeFile(join(dir, "notes", "private-1.txt"), "");
    await setReader("{task} {files}");
    expect(await runRead(["summarize", "--file", "notes/private-1.txt"], dir, {})).toBe(2);
    expect(stdout).toBe("");
  });

  it("checks the Claude-only list of the project a file belongs to", async () => {
    const other = join(dir, "other");
    await claudeOnly(other, "tax/**");
    await mkdir(join(other, "tax"), { recursive: true });
    await writeFile(join(other, "tax", "rates.ts"), "");
    const here = join(dir, "here");
    await mkdir(join(here, "ai", "slices"), { recursive: true });
    await setReader("{task} {files}");
    expect(await runRead(["summarize", "--file", join(other, "tax", "rates.ts")], here, {})).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toContain("is Claude-only");
  });

  it("says a folder is not a file", async () => {
    await mkdir(join(dir, "folder"));
    await setReader("{task} {files}");
    expect(await runRead(["summarize", "--file", "folder"], dir, {})).toBe(2);
    expect(stderr).toBe("meto read: folder is not a file; do this chore yourself.\n");
  });

  it("uses the default chore for an empty one", async () => {
    await setReader("{task} {chore}");
    expect(await runRead(["summarize", "--chore", ""], dir, {})).toBe(0);
    expect(JSON.parse(stdout).args).toEqual(["summarize", "misc"]);
  });
});

describe("Claude-only files: dot names, nested projects and unreadable lists", () => {
  it("refuses a Claude-only name that starts with two dots", async () => {
    await claudeOnly(dir, "..secret.txt");
    await writeFile(join(dir, "..secret.txt"), "");
    await setReader("{task} {files}");
    expect(await runRead(["summarize", "--file", "..secret.txt"], dir, {})).toBe(2);
    expect(stderr).toBe("meto read: ..secret.txt is Claude-only; read it yourself.\n");
  });

  it("applies an outer project's list to a file in a nested project", async () => {
    await claudeOnly(dir, "**/*.key");
    const inner = join(dir, "inner");
    await mkdir(join(inner, "ai", "slices"), { recursive: true });
    await writeFile(join(inner, "x.key"), "");
    await setReader("{task} {files}");
    expect(await runRead(["summarize", "--file", "x.key"], inner, {})).toBe(2);
    expect(stdout).toBe("");
  });

  it("refuses a Claude-only file reached with ../", async () => {
    await claudeOnly(dir, "private/**");
    await mkdir(join(dir, "private"));
    await mkdir(join(dir, "src"));
    await writeFile(join(dir, "private", "a.txt"), "");
    await setReader("{task} {files}");
    expect(await runRead(["summarize", "--file", "../private/a.txt"], join(dir, "src"), {})).toBe(2);
    expect(stdout).toBe("");
  });

  it("refuses everything below a definition of done it can't read", async () => {
    await mkdir(join(dir, "ai", "workflows", "definition-of-done.md"), { recursive: true });
    await writeFile(join(dir, "a.txt"), "");
    await setReader("{task} {files}");
    expect(await runRead(["summarize", "--file", "a.txt"], dir, {})).toBe(2);
    expect(stdout).toBe("");
  });
});
