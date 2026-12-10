import { describe, it, expect } from "vitest";
import {
  buildSettings,
  SettingsParseError,
} from "../../src/cli/scaffold/claude-settings.js";
import {
  METO_MARKETPLACE,
  METO_PLUGIN,
  METO_REPO,
  METO_PLUGIN_ID,
  INSTALL_COMMANDS,
} from "../../src/cli/plugin-ref.js";

const MARKETPLACE = {
  source: { source: "github", repo: "iLomer/Metho_agentic" },
  autoUpdate: true,
};

describe("plugin-ref", () => {
  it("holds the exact plugin reference", () => {
    expect(METO_MARKETPLACE).toBe("meto");
    expect(METO_PLUGIN).toBe("meto");
    expect(METO_REPO).toBe("iLomer/Metho_agentic");
    expect(METO_PLUGIN_ID).toBe("meto@meto");
    expect(INSTALL_COMMANDS).toEqual([
      "claude plugin marketplace add iLomer/Metho_agentic",
      "claude plugin install meto@meto --scope project",
    ]);
  });
});

describe("buildSettings", () => {
  it("builds fresh settings that enable the plugin", () => {
    const s = JSON.parse(buildSettings("nodejs-cli"));
    expect(s.permissions.allow).toContain("Bash(npm run *)");
    expect(s.enabledPlugins).toEqual({ "meto@meto": true });
    expect(s.extraKnownMarketplaces.meto).toEqual(MARKETPLACE);
    expect(s).not.toHaveProperty("env");
    expect(s).not.toHaveProperty("hooks");
  });

  it("ends with a newline", () => {
    expect(buildSettings("go").endsWith("}\n")).toBe(true);
  });

  it("treats an empty or whitespace existing string as no settings", () => {
    expect(buildSettings("go", "  \r\n")).toBe(buildSettings("go"));
    expect(buildSettings("go", "")).toBe(buildSettings("go"));
  });

  it("merges into existing settings without removing keys", () => {
    const existing = JSON.stringify({
      permissions: { allow: ["Bash(make *)"], deny: ["Bash(rm -rf *)"] },
      hooks: { Stop: [] },
      env: { FOO: "1" },
      enabledPlugins: { "other@x": true },
    });
    const s = JSON.parse(buildSettings("nodejs-cli", existing));
    expect(s.permissions.allow[0]).toBe("Bash(make *)");
    expect(s.permissions.allow).toContain("Bash(npm run *)");
    expect(new Set(s.permissions.allow).size).toBe(s.permissions.allow.length);
    expect(s.permissions.deny).toEqual(["Bash(rm -rf *)"]);
    expect(s.hooks).toEqual({ Stop: [] });
    expect(s.env).toEqual({ FOO: "1" });
    expect(s.enabledPlugins).toEqual({ "other@x": true, "meto@meto": true });
  });

  it("does not duplicate allows already present", () => {
    const existing = JSON.stringify({ permissions: { allow: ["Read"] } });
    const s = JSON.parse(buildSettings("go", existing));
    expect(s.permissions.allow.filter((a: string) => a === "Read")).toHaveLength(1);
  });

  it("allows the meto shim in Bash and PowerShell, once", () => {
    const fresh = JSON.parse(buildSettings("custom"));
    expect(fresh.permissions.allow).toContain("Bash(meto *)");
    expect(fresh.permissions.allow).toContain("PowerShell(meto *)");
    const again = JSON.parse(buildSettings("custom", JSON.stringify(fresh)));
    expect(again.permissions.allow).toEqual(fresh.permissions.allow);
  });

  it("keeps an existing meto marketplace entry", () => {
    const custom = { source: { source: "github", repo: "me/fork" } };
    const existing = JSON.stringify({ extraKnownMarketplaces: { meto: custom } });
    const s = JSON.parse(buildSettings("go", existing));
    expect(s.extraKnownMarketplaces.meto).toEqual(custom);
  });

  it("keeps meto@meto false when the user turned it off", () => {
    const existing = JSON.stringify({ enabledPlugins: { "meto@meto": false } });
    const s = JSON.parse(buildSettings("go", existing));
    expect(s.enabledPlugins["meto@meto"]).toBe(false);
  });

  it("keeps an existing agent teams env entry and never adds one", () => {
    const existing = JSON.stringify({
      env: { CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "1" },
    });
    const s = JSON.parse(buildSettings("go", existing));
    expect(s.env).toEqual({ CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "1" });
    expect(JSON.parse(buildSettings("go"))).not.toHaveProperty("env");
  });

  it("throws SettingsParseError on invalid JSON", () => {
    expect(() => buildSettings("go", "{ not json")).toThrow(SettingsParseError);
  });

  it("merges a file with a byte-order mark", () => {
    const s = JSON.parse(buildSettings("go", "﻿" + JSON.stringify({ model: "opus" })));
    expect(s.model).toBe("opus");
    expect(s.enabledPlugins["meto@meto"]).toBe(true);
  });

  it("throws SettingsParseError naming a key of the wrong type", () => {
    const cases: [unknown, string][] = [
      [{ permissions: [] }, "permissions"],
      [{ permissions: { allow: "x" } }, "permissions.allow"],
      [{ enabledPlugins: [] }, "enabledPlugins"],
      [{ extraKnownMarketplaces: "x" }, "extraKnownMarketplaces"],
    ];
    for (const [bad, key] of cases) {
      expect(() => buildSettings("go", JSON.stringify(bad))).toThrow(new RegExp(`"${key}"`));
    }
  });

  it("returns existing text as it is when nothing needs adding", () => {
    const first = buildSettings("go");
    const reformatted = JSON.stringify(JSON.parse(first), null, 4);
    expect(buildSettings("go", reformatted)).toBe(reformatted);
  });

  it("throws SettingsParseError on JSON that is not an object", () => {
    for (const bad of ["[]", '"x"', "null", "5"]) {
      expect(() => buildSettings("go", bad)).toThrow(SettingsParseError);
    }
  });
});
