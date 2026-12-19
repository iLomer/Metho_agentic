import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { readSlices } from "../slices/read.js";
import type { Finding } from "./finding.js";

const HANDOFF_FILE = /^handoff([-_].*)?\.md$/i;

/** Handoff files in ai/ (`HANDOFF-*.md`) that no slice names on its Spec line: work the tester would never see. */
export async function checkHandoffs(root: string): Promise<Finding[]> {
  const names = (await readdir(join(root, "ai"), { withFileTypes: true }))
    .filter((e) => e.isFile() && HANDOFF_FILE.test(e.name))
    .map((e) => e.name)
    .sort();
  if (names.length === 0) return [];
  const { open, done } = await readSlices(root);
  const specs = [...open, ...done].map((s) => (s.spec ?? "").replaceAll("\\", "/").toLowerCase());
  return names
    .map((n) => `ai/${n}`)
    .filter((path) => !specs.some((spec) => spec.includes(path.toLowerCase())))
    .map((path) => ({
      problem: `${path} has no slices.`,
      means: "if its work was built straight from the file, no tester checked it.",
      fix: `run \`/meto:slices ${path}\` in Claude Code. If there is nothing left to build, move the file to ai/archive/.`,
    }));
}
