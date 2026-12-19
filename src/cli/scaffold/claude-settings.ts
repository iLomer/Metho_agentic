import type { TechStack } from "../types.js";
import { execCommand, scriptCommand, type PackageManager } from "../package-manager.js";
import { METO_MARKETPLACE, METO_PLUGIN_ID, METO_REPO } from "../plugin-ref.js";

/** Named commands only, none that pushes, deletes or runs any package: `meto doctor` flags those. Tests still run what the agents write. */
const UNIVERSAL_ALLOWS: string[] = [
  "Read",
  "Edit",
  "Write",
  "Glob",
  "Grep",
  "Bash(git status *)",
  "Bash(git diff *)",
  "Bash(git log *)",
  "Bash(git show *)",
  "Bash(git ls-files *)",
  "Bash(git rev-parse *)",
  "Bash(git add *)",
  "Bash(git commit *)",
  "Bash(git config user.email)",
  "Bash(git config --get *)",
  "Bash(ls *)",
  "Bash(cat *)",
  "Bash(mkdir *)",
  "Bash(pwd)",
];

/** The shim the plugin puts on PATH; Bash and PowerShell name it separately. */
const METO_ALLOWS: string[] = ["Bash(meto *)", "PowerShell(meto *)"];

const nodeAllows = (manager: PackageManager): string[] =>
  [
    scriptCommand(manager, "test"),
    `${scriptCommand(manager, "test")} *`,
    ...["build", "lint", "typecheck"].map((s) => scriptCommand(manager, s)),
    ...["tsc", "vitest", "jest", "eslint"].map((t) => `${execCommand(manager, t)} *`),
  ].map((command) => `Bash(${command})`);

const PYTHON_ALLOWS: string[] = ["Bash(pytest *)", "Bash(mypy *)", "Bash(ruff *)"];

const GO_ALLOWS: string[] = [
  "Bash(go test *)",
  "Bash(go build *)",
  "Bash(go vet *)",
  "Bash(go fmt *)",
  "Bash(golangci-lint run *)",
];

const FLUTTER_ALLOWS: string[] = [
  "Bash(flutter test *)",
  "Bash(flutter analyze *)",
  "Bash(dart analyze *)",
  "Bash(dart format *)",
];

function getStackSpecificAllows(stack: TechStack, manager: PackageManager): string[] {
  switch (stack) {
    case "nodejs-cli":
    case "nextjs-supabase":
    case "vite-react":
    case "react-native":
      return nodeAllows(manager);
    case "python-fastapi":
      return PYTHON_ALLOWS;
    case "go":
      return GO_ALLOWS;
    case "flutter":
      return FLUTTER_ALLOWS;
    case "custom":
      return [];
  }
}

export class SettingsParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettingsParseError";
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parses settings.json text (a leading byte-order mark is ignored).
 * Throws SettingsParseError when it is not valid JSON or not a JSON object.
 */
export function parseSettings(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^﻿/, ""));
  } catch (err) {
    throw new SettingsParseError(`settings.json is not valid JSON: ${(err as Error).message}`);
  }
  if (!isPlainObject(parsed)) throw new SettingsParseError("settings.json is not a JSON object");
  return parsed;
}

/**
 * Throws SettingsParseError, naming the key, when one of the keys meto adds to
 * has the wrong type. A missing key is fine.
 */
export function checkSettingsShape(settings: Record<string, unknown>): void {
  const wrong = (key: string, type: string): never => {
    throw new SettingsParseError(`settings.json is wrong at "${key}": not ${type}`);
  };
  const { permissions } = settings;
  if (permissions !== undefined) {
    if (!isPlainObject(permissions)) wrong("permissions", "an object");
    else if (permissions.allow !== undefined && !Array.isArray(permissions.allow)) wrong("permissions.allow", "an array");
  }
  for (const key of ["enabledPlugins", "extraKnownMarketplaces"]) {
    if (settings[key] !== undefined && !isPlainObject(settings[key])) wrong(key, "an object");
  }
}

/**
 * Builds `.claude/settings.json` content that enables the meto plugin and
 * carries the stack's permission allowlist. When `existing` is given its keys
 * are kept as they are: keys are added, never removed or changed. When there
 * is nothing to add, `existing` is returned as it is (formatting included).
 * Throws SettingsParseError when `existing` is not a JSON object or has a
 * key meto adds to with the wrong type.
 */
export function buildSettings(stack: TechStack, existing?: string, manager: PackageManager = "npm"): string {
  const hasExisting = existing !== undefined && existing.trim() !== "";
  const base: Record<string, unknown> = hasExisting ? parseSettings(existing) : {};
  if (hasExisting) checkSettingsShape(base);

  const permissions = isPlainObject(base.permissions) ? base.permissions : {};
  const allow = Array.isArray(permissions.allow)
    ? [...(permissions.allow as unknown[])]
    : [];
  let added = false;
  for (const entry of [...UNIVERSAL_ALLOWS, ...getStackSpecificAllows(stack, manager), ...METO_ALLOWS]) {
    if (!allow.includes(entry)) {
      allow.push(entry);
      added = true;
    }
  }

  const settings: Record<string, unknown> = {
    ...base,
    permissions: { ...permissions, allow },
  };
  if (addMetoPlugin(settings).length > 0) added = true;
  if (hasExisting && !added) return existing;
  return JSON.stringify(settings, null, 2) + "\n";
}

/**
 * Adds the `meto` shim to `permissions.allow`, in place, after the user's own
 * entries. Creates `permissions` when there is none. Returns the entries it added.
 */
export function addMetoPermissions(settings: Record<string, unknown>): string[] {
  const permissions = isPlainObject(settings.permissions) ? { ...settings.permissions } : {};
  const allow = Array.isArray(permissions.allow) ? [...(permissions.allow as unknown[])] : [];
  const added = METO_ALLOWS.filter((entry) => !allow.includes(entry));
  allow.push(...added);
  settings.permissions = { ...permissions, allow };
  return added;
}

/**
 * Enables the meto plugin and adds its marketplace, in place. An entry that is
 * already there is kept as it is (a plugin switched off stays off).
 * Returns the keys it added, e.g. `enabledPlugins["meto@meto"]`.
 */
export function addMetoPlugin(settings: Record<string, unknown>): string[] {
  const added: string[] = [];
  const enabledPlugins = isPlainObject(settings.enabledPlugins)
    ? { ...settings.enabledPlugins }
    : {};
  if (!(METO_PLUGIN_ID in enabledPlugins)) {
    enabledPlugins[METO_PLUGIN_ID] = true;
    added.push(`enabledPlugins["${METO_PLUGIN_ID}"]`);
  }
  settings.enabledPlugins = enabledPlugins;

  const marketplaces = isPlainObject(settings.extraKnownMarketplaces)
    ? { ...settings.extraKnownMarketplaces }
    : {};
  if (!(METO_MARKETPLACE in marketplaces)) {
    marketplaces[METO_MARKETPLACE] = {
      source: { source: "github", repo: METO_REPO },
      autoUpdate: true,
    };
    added.push(`extraKnownMarketplaces.${METO_MARKETPLACE}`);
  }
  settings.extraKnownMarketplaces = marketplaces;
  return added;
}
