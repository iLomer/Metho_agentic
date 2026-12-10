import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);

describe("package.json", () => {
  it("cleans dist before every build", () => {
    expect(pkg.scripts.prebuild).toBe(
      `node -e "require('fs').rmSync('dist',{recursive:true,force:true})"`,
    );
  });
  it("requires Node 20 or newer", () => expect(pkg.engines.node).toBe(">=20"));
  it("describes 2.0, not the 0.x scaffolder", () => {
    expect(pkg.description).toBe(
      "meto: a Claude Code plugin and a small CLI for building software in slices (grill, spec, slices, cook, pr, retro)",
    );
    expect(pkg.keywords).toEqual([
      "meto", "claude-code", "claude-code-plugin", "agents", "slices", "tdd", "cli",
    ]);
  });
});
