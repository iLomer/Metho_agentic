import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { migrateSettings } from "../../../src/cli/migrate/settings.js";
import { addMetoPlugin } from "../../../src/cli/scaffold/claude-settings.js";

const FIXTURE = readFileSync(join(__dirname, "../../fixtures/meto-0x/.claude/settings.json"), "utf8");
const HANDOFF: string = JSON.parse(FIXTURE).hooks.SessionStart[0].hooks[0].command;
const PRECOMPACT: string = JSON.parse(FIXTURE).hooks.PreCompact[0].hooks[0].command;

/** A 0.x template settings.json (f199e32 is 0.25.0), when this clone has that commit. */
function oldTemplate(rev = "f199e32"): any {
  try {
    const text = execFileSync("git", ["show", `${rev}:templates/.claude/settings.json`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
const OLD = oldTemplate();

function commands(settings: Record<string, any>): string[] {
  return Object.values(settings.hooks ?? {}).flatMap((groups: any) =>
    groups.flatMap((g: any) => g.hooks.map((h: any) => h.command)),
  );
}

const FIRST = { firstMigrate: true };
const RERUN = { firstMigrate: false };

describe("migrateSettings", () => {
  const { content, changes } = migrateSettings(FIXTURE, FIRST);
  const s = JSON.parse(content);

  it.skipIf(OLD === undefined)("the fixture holds the two 0.x template commands byte for byte", () => {
    expect(HANDOFF).toBe(OLD.hooks.SessionStart[0].hooks[0].command);
    expect(PRECOMPACT).toBe(OLD.hooks.PreCompact[0].hooks[0].command);
  });

  it("removes exactly the two 0.x hook commands and keeps the user's hooks and model", () => {
    expect(commands(s)).toEqual(["echo hi", 'npx prettier --write "$CLAUDE_FILE_PATHS"']);
    expect(s.hooks.SessionStart).toEqual([{ matcher: "startup", hooks: [{ type: "command", command: "echo hi" }] }]);
    expect(s.model).toBe("sonnet");
    expect(s.permissions).toEqual({ allow: ["Read", "Bash(npm run *)", "Bash(meto *)", "PowerShell(meto *)"] });
  });

  it("drops env and hook-event arrays that end up empty", () => {
    expect(s).not.toHaveProperty("env");
    expect(s.hooks).not.toHaveProperty("PreCompact");
    expect(Object.keys(s.hooks)).toEqual(["SessionStart", "PostToolUse"]);
  });

  it("adds the plugin and the marketplace", () => {
    expect(s.enabledPlugins).toEqual({ "meto@meto": true });
    expect(s.extraKnownMarketplaces.meto).toEqual({
      source: { source: "github", repo: "iLomer/Metho_agentic" },
      autoUpdate: true,
    });
  });

  it("says what it changed", () => {
    expect(changes).toContain("removed CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS (it kept idle teammates alive)");
    expect(changes).toContain('added permissions.allow "Bash(meto *)"');
    expect(changes).toContain('added permissions.allow "PowerShell(meto *)"');
    expect(changes).toHaveLength(7);
  });

  it("is idempotent", () => {
    const again = migrateSettings(content, FIRST);
    expect(again.content).toBe(content);
    expect(again.changes).toEqual([]);
  });

  it("creates permissions when there are none, and never duplicates the shim entries", () => {
    const r = migrateSettings("{}", FIRST);
    expect(JSON.parse(r.content).permissions).toEqual({ allow: ["Bash(meto *)", "PowerShell(meto *)"] });
    const had = migrateSettings(JSON.stringify({ permissions: { allow: ["PowerShell(meto *)", "Read"], deny: ["x"] } }), FIRST);
    expect(JSON.parse(had.content).permissions).toEqual({
      allow: ["PowerShell(meto *)", "Read", "Bash(meto *)"],
      deny: ["x"],
    });
  });

  it("removes the env key whatever its value and keeps other env keys", () => {
    const r = migrateSettings(JSON.stringify({ env: { CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "0", FOO: "1" } }), FIRST);
    expect(JSON.parse(r.content).env).toEqual({ FOO: "1" });
  });

  it("keeps a user hook that only looks like meto's, and its group", () => {
    const lookalike = HANDOFF.replace("current.md'", "current.md' ");
    const input = {
      hooks: {
        SessionStart: [
          { matcher: "startup", hooks: [{ type: "command", command: HANDOFF }, { type: "command", command: lookalike }] },
        ],
        PreCompact: [{ hooks: [{ type: "command", command: PRECOMPACT + " " }] }],
        Stop: [],
      },
    };
    const out = JSON.parse(migrateSettings(JSON.stringify(input), FIRST).content);
    expect(out.hooks.SessionStart).toEqual([{ matcher: "startup", hooks: [{ type: "command", command: lookalike }] }]);
    expect(out.hooks.PreCompact).toEqual(input.hooks.PreCompact);
    expect(out.hooks.Stop).toEqual([]);
  });

  it("reads a BOM and CRLF", () => {
    const crlf = "\uFEFF" + FIXTURE.replace(/\r?\n/g, "\r\n");
    expect(migrateSettings(crlf, FIRST).content).toBe(content);
  });

  it("keeps a meto plugin the user switched off", () => {
    const r = migrateSettings(JSON.stringify({ enabledPlugins: { "meto@meto": false } }), FIRST);
    expect(JSON.parse(r.content).enabledPlugins).toEqual({ "meto@meto": false });
  });

  it("throws on invalid JSON or a non-object", () => {
    expect(() => migrateSettings("{ nope", FIRST)).toThrow(/not valid JSON/);
    expect(() => migrateSettings("[]", FIRST)).toThrow(/not a JSON object/);
  });
});

describe("migrateSettings on older 0.x templates", () => {
  const older: [string, string][] = [
    ["SessionEnd", "echo '\\n⚠️  Session ending — update your agent MEMORY.md before you go.'"],
    ["PreCompact", "echo 'Context compacting — handoff will be preserved in ai/handoff/current.md'"],
    ["PostCompact", "echo 'Context compacted. Re-read ai/handoff/current.md to restore sprint state.'"],
  ];

  it.each(older)("removes the older %s hook and keeps the user's hook next to it", (event, command) => {
    const input = {
      hooks: {
        [event]: [
          { matcher: "", hooks: [{ type: "command", command }] },
          { matcher: "", hooks: [{ type: "command", command: "echo mine" }] },
        ],
      },
    };
    const r = migrateSettings(JSON.stringify(input), FIRST);
    expect(JSON.parse(r.content).hooks).toEqual({ [event]: [{ matcher: "", hooks: [{ type: "command", command: "echo mine" }] }] });
    expect(r.changes[0]).toMatch(new RegExp(`^removed the older 0\\.x ${event} hook`));
  });

  for (const rev of ["97fdc1d", "dbfe500"]) {
    const template = oldTemplate(rev);
    it.skipIf(template === undefined)(`leaves no meto hook or env from the ${rev} template`, () => {
      const out = JSON.parse(migrateSettings(JSON.stringify(template), FIRST).content);
      expect(out).not.toHaveProperty("hooks");
      expect(out).not.toHaveProperty("env");
    });
    it.skipIf(template === undefined)(`the test strings are the ${rev} template commands byte for byte`, () => {
      for (const [event, groups] of Object.entries(template.hooks) as [string, any][]) {
        expect(older).toContainEqual([event, groups[0].hooks[0].command]);
      }
    });
  }
});

describe("addMetoPlugin", () => {
  it("adds what is missing and names it", () => {
    const s: Record<string, unknown> = {};
    expect(addMetoPlugin(s)).toEqual(['enabledPlugins["meto@meto"]', "extraKnownMarketplaces.meto"]);
    expect(addMetoPlugin(s)).toEqual([]);
  });
});

describe("migrateSettings on a re-run", () => {
  it("adds nothing back when the meto plugin key is already there", () => {
    const { content, changes } = migrateSettings(JSON.stringify({ enabledPlugins: { "meto@meto": true } }), RERUN);
    expect(changes).toEqual([]);
    expect(JSON.parse(content)).toEqual({ enabledPlugins: { "meto@meto": true } });
  });

  it("does not turn the plugin back on when the user turned it off", () => {
    const { content } = migrateSettings(JSON.stringify({ enabledPlugins: { "meto@meto": false } }), RERUN);
    expect(JSON.parse(content).enabledPlugins["meto@meto"]).toBe(false);
    expect(JSON.parse(content).extraKnownMarketplaces).toBeUndefined();
  });

  it("adds no permissions even when the user removed them", () => {
    const { content, changes } = migrateSettings(JSON.stringify({ permissions: { allow: ["Read"] } }), RERUN);
    expect(changes).toEqual([]);
    expect(JSON.parse(content).permissions).toEqual({ allow: ["Read"] });
  });

  it("still removes 0.x hooks", () => {
    const { content, changes } = migrateSettings(
      JSON.stringify({
        enabledPlugins: { "meto@meto": true },
        hooks: { SessionStart: [{ hooks: [{ type: "command", command: HANDOFF }] }] },
      }),
      RERUN,
    );
    expect(changes).toHaveLength(1);
    expect(JSON.parse(content).hooks).toBeUndefined();
    expect(JSON.parse(content).permissions).toBeUndefined();
  });
});

describe("migrateSettings on a first migrate when the plugin key is already there", () => {
  it("first migrate with the plugin key already set adds meto's permissions", () => {
    const { content } = migrateSettings(
      JSON.stringify({ permissions: { allow: ["Bash(git *)"] }, enabledPlugins: { "meto@meto": true } }),
      FIRST,
    );
    const out = JSON.parse(content);
    expect(out.permissions.allow).toEqual(["Bash(git *)", "Bash(meto *)", "PowerShell(meto *)"]);
    expect(out.enabledPlugins["meto@meto"]).toBe(true);
  });

  it("first migrate never turns a disabled plugin back on", () => {
    const { content } = migrateSettings(JSON.stringify({ enabledPlugins: { "meto@meto": false } }), FIRST);
    expect(JSON.parse(content).enabledPlugins["meto@meto"]).toBe(false);
  });
});
