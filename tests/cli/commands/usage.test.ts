import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runUsage } from "../../../src/cli/commands/usage.js";

let dir: string;
let stdout: string;
let stderr: string;

const month = ["--month", "2026-12"];
const ts = "2026-12-03T00:00:00Z";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "meto-usage-"));
  stdout = "";
  stderr = "";
  vi.stubEnv("METO_POLICY", undefined);
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((stdout += String(chunk)), true));
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => ((stderr += String(chunk)), true));
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

async function setPolicy(): Promise<void> {
  const path = join(dir, "policy.md");
  await writeFile(path, [
    "## meto",
    `- reader-log: ${join(dir, "reader.jsonl")}`,
    `- read-log: ${join(dir, "reads.jsonl")}`,
    `- claude-weekly: ${join(dir, "weekly.txt")}`,
  ].join("\n"));
  vi.stubEnv("METO_POLICY", path);
}

async function writeRows(file: string, rows: object[]): Promise<void> {
  await writeFile(join(dir, file), rows.map((row) => JSON.stringify(row)).join("\r\n") + "\r\n");
}

it("reports the selected month by project, chore and read kind", async () => {
  await setPolicy();
  await writeRows("reader.jsonl", [
    { ts, project: "zinnia", chore: "survey", in_tokens: 70, out_tokens: 10, secs: 2 },
    { ts, project: "aster", chore: "digest", in_tokens: 100, out_tokens: 25 },
    { ts, project: "aster", chore: "digest", in_tokens: 30, out_tokens: 5 },
    { ts, project: "aster", chore: "survey" },
    { ts: "2026-11-30", project: "violet", chore: "survey", in_tokens: 1000 },
  ]);
  await writeRows("reads.jsonl", [
    { ts, project: "aster", kind: "blocked", lines: 600 },
    { ts, project: "aster", kind: "read-after-block", lines: 600 },
    { ts, project: "aster", kind: "long-read" },
    { ts, project: "iris", kind: "long-read", lines: 400 },
    { ts: "2027-01-01", project: "aster", kind: "blocked", lines: 500 },
  ]);
  await writeFile(join(dir, "weekly.txt"), "2026-11-29: 80%\r\n2026-12-06: 20%\r\n2026-12-13: 30%\r\n");

  expect(await runUsage(month)).toBe(0);
  expect(stderr).toBe("");
  expect(stdout).toBe([
    "meto usage 2026-12",
    "aster",
    "  reader: 3 calls (digest 2, survey 1), 130 tokens read, 30 tokens answered",
    "  Claude's own long reads: 3 (blocked 1, read after a block 1, other 1)",
    "iris",
    "  reader: 0 calls (), 0 tokens read, 0 tokens answered",
    "  Claude's own long reads: 1 (blocked 0, read after a block 0, other 1)",
    "zinnia",
    "  reader: 1 calls (survey 1), 70 tokens read, 10 tokens answered",
    "  Claude's own long reads: 0 (blocked 0, read after a block 0, other 0)",
    "About 160 tokens Claude did not have to read (reader input minus answers; an estimate).",
    "Weekly Claude use:",
    "2026-12-06: 20%",
    "2026-12-13: 30%",
    "",
  ].join("\n"));
});

it("reports missing files and skips malformed lines in the remaining logs", async () => {
  await setPolicy();
  const readerRow = JSON.stringify({ ts, project: "aster", chore: "survey", out_tokens: 5 });
  await writeFile(join(dir, "reader.jsonl"), `broken json\nnull\n{"ts":"${ts}"}\n${readerRow}\n\n`);
  await writeFile(join(dir, "weekly.txt"), "bad entry\n2026-11-29: 80%\n");

  expect(await runUsage(month)).toBe(0);
  expect(stdout).toContain(`read-log: ${join(dir, "reads.jsonl")} not found.\n`);
  expect(stdout).toContain("reader-log: 3 lines could not be read.\n");
  expect(stdout).toContain("claude-weekly: 1 lines could not be read.\n");
  expect(stdout).toContain("  reader: 1 calls (survey 1), 0 tokens read, 5 tokens answered\n");
  expect(stdout).toContain("About -5 tokens Claude did not have to read (reader input minus answers; an estimate).\n");
  expect(stdout).toContain("Weekly Claude use: none written down for 2026-12.\n");
  expect(stderr).toBe("");
});

it("defaults to the current local month", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 1));
  await setPolicy();
  expect(await runUsage([])).toBe(0);
  expect(stdout).toMatch(/^meto usage 2026-12\n/);
});

it("says when no policy is configured", async () => {
  expect(await runUsage(month)).toBe(0);
  expect(stdout).toMatch(/No policy: METO_POLICY is not set/);
  expect(stderr).toBe("");
});

it.each([
  { args: ["--month"] },
  { args: ["--month", "2026-13"] },
  { args: ["--month", "2026-2"] },
  { args: ["--month", "2026-12", "--extra"] },
])("rejects invalid arguments $args", async ({ args }) => {
  expect(await runUsage(args)).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toMatch(/--month.*yyyy-mm/);
});
