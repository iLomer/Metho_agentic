import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { makeEpic, makeStatus, runCook, type Call } from "./cook-harness.js";

const of = (calls: Call[], kind: Call["kind"]) => calls.filter((c) => c.kind === kind);

const done = makeStatus();

const twoEpics = makeStatus({
  ready: ["slice-1", "slice-2", "slice-3"],
  epics: [
    makeEpic({ id: "E3", owns: ["src/billing/"], ready: ["slice-1", "slice-2"], model: "opus" }),
    makeEpic({ id: "E5", owns: ["src/contacts/", "src/cards/"], ready: ["slice-3"] }),
  ],
  runTogether: ["E3", "E5"],
});

describe("/meto:cook", () => {
  it("has the workflow meta", () => {
    const text = readFileSync(fileURLToPath(new URL("../../plugin/workflows/cook.js", import.meta.url)), "utf8");
    expect(text).toMatch(/^export const meta = \{/m);
    expect(text).toMatch(/name: 'cook'/);
  });

  it("round launches runTogether epics in parallel with the epic's model", async () => {
    const { calls } = await runCook({}, { statuses: [twoEpics, done] });
    const epics = of(calls, "epic");
    expect(epics).toHaveLength(2);
    expect(epics[0].batch).not.toBeNull();
    expect(epics[1].batch).toBe(epics[0].batch);
    const [e3, e5] = epics;
    expect(e3.opts).toMatchObject({ agentType: "meto:epic", model: "opus" });
    expect(e3.opts.schema).toMatchObject({ type: "object" });
    expect(e5.opts).not.toHaveProperty("model");
    expect(e3.prompt).toContain("E3");
    expect(e3.prompt).toContain("src/billing/");
    expect(e3.prompt).toContain("slice-1, slice-2");
    expect(e5.prompt).toContain("E5");
    expect(e5.prompt).toContain("src/contacts/");
    expect(e5.prompt).toContain("src/cards/");
    for (const c of epics) expect(c.prompt).toMatch(/JSON reply described in your agent file/);
  });

  it("the reader runs meto status --json on haiku with a schema", async () => {
    const { calls } = await runCook({}, { statuses: [done] });
    expect(calls).toHaveLength(1);
    expect(calls[0].kind).toBe("reader");
    expect(calls[0].prompt).toContain("Use the Bash tool (or the PowerShell tool if there is no Bash tool) to run exactly `meto status --json`");
    expect(calls[0].opts).toMatchObject({ model: "haiku", schema: { type: "object" } });
  });

  it("only the round-1 status prompt asks to run meto board --open", async () => {
    const { calls } = await runCook({}, { statuses: [twoEpics, done] });
    const readers = of(calls, "reader");
    expect(readers.length).toBeGreaterThanOrEqual(2);
    expect(readers[0].prompt).toContain("`meto board --open`");
    expect(readers[1].prompt).not.toContain("meto board");
  });

  it("epic-less ready slices go to the developer one at a time with their model", async () => {
    const status = makeStatus({
      ...twoEpics,
      ready: [...twoEpics.ready, "slice-7", "slice-9"],
      unowned: { ready: ["slice-7", "slice-9"], testing: [] },
      models: { "slice-9": "haiku" },
    });
    const { calls } = await runCook({}, { statuses: [status, done] });
    const devs = of(calls, "developer");
    expect(devs).toHaveLength(2);
    const lastEpic = calls.lastIndexOf(of(calls, "epic")[1]);
    expect(calls.indexOf(devs[0])).toBeGreaterThan(lastEpic);
    for (const d of devs) {
      expect(d.batch).toBeNull();
      expect(d.concurrent).toBe(0);
      expect(d.opts.agentType).toBe("meto:developer");
      expect(d.opts.schema).toMatchObject({ type: "object" });
      expect(d.prompt).toMatch(/JSON reply described in your agent file/);
    }
    expect(devs[0].prompt).toContain("slice-7");
    expect(devs[0].opts).not.toHaveProperty("model");
    expect(devs[1].prompt).toContain("slice-9");
    expect(devs[1].opts.model).toBe("haiku");
  });

  it("testing slices go to the tester per epic, then unowned", async () => {
    const status = makeStatus({
      ready: ["slice-1"],
      epics: [
        makeEpic({ id: "E1", owns: ["src/a/"], ready: ["slice-1"], testing: ["slice-2", "slice-3"] }),
        makeEpic({ id: "E2", owns: ["src/b/"], testing: ["slice-4"] }),
      ],
      unowned: { ready: [], testing: ["slice-5"] },
      runTogether: ["E1"],
    });
    const { calls } = await runCook({}, { statuses: [status, done] });
    const testers = of(calls, "tester");
    expect(testers).toHaveLength(3);
    expect(calls.indexOf(testers[0])).toBeGreaterThan(calls.indexOf(of(calls, "epic")[0]));
    expect(testers[0].prompt).toContain("slice-2, slice-3");
    expect(testers[1].prompt).toContain("slice-4");
    expect(testers[2].prompt).toContain("slice-5");
    for (const t of testers) {
      expect(t.batch).toBeNull();
      expect(t.concurrent).toBe(0);
      expect(t.opts).toMatchObject({ agentType: "meto:tester", schema: { type: "object" } });
      expect(t.prompt).toMatch(/JSON reply described in your agent file/);
    }
  });

  it("records what was built and tested", async () => {
    const status = makeStatus({
      ready: ["slice-1"],
      epics: [makeEpic({ id: "E1", owns: ["src/a/"], ready: ["slice-1"], testing: ["slice-2"] })],
      runTogether: ["E1"],
    });
    const { result } = await runCook({}, {
      statuses: [status, done],
      epic: () => ({ slices: [{ id: "slice-1", status: "testing" }], filesChanged: ["src/a/x.ts"], blocker: "none", followUps: ["add an index"] }),
      tester: () => ({ passed: ["slice-2"], failed: [], followUps: ["slice-2: empty input"] }),
    });
    expect(result.rounds).toBe(1);
    expect(result.built).toEqual([{ who: "meto:epic (E1)", slices: [{ id: "slice-1", status: "testing" }], blocker: "none" }]);
    expect(result.tested).toEqual([{ who: "meto:tester (E1)", passed: ["slice-2"], failed: [] }]);
    expect(result.followUps).toEqual(["add an index", "slice-2: empty input"]);
    expect(result.outsideDomain).toEqual([]);
    expect(result.problems).toEqual([]);
  });

  it("stops when nothing can run", async () => {
    const status = makeStatus({ blocked: [{ id: "slice-4", blocker: "needs a decision" }] });
    const { result, calls } = await runCook({}, { statuses: [status] });
    expect(calls.map((c) => c.kind)).toEqual(["reader"]);
    expect(result.stopped).toBe("nothing left to build or test");
    expect(result.rounds).toBe(0);
    expect(result.blocked).toEqual([{ id: "slice-4", blocker: "needs a decision" }]);
  });

  it("stops without progress", async () => {
    const { result, calls } = await runCook({}, { statuses: [twoEpics, twoEpics, done] });
    expect(of(calls, "reader")).toHaveLength(2);
    expect(of(calls, "epic")).toHaveLength(2);
    expect(result.stopped).toBe("no progress: slice-1, slice-2, slice-3");
    expect(result.rounds).toBe(1);
  });

  it("progress in testing alone is progress", async () => {
    const moved = makeStatus({
      ...twoEpics,
      ready: ["slice-1", "slice-2"],
      epics: [twoEpics.epics[0], makeEpic({ id: "E5", owns: ["src/contacts/"], testing: ["slice-3"] })],
      runTogether: ["E3"],
    });
    const { result, calls } = await runCook({}, { statuses: [twoEpics, moved, done] });
    expect(of(calls, "reader")).toHaveLength(3);
    expect(result.stopped).toBe("nothing left to build or test");
  });

  it("dryRun launches no builder", async () => {
    const status = makeStatus({
      ...twoEpics,
      unowned: { ready: ["slice-7"], testing: ["slice-8"] },
      models: { "slice-7": "haiku" },
    });
    const { result, calls } = await runCook({ dryRun: true }, { statuses: [status] });
    expect(calls.map((c) => c.kind)).toEqual(["reader"]);
    expect(result.stopped).toBe("dry run");
    expect(result.rounds).toBe(0);
    expect(result.wouldRun).toEqual({
      epics: [
        { epic: "E3", model: "opus", slices: ["slice-1", "slice-2"] },
        { epic: "E5", model: null, slices: ["slice-3"] },
      ],
      developer: [{ slice: "slice-7", model: "haiku" }],
      tester: [{ who: "unowned", slices: ["slice-8"] }],
    });
  });
});
