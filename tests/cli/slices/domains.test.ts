import { describe, it, expect } from "vitest";
import { parseDomainMap, pathsOverlap, domainsOverlap } from "../../../src/cli/slices/domains.js";

const HEADER = "## Epic Domains\n\n| Epic ID | Epic Name | Owns | Shared With |\n|---------|-----------|------|-------------|\n";

describe("parseDomainMap", () => {
  it("parses a backticked row", () => {
    const md = HEADER + "| E3 | Share Engine | `modules/hce-share/`, `src/features/share/` | none |\n";
    expect(parseDomainMap(md)).toEqual([
      { id: "E3", name: "Share Engine", owns: ["modules/hce-share/", "src/features/share/"], shared: [] },
    ]);
  });

  it("ignores a leading BOM", () => {
    const md = "\uFEFF" + HEADER + "| E1 | Core | `src/core/` | none |\n";
    expect(parseDomainMap(md).map((d) => d.id)).toEqual(["E1"]);
  });

  it("splits an un-backticked Owns list on commas", () => {
    const md = HEADER + "| E1 | Core | src/core/, src/lib/ | none |\n";
    expect(parseDomainMap(md)[0].owns).toEqual(["src/core/", "src/lib/"]);
  });

  it("skips placeholder rows, header and divider, keeps table order", () => {
    const md =
      HEADER +
      "| E2 | Two | `b/` | none |\n| *(E1)* | *(name)* | *(paths)* | *(shared)* |\n| E1 | One | `a/` | none |\n\n## Other\n| E9 | Nine | `z/` | none |\n";
    expect(parseDomainMap(md).map((d) => d.id)).toEqual(["E2", "E1"]);
  });

  it("skips a row whose name and owns are both placeholders", () => {
    const md =
      HEADER +
      "| E1 | *(name)* | *(paths)* | none |\n| E2 | *(name)* | *(paths)* | none |\n| E3 | Real | *(paths)* | none |\n";
    expect(parseDomainMap(md)).toEqual([{ id: "E3", name: "Real", owns: [], shared: [] }]);
  });

  it("parses CRLF the same", () => {
    const md = (HEADER + "| E3 | Share Engine | `a/` | `package.json` |\n").replace(/\n/g, "\r\n");
    expect(parseDomainMap(md)).toEqual([{ id: "E3", name: "Share Engine", owns: ["a/"], shared: ["package.json"] }]);
  });

  it("keeps only backticked Shared With entries", () => {
    const md = HEADER + "| E1 | A | `a/` | `package.json` |\n| E2 | B | `b/` | E2 |\n";
    const d = parseDomainMap(md);
    expect(d[0].shared).toEqual(["package.json"]);
    expect(d[1].shared).toEqual([]);
  });

  it("returns [] without an Epic Domains section", () => {
    expect(parseDomainMap("# nothing")).toEqual([]);
  });
});

describe("pathsOverlap", () => {
  it("handles directories and globs", () => {
    expect(pathsOverlap("src/a/", "src/a/b.ts")).toBe(true);
    expect(pathsOverlap("src/a/", "src/ab/")).toBe(false);
    expect(pathsOverlap("supabase/migrations/*_e3_*.sql", "supabase/migrations/20261008_e3_x.sql")).toBe(true);
    expect(pathsOverlap("supabase/migrations/*_e3_*.sql", "supabase/migrations/*_e4_*.sql")).toBe(false);
  });
});

describe("domainsOverlap", () => {
  it("is true when any pair overlaps", () => {
    expect(domainsOverlap(["src/a/"], ["x/", "src/a/b.ts"])).toBe(true);
    expect(domainsOverlap(["src/a/"], ["src/b/"])).toBe(false);
    expect(domainsOverlap([], ["src/b/"])).toBe(false);
  });
});
