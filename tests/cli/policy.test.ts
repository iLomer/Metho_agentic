import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runPolicy } from "../../src/cli/commands/policy.js";
import { readPolicy } from "../../src/cli/policy.js";

let dir: string;
let path: string;
let stdout: string;
let stderr: string;

const defaults = { readerMinLines: 300, notes: [] };

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "meto-policy-"));
  path = join(dir, "policy.md");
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

async function setPolicy(...lines: string[]): Promise<void> {
  await writeFile(path, lines.join("\r\n"));
  vi.stubEnv("METO_POLICY", path);
}

describe("meto policy", () => {
  it("reads a policy file that starts with a byte-order mark", async () => {
    await setPolicy("\uFEFF## meto", "- reader: my-reader {task}");
    expect((await readPolicy()).reader).toBe("my-reader {task}");
  });

  it("uses defaults when METO_POLICY is unset", async () => {
    expect(await readPolicy({})).toEqual({ source: null, ...defaults });
    expect(await runPolicy([])).toBe(0);
    expect(stdout).toBe("No policy: METO_POLICY is not set, so meto works as before.\n");
    expect(stderr).toBe("");
  });

  it.each(["missing", "directory"])("reports a %s policy path in one line", async (kind) => {
    const source = kind === "missing" ? path : dir;
    vi.stubEnv("METO_POLICY", source);
    const policy = await readPolicy({ METO_POLICY: source });
    expect(policy).toEqual({ source, ...defaults, problem: expect.any(String) });
    expect(await runPolicy([])).toBe(0);
    expect(stdout).toBe(`No policy: ${source} could not be read (${policy.problem}), so meto works as before.\n`);
    expect(stdout.trimEnd().split("\n")).toHaveLength(1);
    expect(stderr).toBe("");
  });

  it("reads and prints only recognized meto keys", async () => {
    await setPolicy(
      "# Private policy",
      "reader: another-reader {task}",
      "## meto",
      "- `Reader: my-reader {task}`",
      "* READER-MIN-LINES: 42",
      "1. reader-log: `C:\\example\\reader.log`",
      "- [x] read-log: example/read.log",
      "- claude-weekly: example/weekly.log",
      "- unknown: private detail",
      "  ## Other",
      "- reader: outside-reader {task}",
    );
    expect(await readPolicy({ METO_POLICY: path })).toEqual({
      source: path,
      reader: "my-reader {task}",
      readerMinLines: 42,
      readerLog: "C:\\example\\reader.log",
      readLog: "example/read.log",
      claudeWeekly: "example/weekly.log",
      notes: [],
    });
    expect(await runPolicy([])).toBe(0);
    expect(stdout).toBe([
      `Policy: ${path}`,
      "reader: my-reader {task}",
      "reader-min-lines: 42",
      "reader-log: C:\\example\\reader.log",
      "read-log: example/read.log",
      "claude-weekly: example/weekly.log",
      "",
    ].join("\n"));
    expect(stderr).toBe("");
  });

  it("prints the default threshold when there is no meto section", async () => {
    await setPolicy("## Other", "- reader: outside-reader {task}", "- reader-min-lines: 12");
    expect(await readPolicy()).toEqual({ source: path, ...defaults });
    expect(await runPolicy([])).toBe(0);
    expect(stdout).toBe(`Policy: ${path}\nreader-min-lines: 300\n`);
  });

  it("stops at a new top-level heading", async () => {
    await setPolicy("## meto", "# Other", "- reader: outside-reader {task}");
    expect(await readPolicy()).toEqual({ source: path, ...defaults });
  });

  it.each(["0", "-1", "3.5", "junk", "Infinity", "", "0x12", "2e3"])(
    "prints a note and uses 300 for a threshold of %j",
    async (value) => {
      await setPolicy("## meto", `- reader-min-lines: ${value}`);
      const { readerMinLines, notes } = await readPolicy();
      expect(readerMinLines).toBe(300);
      expect(notes).toEqual([expect.stringMatching(/reader-min-lines.*300/)]);
      expect(await runPolicy([])).toBe(0);
      expect(stdout).toBe(`Policy: ${path}\nreader-min-lines: 300\n${notes[0]}\n`);
      expect(stderr).toBe("");
    },
  );

  it("rejects unknown options on stderr", async () => {
    expect(await runPolicy(["--unknown"])).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toBe("unknown option: --unknown\n");
  });
});
