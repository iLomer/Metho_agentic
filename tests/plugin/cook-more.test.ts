import { describe, it, expect } from "vitest";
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
