/** Turns one 0.x board block into a 2.0 slice file. */
import type { OldBlock } from "./columns.js";
import type { SliceStatus } from "../slices/types.js";

/**
 * The slice ID as a file name: each run of characters outside [A-Za-z0-9_.-]
 * becomes one "-", together with any hyphens it touches.
 */
export function sliceFileId(id: string): string {
  return id.replace(/[^A-Za-z0-9_.]*[^A-Za-z0-9_.-][^A-Za-z0-9_.]*/g, "-");
}

/** The first E<n> in a 0.x Epic field; undefined when missing, `none…`, or without one. */
export function epicFrom(raw: string | undefined): string | undefined {
  if (raw === undefined || /^none\b/i.test(raw.trim())) return undefined;
  return /\bE\d+\b/.exec(raw)?.[0];
}

/** A 0.x id that is not in the board, written like one. */
const ID_SHAPE = "[A-Za-z][A-Za-z_]*-\\d+[a-z]?";
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Slice ids named in a 0.x `Depends on` / `Needs` / `Blocks` value. Known ids
 * match longest first, so a shorter id never matches inside a longer one; an
 * unknown id-shaped word counts too. `freeText` is true when anything besides
 * ids, separators and the words and/or/then is left. Only a bare `none` means
 * no blockers; `none until slice-020 lands` is read like any other text.
 */
export function blockedByFrom(text: string, knownIds: Set<string>): { ids: string[]; freeText: boolean } {
  if (/^\s*(none\.?)?\s*$/i.test(text)) return { ids: [], freeText: false };
  const trimmed = text.trim().replace(/^none(?![A-Za-z0-9_-])/i, "");
  const known = [...knownIds].sort((a, b) => b.length - a.length).map(escapeRe);
  const re = new RegExp(`(?<![A-Za-z0-9_-])(?:${[...known, ID_SHAPE].join("|")})(?![A-Za-z0-9_])`, "g");
  const ids: string[] = [];
  for (const m of trimmed.matchAll(re)) if (!ids.includes(m[0])) ids.push(m[0]);
  const rest = trimmed
    .replace(re, " ")
    .replace(/\b(and|or|then)\b/gi, " ")
    .replace(/[\s,;&+/().]+/g, "");
  return { ids, freeText: rest !== "" };
}

const MODELS = ["haiku", "sonnet", "opus", "fable"];

/** The model a 0.x Model field names: its first word, lowercased, when that is a known model; else undefined. */
export function modelFrom(raw: string | undefined): string | undefined {
  const first = raw?.trim().split(/[\s,;/|(]+/)[0].toLowerCase();
  return first !== undefined && MODELS.includes(first) ? first : undefined;
}

/** The slice file for a block. Only known header keys are written; the 0.x block body follows verbatim. */
export function renderSlice(b: OldBlock, status: SliceStatus, blockedBy: string[]): string {
  const fileId = sliceFileId(b.id);
  const fields: string[] = [];
  if (status !== "done") fields.push(`**Status:** ${status}`);
  const epic = epicFrom(b.fields.get("epic"));
  if (epic) fields.push(`**Epic:** ${epic}`);
  const size = b.fields.get("size");
  if (size) fields.push(`**Size:** ${size}`);
  const model = modelFrom(b.fields.get("model"));
  if (model) fields.push(`**Model:** ${model}`);

  const lines = [`# ${fileId} — ${b.title}`];
  if (fields.length > 0) lines.push(fields.join(" | "));
  lines.push(`**Blocked by:** ${blockedBy.length > 0 ? blockedBy.join(", ") : "None"}`, "", "## From 0.x");
  if (fileId !== b.id) lines.push(`0.x ID: \`${b.id}\``, "");
  if (b.body !== "") lines.push(b.body);
  return lines.join("\n").replace(/\n*$/, "\n");
}
