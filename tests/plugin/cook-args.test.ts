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
