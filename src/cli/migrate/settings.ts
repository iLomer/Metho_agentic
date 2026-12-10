/** Moves a 0.x `.claude/settings.json` to the plugin. */
import { addMetoPermissions, addMetoPlugin, SettingsParseError } from "../scaffold/claude-settings.js";

/**
 * The hooks 0.x `init` wrote, matched by the full command string: the two of
 * templates/.claude/settings.json at 0.25.0 (f199e32), which the plugin has now,
 * and the three echo reminders of older templates (97fdc1d, dbfe500).
 */
const OLD_HOOKS: readonly { command: string; change: string }[] = [
  {
    command:
      "node -e \"const fs=require('fs'),p=require('path');try{const t=fs.readFileSync(p.join(process.env.CLAUDE_PROJECT_DIR||'.','ai/handoff/current.md'),'utf8');console.log('Handoff from the previous session (ai/handoff/current.md):');console.log(t)}catch{}\"",
    change: "removed the 0.x SessionStart hook that prints ai/handoff/current.md (the plugin has it)",
  },
  {
    command:
      "echo Keep in the summary: the active slice ID and its board column, acceptance criteria not yet met, files changed but not committed, and decisions not yet written to ai/context/decisions.md.",
    change: "removed the 0.x PreCompact hook (the plugin has it)",
  },
  {
    command: "echo '\\n⚠️  Session ending — update your agent MEMORY.md before you go.'",
    change: "removed the older 0.x SessionEnd hook that reminded agents to update MEMORY.md",
  },
  {
    command: "echo 'Context compacting — handoff will be preserved in ai/handoff/current.md'",
    change: "removed the older 0.x PreCompact hook that echoed a handoff reminder (the plugin has its own)",
  },
  {
    command: "echo 'Context compacted. Re-read ai/handoff/current.md to restore sprint state.'",
    change: "removed the older 0.x PostCompact hook that echoed a handoff reminder",
  },
];

const AGENT_TEAMS = "CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** Removes the 0.x hooks; a matcher group or event array left empty by that goes too. */
function removeOldHooks(settings: Json, changes: string[]): void {
  const hooks = settings.hooks;
  if (!isObject(hooks)) return;
  const removed = new Set<string>();
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue;
    const kept = groups.flatMap((group: unknown) => {
      if (!isObject(group) || !Array.isArray(group.hooks)) return [group];
      const left = group.hooks.filter((h: unknown) => {
        const old = isObject(h) ? OLD_HOOKS.find((o) => o.command === h.command) : undefined;
        if (old) removed.add(old.change);
        return !old;
      });
      if (left.length === group.hooks.length) return [group];
      return left.length > 0 ? [{ ...group, hooks: left }] : [];
    });
    if (kept.length === groups.length && kept.every((g, i) => g === groups[i])) continue;
    if (kept.length > 0) hooks[event] = kept;
    else delete hooks[event];
  }
  if (removed.size > 0 && Object.keys(hooks).length === 0) delete settings.hooks;
  changes.push(...OLD_HOOKS.map((o) => o.change).filter((c) => removed.has(c)));
}

/**
 * The migrated settings.json and the list of changes. Keeps permissions, env
 * and the user's own hooks. Only a first migrate adds meto's permissions and
 * plugin keys; a re-run puts nothing back. Throws SettingsParseError when `existing` is not a
 * JSON object.
 */
export function migrateSettings(existing: string, opts: { firstMigrate: boolean }): { content: string; changes: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(existing.replace(/^\uFEFF/, ""));
  } catch (err) {
    throw new SettingsParseError(`settings.json is not valid JSON: ${(err as Error).message}`);
  }
  if (!isObject(parsed)) throw new SettingsParseError("settings.json is not a JSON object");
  const settings = parsed;
  const changes: string[] = [];

  removeOldHooks(settings, changes);

  if (isObject(settings.env) && AGENT_TEAMS in settings.env) {
    delete settings.env[AGENT_TEAMS];
    if (Object.keys(settings.env).length === 0) delete settings.env;
    changes.push(`removed ${AGENT_TEAMS} (it kept idle teammates alive)`);
  }

  // A re-run puts nothing back: the user may have removed it on purpose.
  if (opts.firstMigrate) {
    for (const entry of addMetoPermissions(settings)) changes.push(`added permissions.allow "${entry}"`);
    for (const key of addMetoPlugin(settings)) changes.push(`added ${key}`);
  }

  return { content: JSON.stringify(settings, null, 2) + "\n", changes };
}
