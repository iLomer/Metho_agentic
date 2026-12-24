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
    expect(stderr).toBe(`meto read: ${file} is Claude-only in this project; read it yourself.\n`);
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
    expect(stderr).toBe("meto read: missing.txt not found.\n");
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
