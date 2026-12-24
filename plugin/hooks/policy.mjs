// The `## meto` section of the policy file named by METO_POLICY, shared by meto's hooks.
import { readFileSync } from "node:fs";

/** The `## meto` section of the policy as key/value pairs, read the way the CLI's readPolicy reads it. */
export function policyEntries(md) {
  const entries = new Map();
  const lines = md.replace(/^\uFEFF/, "").split(/\r?\n/);
  const start = lines.findIndex((l) => /^ {0,3}##[ \t]+meto\s*$/i.test(l));
  if (start < 0) return entries;
  for (const line of lines.slice(start + 1)) {
    if (/^ {0,3}#{1,2}(?:[ \t]|$)/.test(line)) break;
    if (line.trim().startsWith("```")) continue;
    const item = line
      .trim()
      .replace(/^([-*]|\d+\.)\s+(\[[ xX]\]\s+)?/, "")
      .replace(/^`(.*)`$/, "$1")
      .trim();
    if (item === "" || item.startsWith("#") || /^<.*>$/.test(item)) continue;
    // As readPolicy: `key: value`, or a bare `key:` with an empty value.
    const found = item.indexOf(": ");
    const sep = found < 0 && item.endsWith(":") ? item.length - 1 : found;
    if (sep < 0) continue;
    entries.set(item.slice(0, sep).trim().toLowerCase(), item.slice(sep + 1).trim().replace(/^`(.*)`$/, "$1"));
  }
  return entries;
}

/** The `## meto` entries of the METO_POLICY file, or null when none is set. Throws when it can't be read. */
export function policySettings() {
  const source = process.env.METO_POLICY;
  return source ? policyEntries(readFileSync(source, "utf8")) : null;
}
