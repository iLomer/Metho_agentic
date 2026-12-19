export const METO_MARKETPLACE = "meto";
export const METO_PLUGIN = "meto";
export const METO_REPO = "iLomer/Metho_agentic";
export const METO_PLUGIN_ID = "meto@meto";

export const INSTALL_COMMANDS: readonly string[] = [
  "claude plugin marketplace add iLomer/Metho_agentic",
  "claude plugin install meto@meto --scope project",
];

/** Printed with the install commands: a session that was open before the install has none of meto's skills or agents. */
export const RESTART_NOTE =
  "Restart Claude Code now: the plugin loads only in a new session. Until then /meto:cook fails. Do not build slices by hand instead: that skips the tester.";
