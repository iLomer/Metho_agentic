import { describe, expect, it } from "vitest";
import type { Domain } from "../../../src/cli/slices/domains.js";
import type { SliceSet } from "../../../src/cli/slices/read.js";
import { parseSliceFile } from "../../../src/cli/slices/parse.js";
import { buildStatus } from "../../../src/cli/slices/state.js";
import type { Slice, SliceStatus } from "../../../src/cli/slices/types.js";

function slice(id: string, status: SliceStatus, extra: Partial<Slice> = {}): Slice {
  return {
    id, title: id, status, epic: undefined, size: undefined, model: undefined,
    blockedBy: [], blocker: undefined, spec: undefined, agent: undefined,
    commits: [], history: [], round: 1, budgetRound: 1,
    file: `ai/slices/${id}.md`, ...extra,
  };
}
const dom = (id: string, owns: string[] = [`src/${id}/`]): Domain => ({ id, name: `Name ${id}`, owns, shared: [] });
function set(open: Slice[], done: Slice[] = [], problems: string[] = []): SliceSet {
  return { open, done, problems };
}

describe("buildStatus", () => {
  it("marks todo slices ready when blockers are done, else waiting", () => {
    const s = set(
      [
        slice("slice-001", "todo", { epic: "E1" }),
        slice("slice-002", "todo", { epic: "E1", blockedBy: ["slice-010"] }),
        slice("slice-003", "todo", { epic: "E1", blockedBy: ["slice-004"] }),
        slice("slice-004", "in-progress", { epic: "E1" }),
      ],
      [slice("slice-010", "done")],
    );
    const out = buildStatus(s, [dom("E1")]);
    expect(out.ready).toEqual(["slice-001", "slice-002"]);
    expect(out.epics[0]!.ready).toEqual(["slice-001", "slice-002"]);
    expect(out.epics[0]!.waiting).toEqual(["slice-003"]);
  });

  it("reports a blocker that exists nowhere and keeps the slice out of ready", () => {
    const out = buildStatus(set([slice("slice-007", "todo", { blockedBy: ["slice-999"] })]), []);
    expect(out.problems).toContain("slice-007 is blocked by slice-999, which does not exist");
    expect(out.ready).toEqual([]);
  });

  describe("epic state", () => {
    const state = (open: Slice[]) => buildStatus(set(open), [dom("E1")]).epics[0]!.state;
    it("complete with no open slices", () => expect(state([])).toBe("complete"));
    it("blocked when any slice is blocked", () =>
      expect(state([slice("slice-001", "blocked", { epic: "E1" }), slice("slice-002", "todo", { epic: "E1" })])).toBe("blocked"));
    it("testing-ready with only testing slices", () =>
      expect(state([slice("slice-001", "testing", { epic: "E1" })])).toBe("testing-ready"));
    it("ready when some slice is ready", () =>
      expect(state([slice("slice-001", "todo", { epic: "E1" }), slice("slice-002", "in-progress", { epic: "E1" })])).toBe("ready"));
    it("waiting otherwise", () =>
      expect(state([slice("slice-001", "in-progress", { epic: "E1" })])).toBe("waiting"));
    it("idle with only backlog slices", () =>
      expect(state([slice("slice-001", "backlog", { epic: "E1" }), slice("slice-002", "backlog", { epic: "E1" })])).toBe("idle"));
    it("waiting with backlog and a todo slice that is not ready", () =>
      expect(state([slice("slice-001", "backlog", { epic: "E1" }), slice("slice-002", "todo", { epic: "E1", blockedBy: ["slice-001"] })])).toBe("waiting"));
  });

  it("picks the strongest model among ready slices", () => {
    const out = buildStatus(
      set([
        slice("slice-001", "todo", { epic: "E1", model: "sonnet" }),
        slice("slice-002", "todo", { epic: "E1", model: "Opus" }),
        slice("slice-003", "todo", { epic: "E2" }),
        slice("slice-004", "todo", { epic: "E2", model: "gpt" }),
      ]),
      [dom("E1"), dom("E2")],
    );
    expect(out.epics[0]!.model).toBe("opus");
    expect(out.epics[1]!.model).toBe("none");
  });

  it("lists ready slices without a known epic as unowned", () => {
    const out = buildStatus(
      set([
        slice("slice-001", "todo"),
        slice("slice-002", "todo", { epic: "E9" }),
        slice("slice-003", "todo", { epic: "E1" }),
        slice("slice-004", "testing", { epic: "E9" }),
      ]),
      [dom("E1")],
    );
    expect(out.unowned.ready).toEqual(["slice-001", "slice-002"]);
    expect(out.unowned.testing).toEqual(["slice-004"]);
    expect(out.ready).toEqual(["slice-001", "slice-002", "slice-003"]);
  });

  it("runTogether skips overlapping epics and those owning no paths", () => {
    const domains = [dom("E1", ["src/a/"]), dom("E2", ["src/a/b.ts"]), dom("E3", ["src/c/"]), dom("E4", [])];
    const open = ["E1", "E2", "E3", "E4"].map((e, i) => slice(`slice-00${i + 1}`, "todo", { epic: e }));
    const out = buildStatus(set(open), domains);
    expect(out.runTogether).toEqual(["E1", "E3"]);
    expect(out.problems).toContain("E4 has ready slices but owns no paths in ai/swarm/domain-map.md");
  });

  it("runTogether picks the largest set", () => {
    const domains = [
      dom("E1", ["src/"]),
      dom("E2", ["lib/x/"]),
      dom("E3", ["src/a/"]),
      dom("E5", ["src/b/"]),
      dom("E6", ["src/c/"]),
    ];
    const open = ["E1", "E3", "E5", "E6"].map((e, i) => slice(`slice-00${i + 1}`, "todo", { epic: e }));
    const out = buildStatus(set(open), domains);
    expect(out.runTogether).toEqual(["E3", "E5", "E6"]);
  });

  it("runTogether tie goes to more ready slices", () => {
    const domains = [dom("E1", ["src/a/"]), dom("E2", ["src/a/"]), dom("E3", ["src/c/"])];
    const open = [
      slice("slice-001", "todo", { epic: "E1" }),
      slice("slice-002", "todo", { epic: "E1" }),
      slice("slice-003", "todo", { epic: "E1" }),
      slice("slice-004", "todo", { epic: "E2" }),
      slice("slice-005", "todo", { epic: "E3" }),
    ];
    expect(buildStatus(set(open), domains).runTogether).toEqual(["E1", "E3"]);
  });

  it("runTogether tie on size and ready count goes to table order", () => {
    const domains = [dom("E1", ["src/a/"]), dom("E2", ["src/a/"])];
    const open = [slice("slice-001", "todo", { epic: "E1" }), slice("slice-002", "todo", { epic: "E2" })];
    expect(buildStatus(set(open), domains).runTogether).toEqual(["E1"]);
  });

  it("runTogether full tie keeps the lexicographically smaller index list", () => {
    // E1-E2, E1-E3, E2-E4 and E3-E4 overlap, so {E1,E4} and {E2,E3} are the only maximum sets.
    const domains = [dom("E1", ["src/a/", "src/b/"]), dom("E2", ["src/a/", "src/c/"]), dom("E3", ["src/b/", "src/d/"]), dom("E4", ["src/c/", "src/d/"])];
    const open = domains.map((d, i) => slice(`slice-00${i + 1}`, "todo", { epic: d.id }));
    expect(buildStatus(set(open), domains).runTogether).toEqual(["E1", "E4"]);
  });

  it("runTogether falls back to a greedy pass beyond 16 ready epics", () => {
    const domains = Array.from({ length: 17 }, (_, i) => dom(`E${i + 1}`, i === 0 ? ["src/"] : [`src/e${i + 1}/`]));
    const open = domains.map((d, i) => slice(`slice-${i + 1}`, "todo", { epic: d.id }));
    expect(buildStatus(set(open), domains).runTogether).toEqual(["E1"]);
  });

  it("models lists ready slices with a Model line", () => {
    const out = buildStatus(
      set([
        slice("slice-004", "todo", { model: "haiku" }),
        slice("slice-005", "todo"),
        slice("slice-006", "todo", { epic: "E1", model: "opus" }),
        slice("slice-007", "in-progress", { model: "sonnet" }),
      ]),
      [dom("E1")],
    );
    expect(out.models).toEqual({ "slice-004": "haiku", "slice-006": "opus" });
    expect("slice-005" in out.models).toBe(false);
  });

  it("inProgress agent is null without an Agent line", () => {
    const out = buildStatus(set([slice("slice-001", "in-progress")]), []);
    expect(out.inProgress).toEqual([{ id: "slice-001", agent: null }]);
    expect(JSON.stringify(out, null, 2)).toContain('"agent": null');
  });

  it("counts every status, lists blocked and in-progress", () => {
    const out = buildStatus(
      set(
        [
          slice("slice-001", "in-progress", { agent: "a1" }),
          slice("slice-002", "blocked", { blocker: "waiting on keys" }),
          slice("slice-003", "blocked"),
          slice("slice-004", "backlog"),
        ],
        [slice("slice-005", "done")],
      ),
      [],
    );
    expect(out.version).toBe(2);
    expect(out.counts).toEqual({ backlog: 1, todo: 0, "in-progress": 1, testing: 0, blocked: 2, done: 1 });
    expect(out.inProgress).toEqual([{ id: "slice-001", agent: "a1" }]);
    expect(out.blocked).toEqual([
      { id: "slice-002", blocker: "waiting on keys" },
      { id: "slice-003", blocker: "" },
    ]);
  });

  it("carries SliceSet problems first", () => {
    const out = buildStatus(set([slice("slice-007", "todo", { blockedBy: ["slice-999"] })], [], ["bad file"]), []);
    expect(out.problems[0]).toBe("bad file");
    expect(out.problems).toHaveLength(2);
  });

  it("reports a blocked-by cycle once, and neither slice is ready", () => {
    const open = [
      slice("slice-002", "todo", { blockedBy: ["slice-001"] }),
      slice("slice-001", "todo", { blockedBy: ["slice-002"] }),
    ];
    const out = buildStatus(set(open), []);
    expect(out.problems.filter((p) => p.startsWith("blocked-by cycle"))).toEqual(["blocked-by cycle: slice-001 → slice-002 → slice-001"]);
    expect(out.ready).toEqual([]);
  });

  it("reports a slice that blocks itself", () => {
    const out = buildStatus(set([slice("slice-001", "todo", { blockedBy: ["slice-001"] })]), []);
    expect(out.problems).toContain("blocked-by cycle: slice-001 → slice-001");
  });

  it("reports an epic missing from the domain map, for open slices only and only with a map", () => {
    const open = [slice("slice-003", "todo", { epic: "E9" }), slice("slice-004", "todo", { epic: "E1" }), slice("slice-005", "todo")];
    const out = buildStatus(set(open, [slice("slice-006", "done", { epic: "E8" })]), [dom("E1")]);
    expect(out.problems).toEqual(["slice-003: epic E9 is not in ai/swarm/domain-map.md"]);
    expect(buildStatus(set(open), []).problems).toEqual([]);
  });

  it("a three-cycle entered mid-ring is reported once from its smallest id", () => {
    const open = [
      slice("slice-002", "todo", { blockedBy: ["slice-003"] }),
      slice("slice-003", "todo", { blockedBy: ["slice-001"] }),
      slice("slice-001", "todo", { blockedBy: ["slice-002"] }),
    ];
    const cycles = buildStatus(set(open), []).problems.filter((p) => p.startsWith("blocked-by cycle"));
    expect(cycles).toEqual(["blocked-by cycle: slice-001 → slice-002 → slice-003 → slice-001"]);
  });

  it("an epic-less slice (placeholder epic) is unowned and gets no epic problem", () => {
    const { slice: parsed } = parseSliceFile("# slice-004 — T\n**Status:** todo\n**Epic:** none (shared TextField)\n", "ai/slices/slice-004.md", false);
    const out = buildStatus(set([parsed]), [dom("E1")]);
    expect(out.problems).toEqual([]);
    expect(out.unowned.ready).toEqual(["slice-004"]);
  });
});
