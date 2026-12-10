import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { parseSliceFile } from "./parse.js";
import type { Slice } from "./types.js";

export interface SliceSet {
  open: Slice[];
  done: Slice[];
  problems: string[];
}

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
const reason = (error: unknown) => (error as NodeJS.ErrnoException).code ?? (error as Error).message;

async function readFolder(root: string, rel: string, inDone: boolean, problems: string[]): Promise<Slice[]> {
  let names: string[];
  try {
    names = await readdir(join(root, rel));
  } catch (error) {
    if (!isMissing(error)) problems.push(`${rel}: cannot read folder (${reason(error)})`);
    return [];
  }
  const slices: Slice[] = [];
  for (const name of names.filter((n) => n.endsWith(".md")).sort()) {
    const file = `${rel}/${name}`;
    let text: string;
    try {
      text = await readFile(join(root, rel, name), "utf8");
    } catch (error) {
      if (!isMissing(error)) problems.push(`${file}: cannot read file (${reason(error)})`);
      continue;
    }
    const parsed = parseSliceFile(text, file, inDone);
    slices.push(parsed.slice);
    problems.push(...parsed.problems);
  }
  return slices;
}

/** A 0.x column file (`ai/tasks/tasks-*.md`) beside ai/slices/ came back with a merge and holds blocks no slice file has yet. */
async function columnFileProblems(root: string, problems: string[]): Promise<void> {
  try {
    if (!(await stat(join(root, "ai/slices"))).isDirectory()) return;
  } catch {
    return;
  }
  let names: string[];
  try {
    names = await readdir(join(root, "ai/tasks"));
  } catch (error) {
    if (!isMissing(error)) problems.push(`ai/tasks: cannot read folder (${reason(error)})`);
    return;
  }
  for (const name of names.filter((n) => /^tasks-.*\.md$/.test(n)).sort()) {
    problems.push(`ai/tasks/${name}: 0.x column file next to ai/slices/; run meto-cli migrate to convert new blocks`);
  }
}

/** Reads ai/slices/ (open) and ai/slices/done/ (done, plus any ai/slices/ file whose status is done); both sorted by id. */
export async function readSlices(root: string): Promise<SliceSet> {
  const problems: string[] = [];
  const open = await readFolder(root, "ai/slices", false, problems);
  let done = await readFolder(root, "ai/slices/done", true, problems);

  const openIds = new Set(open.map((s) => s.id));
  for (const s of done) {
    if (openIds.has(s.id)) problems.push(`${s.id} is in ai/slices/ and ai/slices/done/`);
  }
  done = done.filter((s) => !openIds.has(s.id));
  await columnFileProblems(root, problems);

  // A file in ai/slices/ whose Status says done is done (parse reports it as misplaced).
  done.push(...open.filter((s) => s.status === "done"));
  const stillOpen = open.filter((s) => s.status !== "done");

  const byId = (a: Slice, b: Slice) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return { open: stillOpen.sort(byId), done: done.sort(byId), problems };
}
