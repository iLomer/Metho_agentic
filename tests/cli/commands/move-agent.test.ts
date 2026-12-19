import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runMove } from "../../../src/cli/commands/move.js";

let root: string;
let err: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "meto-agent-"));
  await mkdir(join(root, "ai/slices"), { recursive: true });
  await writeFile(join(root, "ai/slices/A-1.md"), "# A-1 — T\n**Status:** todo\n");
  err = "";
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  vi.spyOn(process.stderr, "write").mockImplementation((s) => ((err += String(s)), true));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

const moved = async (): Promise<boolean> => (await readFile(join(root, "ai/slices/A-1.md"), "utf8")).includes("**Status:** in-progress");

describe("starting a slice without a meto agent", () => {
  for (const agent of [[], ["--agent", "me"]]) {
    it(`warns and still moves it: ${JSON.stringify(agent)}`, async () => {
      expect(await runMove(["A-1", "in-progress", ...agent], root)).toBe(0);
      expect(err).toContain("warning:");
      expect(err).toContain("/meto:cook");
      expect(err).toContain("meto:tester");
      expect(await moved()).toBe(true);
    });
  }

  for (const agent of ["meto:developer · started 2026-12-19T10:00:00Z", "meto:epic (E3) · started 2026-12-19T10:00:00Z"]) {
    it(`says nothing for ${agent}`, async () => {
      expect(await runMove(["A-1", "in-progress", "--agent", agent], root)).toBe(0);
      expect(err).toBe("");
    });
  }
});
