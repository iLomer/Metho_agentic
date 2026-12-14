import { domainsOverlap, type Domain } from "./domains.js";
import type { SliceSet } from "./read.js";
import { statusDigest } from "./digest.js";
import type { EpicState, EpicStatus, Slice, SliceStatus, StatusJson } from "./types.js";

const MODEL_RANK = ["haiku", "sonnet", "opus", "fable"];

function strongestModel(slices: Slice[]): string {
  let best = -1;
  for (const s of slices) {
    const rank = MODEL_RANK.indexOf((s.model ?? "").trim().toLowerCase());
    if (rank > best) best = rank;
  }
  return best === -1 ? "none" : MODEL_RANK[best]!;
}

const MAX_EXACT_EPICS = 16;

/** Largest set of epics with pairwise non-overlapping paths; ties go to more ready slices, then table order. */
function chooseRunTogether(candidates: EpicStatus[]): string[] {
  const n = candidates.length;
  const overlaps = (a: EpicStatus, b: EpicStatus) => domainsOverlap(a.owns, b.owns);
  if (n > MAX_EXACT_EPICS) {
    const chosen: EpicStatus[] = [];
    for (const e of candidates) if (!chosen.some((c) => overlaps(c, e))) chosen.push(e);
    return chosen.map((e) => e.id);
  }
  const clash = candidates.map((a) => candidates.map((b) => a !== b && overlaps(a, b)));
  let best: number[] = [];
  let bestReady = 0;
  for (let mask = 1; mask < 1 << n; mask++) {
    const picked: number[] = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) picked.push(i);
    if (picked.length < best.length) continue;
    if (picked.some((i, k) => picked.slice(k + 1).some((j) => clash[i]![j]))) continue;
    const readyCount = picked.reduce((sum, i) => sum + candidates[i]!.ready.length, 0);
    // Masks do not ascend in lexicographic order of their index lists, so a full tie compares the lists explicitly.
    const better =
      picked.length > best.length ||
      readyCount > bestReady ||
      (readyCount === bestReady && lexSmaller(picked, best));
    if (better) {
      best = picked;
      bestReady = readyCount;
    }
  }
  return best.map((i) => candidates[i]!.id);
}

function lexSmaller(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]!;
  return false;
}

/** Each blocked-by cycle among open slices, once, written from its smallest id. */
function findCycles(open: Slice[]): string[] {
  const byId = new Map(open.map((s) => [s.id, s]));
  const state = new Map<string, "active" | "done">();
  const seen = new Set<string>();
  const found: string[] = [];
  const visit = (id: string, path: string[]): void => {
    state.set(id, "active");
    path.push(id);
    for (const next of [...(byId.get(id)?.blockedBy ?? [])].sort()) {
      if (!byId.has(next)) continue;
      if (state.get(next) === "active") {
        const loop = path.slice(path.indexOf(next));
        const start = loop.indexOf([...loop].sort()[0]!);
        const ring = [...loop.slice(start), ...loop.slice(0, start)];
        const text = [...ring, ring[0]!].join(" → ");
        if (!seen.has(text)) {
          seen.add(text);
          found.push(`blocked-by cycle: ${text}`);
        }
      } else if (!state.has(next)) visit(next, path);
    }
    path.pop();
    state.set(id, "done");
  };
  for (const id of [...byId.keys()].sort()) if (!state.has(id)) visit(id, []);
  return found;
}

export function buildStatus(set: SliceSet, domains: Domain[], mismatches: string[] = []): StatusJson {
  const doneIds = new Set(set.done.map((s) => s.id));
  const openIds = new Set(set.open.map((s) => s.id));
  const missing: string[] = [];
  const isReady = (s: Slice): boolean => s.status === "todo" && s.blockedBy.every((id) => doneIds.has(id));

  for (const s of set.open) {
    for (const id of s.blockedBy) {
      if (!doneIds.has(id) && !openIds.has(id)) missing.push(`${s.id} is blocked by ${id}, which does not exist`);
    }
  }

  missing.push(...findCycles(set.open));
  if (domains.length > 0) {
    const known = new Set(domains.map((d) => d.id));
    for (const s of set.open) {
      if (s.epic !== undefined && !known.has(s.epic)) missing.push(`${s.id}: epic ${s.epic} is not in ai/swarm/domain-map.md`);
    }
  }

  const counts: Record<SliceStatus, number> = { backlog: 0, todo: 0, "in-progress": 0, testing: 0, blocked: 0, done: 0 };
  for (const s of set.open) counts[s.status] += 1;
  counts.done = set.done.length;

  const ready = set.open.filter(isReady);
  const ids = (list: Slice[]) => list.map((s) => s.id);
  const domainIds = new Set(domains.map((d) => d.id));

  const epics: EpicStatus[] = domains.map((d) => {
    const mine = set.open.filter((s) => s.epic === d.id);
    const myReady = mine.filter(isReady);
    const withStatus = (status: SliceStatus) => mine.filter((s) => s.status === status);
    const todo = withStatus("todo");
    const inProgress = withStatus("in-progress");
    const testing = withStatus("testing");
    const blocked = withStatus("blocked");
    let state: EpicState;
    if (mine.length === 0) state = "complete";
    else if (blocked.length > 0) state = "blocked";
    else if (todo.length === 0 && inProgress.length === 0 && testing.length > 0) state = "testing-ready";
    else if (myReady.length > 0) state = "ready";
    else if (mine.every((s) => s.status === "backlog")) state = "idle";
    else state = "waiting";
    return {
      id: d.id,
      name: d.name,
      owns: d.owns,
      state,
      ready: ids(myReady),
      inProgress: ids(inProgress),
      testing: ids(testing),
      blocked: ids(blocked),
      waiting: ids(todo.filter((s) => !isReady(s))),
      model: strongestModel(myReady),
    };
  });

  const isUnowned = (s: Slice) => s.epic === undefined || !domainIds.has(s.epic);

  const noPaths: string[] = [];
  const candidates: EpicStatus[] = [];
  for (const e of epics) {
    if (e.ready.length === 0) continue;
    if (e.owns.length === 0) {
      noPaths.push(`${e.id} has ready slices but owns no paths in ai/swarm/domain-map.md`);
      continue;
    }
    candidates.push(e);
  }
  const runTogether = chooseRunTogether(candidates);

  const models: Record<string, string> = {};
  for (const s of ready) if (s.model !== undefined && s.model.trim() !== "") models[s.id] = s.model.trim();

  const status: Omit<StatusJson, "digest"> = {
    version: 2,
    counts,
    ready: ids(ready),
    inProgress: set.open.filter((s) => s.status === "in-progress").map((s) => ({ id: s.id, agent: s.agent ?? null })),
    blocked: set.open.filter((s) => s.status === "blocked").map((s) => ({ id: s.id, blocker: s.blocker ?? "" })),
    epics,
    unowned: {
      ready: ids(ready.filter(isUnowned)),
      testing: ids(set.open.filter((s) => s.status === "testing" && isUnowned(s))),
    },
    runTogether,
    models,
    problems: [...set.problems, ...missing, ...noPaths, ...mismatches],
  };
  return { ...status, digest: statusDigest(status) };
}
