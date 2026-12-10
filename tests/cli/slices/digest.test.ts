import { describe, expect, it } from "vitest";
import { canonicalJson, statusDigest } from "../../../src/cli/slices/digest.js";
import { loadCookInternals } from "../../plugin/cook-harness.js";
import { buildStatus } from "../../../src/cli/slices/state.js";
import { parseSliceFile } from "../../../src/cli/slices/parse.js";

describe("canonicalJson", () => {
  it("sorts nested keys and keeps array order, with no whitespace", () => {
    expect(canonicalJson({ b: [3, { z: 1, a: null }, "x"], a: { d: true, c: 1.5 } })).toBe(
      '{"a":{"c":1.5,"d":true},"b":[3,{"a":null,"z":1},"x"]}',
    );
  });

  it("gives primitives as JSON.stringify does", () => {
    expect(canonicalJson("a\"b")).toBe('"a\\"b"');
    expect(canonicalJson(null)).toBe("null");
    expect(canonicalJson(7)).toBe("7");
  });
});

describe("statusDigest", () => {
  const status = { version: 2, ready: ["slice-1"], epics: [{ id: "E1", owns: ["src/a/", "src/b/"] }], note: "x — `y`" };

  it("matches a pinned vector", () => {
    expect(statusDigest({ ...status, digest: "ignored" })).toBe("4dc3d7dc");
  });

  it("ignores the digest key", () => {
    expect(statusDigest({ ...status, digest: "whatever" })).toBe(statusDigest(status));
  });

  it("changes when one owns entry is removed", () => {
    const changed = { ...status, epics: [{ id: "E1", owns: ["src/a/"] }] };
    expect(statusDigest(changed)).not.toBe(statusDigest(status));
  });

  it("is 8 lowercase hex chars", () => {
    expect(statusDigest({})).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe("buildStatus digest", () => {
  const parse = (n: number, header: string) =>
    parseSliceFile(`# slice-00${n} — Slice ${n}\n${header}\n`, `ai/slices/slice-00${n}.md`, false).slice;
  const open = [
    parse(1, "**Status:** todo\n**Epic:** E1"),
    parse(2, "**Status:** in-progress\n**Epic:** E1\n**Agent:** meto:epic"),
    parse(3, "**Status:** blocked\n**Epic:** E1\n**Blocker:** needs a decision"),
    parse(4, "**Status:** todo"),
  ];
  const status = buildStatus({ open, done: [], problems: [] }, [
    { id: "E1", name: "One", owns: ["src/one/"], shared: [] },
  ]);

  it("carries the digest of the rest", () => {
    expect(status.digest).toBe(statusDigest(status));
  });

  it("agrees with the copy inside cook.js on non-ASCII text", async () => {
    const { statusDigest: cookDigest } = await loadCookInternals();
    const realistic = { ...status, blocked: [{ id: "slice-9", blocker: "waits for `meto init` — see \"spec\" é中" }] };
    expect(cookDigest(realistic)).toBe(statusDigest(realistic));
    expect(cookDigest(status)).toBe(status.digest);
  });

  it("is covered by the keys of cook.js STATUS_SCHEMA", async () => {
    const { STATUS_SCHEMA } = await loadCookInternals();
    expect([...STATUS_SCHEMA.required].sort()).toEqual(Object.keys(status).sort());
    expect(Object.keys(STATUS_SCHEMA.properties).filter((k) => k !== "error").sort()).toEqual(Object.keys(status).sort());
    const epicSchema = STATUS_SCHEMA.properties.epics.items;
    expect([...epicSchema.required].sort()).toEqual(Object.keys(status.epics[0]!).sort());
    expect(Object.keys(epicSchema.properties).sort()).toEqual(Object.keys(status.epics[0]!).sort());
    const keys = (o: object) => Object.keys(o).sort();
    const props = STATUS_SCHEMA.properties;
    expect(status.inProgress[0]!.agent).toBe("meto:epic");
    expect(status.blocked[0]!.blocker).toBe("needs a decision");
    expect(status.unowned.ready).toEqual(["slice-004"]);
    expect([...props.inProgress.items.required].sort()).toEqual(keys(status.inProgress[0]!));
    expect(keys(props.inProgress.items.properties)).toEqual(keys(status.inProgress[0]!));
    expect([...props.blocked.items.required].sort()).toEqual(keys(status.blocked[0]!));
    expect(keys(props.blocked.items.properties)).toEqual(keys(status.blocked[0]!));
    expect([...props.unowned.required].sort()).toEqual(keys(status.unowned));
    expect(keys(props.unowned.properties)).toEqual(keys(status.unowned));
    expect([...props.counts.required].sort()).toEqual(keys(status.counts));
    expect(keys(props.counts.properties)).toEqual(keys(status.counts));
  });
});
