/** The CLAUDE.md sections meto 0.x wrote, which the plugin now covers. `migrate` lists them; it never edits CLAUDE.md. */

/** Headings of the 0.x CLAUDE.md templates, all versions. */
const OLD_HEADINGS: readonly string[] = [
  "Read First",
  "Agents",
  "Agent Teams",
  "Daily Workflow",
  "Quick Reference",
  "The Board",
  "Board",
  "[slice-NNN] -- Title",
  "Task Definition Format",
  "Task format",
  "Model routing",
  "Context Management",
  "Workflow Rules",
  "Workflow",
  "Getting Started",
  "NEVER DO — @meto-developer",
  "Session Start — Swarm Mode",
  "Handoff and memory",
  "Buildrack — Project Tracking",
].map((h) => h.toLowerCase());

/** Matched as a prefix: the heading names the mod's folder after it. */
const METO_MOD = "meto mod";

/**
 * The `##` and `###` headings whose text is a 0.x heading (case-insensitive,
 * trimmed) or starts with `meto mod`, as written.
 */
export function redundantHeadings(md: string): string[] {
  const found: string[] = [];
  for (const raw of md.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const m = /^#{2,3}\s+(.*)$/.exec(raw.trimEnd());
    if (!m) continue;
    const text = m[1].trim().toLowerCase();
    if (OLD_HEADINGS.includes(text) || text.startsWith(METO_MOD)) found.push(raw.trimEnd());
  }
  return found;
}
