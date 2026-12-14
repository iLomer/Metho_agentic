import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { makeEpic, makeStatus, runCook, withDigest, type Call } from "./cook-harness.js";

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

  it("epics filter", async () => {
    const status = makeStatus({ ...twoEpics, unowned: { ready: ["slice-7"], testing: [] } });
    const { calls } = await runCook({ epics: ["E5"] }, { statuses: [status, done] });
    const epics = of(calls, "epic");
    expect(epics).toHaveLength(1);
    expect(epics[0].prompt).toContain("E5");
    expect(of(calls, "developer")).toHaveLength(0);
  });

  it("status failure stops round 1", async () => {
    const { result, calls } = await runCook({}, { statuses: [{ error: "npx failed" }] });
    expect(calls).toHaveLength(1);
    expect(result.stopped).toContain("npx failed");
    expect(result.stopped).toMatch(/^status failed: /);
  });

  it("an unreadable status reply stops round 1", async () => {
    const { result, calls } = await runCook({}, { statuses: ["command not found: meto"] });
    expect(calls).toHaveLength(1);
    expect(result.stopped).toMatch(/^status failed: .*command not found: meto/);
  });

  it("interrupted in-progress slices are listed, not built", async () => {
    const status = makeStatus({
      ...twoEpics,
      inProgress: [{ id: "slice-1", agent: "meto:epic (E3) · started 2026-12-09T14:02" }, { id: "slice-7", agent: null }],
      unowned: { ready: ["slice-7", "slice-8"], testing: [] },
    });
    const { result, calls, logs } = await runCook({}, { statuses: [status, done] });
    expect(result.interrupted).toEqual(["slice-1", "slice-7"]);
    const e3 = of(calls, "epic")[0];
    expect(e3.prompt).toContain("slice-2");
    expect(e3.prompt).not.toContain("slice-1");
    expect(of(calls, "developer").map((c) => c.prompt.includes("slice-7"))).toEqual([false]);
    expect(logs.some((l) => l.includes("slice-1") && l.includes('meto move slice-1 todo --reason "interrupted"'))).toBe(true);
  });

  it("problems are logged and kept in the result", async () => {
    const status = makeStatus({ ...twoEpics, problems: ["ai/slices/slice-9.md: no Status line"] });
    const { result, logs } = await runCook({}, {
      statuses: [status, done],
      epic: (prompt) => {
        if (prompt.includes("E3")) throw new Error("agent crashed");
        return "not json";
      },
    });
    expect(logs.some((l) => l.includes("ai/slices/slice-9.md: no Status line"))).toBe(true);
    expect(result.problems).toContain("ai/slices/slice-9.md: no Status line");
    expect(result.problems).toContain("meto:epic (E3): agent crashed");
    expect(result.problems.some((p: string) => p.startsWith("meto:epic (E5): "))).toBe(true);
    expect(result.built).toEqual([]);
    expect(result.stopped).toBe("nothing left to build or test");
  });

  it("outsideDomain", async () => {
    const status = makeStatus({
      ready: ["slice-1"],
      epics: [makeEpic({ id: "E1", owns: ["src/a/"], ready: ["slice-1"] })],
      runTogether: ["E1"],
    });
    const { result } = await runCook({}, {
      statuses: [status, done],
      epic: () => ({
        slices: [{ id: "slice-1", status: "testing" }],
        filesChanged: ["src/a/x.ts", "ai/slices/slice-1.md", "package.json"],
        blocker: "none",
        followUps: [],
      }),
    });
    expect(result.outsideDomain).toEqual([{ epic: "E1", files: ["package.json"] }]);
  });

  it("maxRounds caps the rounds", async () => {
    const round = (n: number) =>
      makeStatus({
        ready: [`slice-${n}`],
        epics: [makeEpic({ id: "E1", owns: ["src/a/"], ready: [`slice-${n}`] })],
        runTogether: ["E1"],
      });
    const { result, calls } = await runCook({ maxRounds: 2 }, { statuses: [round(1), round(2), round(3)] });
    expect(of(calls, "epic")).toHaveLength(2);
    expect(of(calls, "reader")).toHaveLength(2);
    expect(result.rounds).toBe(2);
    expect(result.stopped).toBe("max rounds reached (2)");
  });

  it("maxRounds defaults to 6", async () => {
    const round = (n: number) =>
      makeStatus({ ready: [`slice-${n}`], unowned: { ready: [`slice-${n}`], testing: [] } });
    const statuses = Array.from({ length: 10 }, (_, i) => round(i + 1));
    const { result } = await runCook(undefined, { statuses });
    expect(result.rounds).toBe(6);
    expect(result.stopped).toBe("max rounds reached (6)");
  });

  it("a status with an empty error field is a status", async () => {
    const { result, calls } = await runCook({}, { statuses: [{ ...twoEpics, error: "" }, done] });
    expect(of(calls, "epic")).toHaveLength(2);
    expect(result.stopped).toBe("nothing left to build or test");
  });

  it("an empty error reply is still a status failure with text", async () => {
    const { result, calls } = await runCook({}, { statuses: [{ error: "" }] });
    expect(calls).toHaveLength(1);
    expect(result.stopped).toMatch(/^status failed: \S/);
  });

  it("a developer and a tester that throw or return null do not abort the round", async () => {
    const status = makeStatus({
      ready: ["slice-7", "slice-8"],
      unowned: { ready: ["slice-7", "slice-8"], testing: ["slice-5"] },
      epics: [makeEpic({ id: "E1", owns: ["src/a/"], testing: ["slice-2"] })],
    });
    const { result, calls } = await runCook({}, {
      statuses: [status, done],
      developer: (prompt) => {
        if (prompt.includes("slice-7")) throw new Error("developer crashed");
        return null;
      },
      tester: (prompt) => {
        if (prompt.includes("slice-2")) return null;
        throw new Error("tester crashed");
      },
    });
    expect(of(calls, "developer")).toHaveLength(2);
    expect(of(calls, "tester")).toHaveLength(2);
    expect(result.problems).toEqual([
      "meto:developer (slice-7): developer crashed",
      "meto:developer (slice-8): no reply",
      "meto:tester (E1): no reply",
      "meto:tester (unowned): tester crashed",
    ]);
    expect(of(calls, "reader")).toHaveLength(2);
    expect(result.stopped).toBe("nothing left to build or test");
  });

  it("the epics filter still reviews unowned testing slices", async () => {
    const status = makeStatus({
      ...twoEpics,
      epics: [...twoEpics.epics, makeEpic({ id: "E7", owns: ["src/z/"], testing: ["slice-6"] })],
      unowned: { ready: ["slice-7"], testing: ["slice-8"] },
    });
    const { calls } = await runCook({ epics: ["E5"] }, { statuses: [status, done] });
    expect(of(calls, "tester").map((c) => c.prompt)).toEqual([expect.stringContaining("slice-8")]);
  });

  it("developer models are lowercased, and an unknown one is left out and logged", async () => {
    const status = makeStatus({
      ready: ["slice-7", "slice-9"],
      unowned: { ready: ["slice-7", "slice-9"], testing: [] },
      models: { "slice-7": "Opus", "slice-9": "gpt-4" },
    });
    const { calls, logs } = await runCook({}, { statuses: [status, done] });
    const [d7, d9] = of(calls, "developer");
    expect(d7.opts.model).toBe("opus");
    expect(d9.opts).not.toHaveProperty("model");
    expect(logs.some((l) => l.includes("slice-9") && l.includes("gpt-4"))).toBe(true);
  });

  it("maxRounds above 20 is capped and logged", async () => {
    const round = (n: number) => makeStatus({ ready: [`slice-${n}`], unowned: { ready: [`slice-${n}`], testing: [] } });
    const statuses = Array.from({ length: 30 }, (_, i) => round(i + 1));
    const { result, logs } = await runCook({ maxRounds: 50 }, { statuses });
    expect(result.rounds).toBe(20);
    expect(result.stopped).toBe("max rounds reached (20)");
    expect(logs.some((l) => l.includes("50") && l.includes("20"))).toBe(true);
  });
});

describe("/meto:cook arguments", () => {
  const withDev = makeStatus({ ...twoEpics, unowned: { ready: ["slice-7"], testing: [] } });
  const changing = (n: number) =>
    makeStatus({ ready: [`slice-${n}`], unowned: { ready: [`slice-${n}`], testing: [] }, epics: twoEpics.epics });
  const many = Array.from({ length: 10 }, (_, i) => changing(i + 1));

  it.each([
    ["a JSON string", '{"dryRun": true}'],
    ["dryRun", "dryRun"],
    ["dry-run", "dry-run"],
    ["--dry-run", "--dry-run"],
  ])("%s sets dryRun", async (_name, args) => {
    const { result, calls } = await runCook(args, { statuses: [withDev] });
    expect(calls.map((c) => c.kind)).toEqual(["reader"]);
    expect(result.stopped).toBe("dry run");
  });

  it.each([
    ["maxRounds=2", "maxRounds=2"],
    ["--max-rounds 2", "--max-rounds 2"],
    ["a JSON string", '{"maxRounds": 2}'],
  ])("%s sets maxRounds", async (_name, args) => {
    const { result } = await runCook(args, { statuses: many });
    expect(result.stopped).toBe("max rounds reached (2)");
  });

  it("an object with every key typed right is accepted", async () => {
    const { result, calls } = await runCook({ dryRun: false, epics: ["E5"], maxRounds: 1 }, { statuses: [withDev] });
    expect(of(calls, "epic").map((c) => c.prompt)).toEqual([expect.stringContaining("epic E5")]);
    expect(result.stopped).toBe("max rounds reached (1)");
  });

  it("other words are epic ids", async () => {
    const { calls } = await runCook("E5 --max-rounds 3", { statuses: [withDev, done] });
    expect(of(calls, "epic").map((c) => c.prompt)).toEqual([expect.stringContaining("epic E5")]);
    expect(of(calls, "developer")).toHaveLength(0);
  });

  it("words combine", async () => {
    const { result } = await runCook("dry-run E3", { statuses: [withDev] });
    expect(result.wouldRun.epics.map((e: { epic: string }) => e.epic)).toEqual(["E3"]);
    expect(result.wouldRun.developer).toEqual([]);
  });

  it.each([
    ["words", "E5 E9 E10"],
    ["an object", { epics: ["E5", "E9", "E10"] }],
  ])("an unknown epic in %s stops before any builder", async (_name, args) => {
    const { result, calls } = await runCook(args, { statuses: [withDev] });
    expect(calls.map((c) => c.kind)).toEqual(["reader"]);
    expect(result.stopped).toBe("unknown epic: E9, E10");
  });

  it.each([
    ["malformed JSON", '{"dryRun": tru', '{"dryRun": tru'],
    ["a zero maxRounds word", "maxRounds=0", "maxRounds=0"],
    ["a --max-rounds without a number", "E5 --max-rounds", "--max-rounds"],
    ["a --max-rounds with a non-number", "--max-rounds many", "--max-rounds many"],
    ["an unknown flag", "--fast", "--fast"],
    ["a negative maxRounds", { maxRounds: -1 }, "maxRounds -1"],
    ["a fractional maxRounds", '{"maxRounds": 1.5}', "maxRounds 1.5"],
    ["a number", 3, "3"],
    ["a string dryRun in JSON", '{"dryRun":"true"}', 'dryRun "true"'],
    ["a numeric dryRun", { dryRun: 1 }, "dryRun 1"],
    ["a null dryRun", { dryRun: null }, "dryRun null"],
    ["a dry_run key", '{"dry_run":true}', "unknown key dry_run"],
    ["a dry-run key", '{"dry-run":true}', "unknown key dry-run"],
    ["several unknown keys", { dryrun: true, rounds: 2, epics: ["E5"] }, "unknown key dryrun, rounds"],
    ["epics as a string", { epics: "E5" }, 'epics "E5"'],
    ["an empty epics list", { epics: [] }, "epics []"],
    ["an empty epics list in JSON", '{"epics":[]}', "epics []"],
    ["an empty epic id", { epics: ["E5", " "] }, 'epics ["E5"," "]'],
    ["a non-string epic id", { epics: ["E5", 3] }, 'epics ["E5",3]'],
    ["a string maxRounds", { maxRounds: "3" }, 'maxRounds "3"'],
  ])("%s stops before any agent call", async (_name, args, shown) => {
    const { result, calls } = await runCook(args, { statuses: [withDev] });
    expect(calls).toEqual([]);
    expect(result.stopped).toBe(`arguments not understood: ${shown}`);
  });

  describe("the relayed status is verified by its digest", () => {
    // What a lossy relay does: every epic loses its `owns`, the digest stays the original one.
    const dropped = { ...twoEpics, epics: twoEpics.epics.map(({ owns: _owns, ...rest }) => rest) };

    it("asks once more, with sonnet, when the first copy does not match", async () => {
      const { calls, logs } = await runCook({}, { statuses: [dropped, twoEpics, done] });
      const readers = of(calls, "reader");
      expect(readers[0]!.opts.model).toBe("haiku");
      expect(readers[1]!.opts.model).toBe("sonnet");
      expect(readers[1]!.prompt).toBe(readers[0]!.prompt);
      expect(readers[0]!.prompt).toContain("including the digest field");
      expect(logs).toContain("meto status: the relayed copy did not match its digest; asking again");
      const epics = of(calls, "epic");
      expect(epics).toHaveLength(2);
      expect(epics.find((c) => c.prompt.includes("epic E3"))!.prompt).toContain("`src/billing/`");
      expect(epics.some((c) => c.prompt.includes("(none listed)"))).toBe(false);
    });

    it("a reply with no digest is a mismatch", async () => {
      const { digest: _digest, ...noDigest } = twoEpics;
      const { calls } = await runCook({}, { statuses: [noDigest, twoEpics, done] });
      expect(of(calls, "reader")[1]!.opts.model).toBe("sonnet");
      expect(of(calls, "epic")).toHaveLength(2);
    });

    it("stops with an error naming the digest after two bad copies, launching nothing", async () => {
      const { result, calls } = await runCook({}, { statuses: [dropped, dropped] });
      expect(of(calls, "reader")).toHaveLength(2);
      expect(calls).toHaveLength(2);
      expect(result.stopped).toMatch(/^status failed: .*did not match its digest twice/);
    });

    it("a second reply that is an error reports its own error", async () => {
      const { result, calls } = await runCook({}, { statuses: [dropped, { error: "npx failed" }] });
      expect(of(calls, "reader")).toHaveLength(2);
      expect(result.stopped).toContain("npx failed");
    });

    it("a second reply with the wrong shape is a digest failure", async () => {
      const { result } = await runCook({}, { statuses: [dropped, "not json at all"] });
      expect(result.stopped).toMatch(/did not match its digest twice/);
    });

    it("a second reply that makes the agent throw is a digest failure", async () => {
      const { result } = await runCook({}, { statuses: [dropped, dropped] }, { throwOn: 2 });
      expect(result.stopped).toMatch(/did not match its digest twice/);
    });

    it("a matching first reply makes exactly one status call per round", async () => {
      const { calls } = await runCook({}, { statuses: [twoEpics, done] });
      expect(of(calls, "reader")).toHaveLength(2);
      expect(of(calls, "reader").every((c) => c.opts.model === "haiku")).toBe(true);
    });
  });
});
