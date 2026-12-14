import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ColumnParse, OldBlock } from "./columns.js";
import { blockedByFrom, epicFrom, modelFrom, sliceFileId } from "./convert.js";
import { probe, readText } from "./probe.js";
import { parseSliceFile } from "../slices/parse.js";
import type { SliceStatus } from "../slices/types.js";

export const DEPENDENCY_FIELDS: { key: string; label: string }[] = [
  { key: "depends on", label: "Depends on" },
  { key: "needs", label: "Needs" },
];

/** A 2.0 slice file for `fileId`, open or done, when one is there (or cannot be checked). */
export async function existingSlice(
  root: string,
  fileId: string,
  problems: string[],
): Promise<{ path: string; inDone: boolean } | undefined> {
  for (const [path, inDone] of [
    [`ai/slices/${fileId}.md`, false],
    [`ai/slices/done/${fileId}.md`, true],
  ] as const) {
    const p = await probe(root, path);
    if (typeof p === "object") problems.push(`${path}: cannot check (${p.error}); treated as there`);
    if (p !== "missing") return { path, inDone };
  }
  return undefined;
}

/** The status the existing slice file at `path` gives; undefined (with a problem) when it cannot be read. */
export async function existingStatus(root: string, path: string, inDone: boolean, problems: string[]): Promise<SliceStatus | undefined> {
  const text = await readText(root, path, problems);
  return text === undefined ? undefined : parseSliceFile(text, path, inDone).slice.status;
}

/** Whether the existing slice file at `path` already lists `blocker` in its Blocked by. */
export async function listsBlocker(root: string, path: string, inDone: boolean, blocker: string): Promise<boolean> {
  try {
    return parseSliceFile(await readFile(join(root, path), "utf8"), path, inDone).slice.blockedBy.includes(blocker);
  } catch {
    return false;
  }
}

export interface Chosen {
  block: OldBlock;
  status: SliceStatus;
  fileId: string;
  blockedBy: string[];
  /** Set when a 2.0 slice file is already there: the block is not written. */
  existing?: { path: string; inDone: boolean };
  /** Shown only when the slice is written. */
  notes: string[];
}

export interface Duplicate {
  id: string;
  where: string[];
  /** Depends on, Needs or Blocks text differs between the copies. */
  differs: boolean;
  /** The id whose file name this one clashes with; it is then not converted. */
  clashWith?: string;
}

const LINK_KEYS = ["depends on", "needs", "blocks"];

/** One block per id, from the first column in COLUMNS order. File-name clashes are problems; duplicates are returned for reporting. */
export function chooseBlocks(
  parses: { file: string; status: SliceStatus; parse: ColumnParse }[],
  problems: string[],
): { chosen: Chosen[]; duplicates: Duplicate[] } {
  const byId = new Map<string, { block: OldBlock; status: SliceStatus }[]>();
  for (const { status, parse } of parses) {
    for (const block of parse.blocks) {
      const list = byId.get(block.id) ?? [];
      list.push({ block, status });
      byId.set(block.id, list);
    }
  }
  const chosen: Chosen[] = [];
  const duplicates: Duplicate[] = [];
  const byFileName = new Map<string, string>();
  for (const [id, list] of byId) {
    const where = list.map(({ block }) => `${block.file}:${block.line}`);
    const fileId = sliceFileId(id);
    const clash = byFileName.get(fileId.toLowerCase());
    if (list.length > 1) {
      const links = list.map(({ block }) => LINK_KEYS.map((k) => block.fields.get(k)?.trim() ?? "").join("\n"));
      duplicates.push({ id, where, differs: new Set(links).size > 1, clashWith: clash });
    }
    if (clash !== undefined) {
      problems.push(`${where[0]}: ${id} and ${clash} both become ${fileId}.md; only ${clash} is converted`);
      continue;
    }
    byFileName.set(fileId.toLowerCase(), id);
    chosen.push({ ...list[0], fileId, blockedBy: [], notes: [] });
  }
  return { chosen, duplicates };
}

export function duplicateProblem(d: Duplicate, chosen: Chosen[]): string {
  const c = chosen.find((x) => x.block.id === d.id);
  const outcome =
    d.clashWith !== undefined
      ? `not converted: file-name clash with ${d.clashWith}`
      : c?.existing
        ? `kept existing slice file ${c.existing.path}`
        : `converted from ${d.where[0]}`;
  const differs = d.differs ? `; dependencies differ between copies; check ${d.id}` : "";
  return `duplicate ${d.id} at ${d.where.join(", ")}; ${outcome}${differs}`;
}

/**
 * Fills `blockedBy` from Depends on and Needs, then inverts Blocks into the
 * open slices it names. A Blocks target this plan does not write (its slice
 * file exists, or it is not on the board) gets a note, so no link is lost.
 */
export async function linkBlocks(root: string, chosen: Chosen[], knownIds: Set<string>, notes: string[], problems: string[]): Promise<void> {
  for (const c of chosen) {
    for (const { key, label } of DEPENDENCY_FIELDS) {
      const raw = c.block.fields.get(key);
      if (raw === undefined) continue;
      const { ids, freeText } = blockedByFrom(raw, knownIds);
      if (freeText) {
        c.notes.push(
          ids.length === 0
            ? `${c.fileId}: "${label}: ${raw}" is not a slice ID; it stays in the body, not in Blocked by`
            : `${c.fileId}: "${label}: ${raw}" has text besides slice IDs; that text stays in the body, not in Blocked by`,
        );
      }
      for (const id of ids.map(sliceFileId)) {
        if (id === c.fileId) c.notes.push(`${c.fileId}: blocked by itself in 0.x; left out of Blocked by`);
        else if (!c.blockedBy.includes(id)) c.blockedBy.push(id);
      }
    }
  }
  const byFileId = new Map(chosen.map((c) => [c.fileId, c]));
  for (const c of chosen) {
    const raw = c.block.fields.get("blocks");
    if (raw === undefined) continue;
    for (const id of blockedByFrom(raw, knownIds).ids.map(sliceFileId)) {
      const target = byFileId.get(id);
      if (id === c.fileId || target?.status === "done") continue;
      if (target && !target.existing) {
        if (!target.blockedBy.includes(c.fileId)) target.blockedBy.push(c.fileId);
        continue;
      }
      if (c.status === "done") continue; // A done blocker holds nothing up.
      const existing = target?.existing ?? (await existingSlice(root, id, problems));
      if (existing === undefined) {
        notes.push(`${id}: 0.x says ${c.fileId} blocks it; ${id} is not on the 0.x board, check it`);
      } else if (!existing.inDone && !(await listsBlocker(root, existing.path, existing.inDone, c.fileId))) {
        notes.push(`${id}: 0.x says ${c.fileId} blocks it; ${id}.md already exists, add ${c.fileId} to its Blocked by`);
      }
    }
  }
}

export function epicNote(c: Chosen): string | undefined {
  const raw = c.block.fields.get("epic")?.trim();
  if (raw === undefined) return undefined;
  const epic = epicFrom(raw);
  if (epic !== undefined) return raw === epic ? undefined : `${c.fileId}: epic "${raw}" read as ${epic}`;
  if (/^(none\b|-$|n\/a$|$)/i.test(raw)) return undefined;
  return `${c.fileId}: epic "${raw}" names no E<n>; the slice has no Epic`;
}

export function modelNote(c: Chosen): string | undefined {
  const raw = c.block.fields.get("model")?.trim();
  if (raw === undefined || raw === "" || modelFrom(raw) !== undefined) return undefined;
  return `${c.fileId}: model "${raw}" not understood, left out (kept in the 0.x text)`;
}
