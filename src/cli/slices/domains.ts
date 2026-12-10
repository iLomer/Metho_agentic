export interface Domain {
  id: string;
  name: string;
  owns: string[];
  shared: string[];
}

/** The text under `heading` up to the next `## ` heading. */
function section(md: string, heading: string): string {
  const start = md.indexOf(heading);
  if (start === -1) return "";
  const rest = md.slice(start + heading.length);
  const end = rest.search(/\r?\n## /);
  return end === -1 ? rest : rest.slice(0, end);
}

/** Splits markdown table rows into trimmed cells, skipping the header divider. */
function tableRows(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim().startsWith("|") && !/^\|\s*-/.test(line.trim()))
    .map((line) =>
      line
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((cell) => cell.trim()),
    );
}

const isPlaceholder = (cell: string) => cell === "" || cell.startsWith("*(") || /^Epic ID$/i.test(cell);

const ticked = (cell: string) => cell.match(/`([^`]+)`/g)?.map((p) => p.slice(1, -1).trim()) ?? [];

/** Owned paths: the backticked ones, else the comma-separated list; `none` is empty. */
function ownedPaths(cell: string): string[] {
  if (isPlaceholder(cell) || /^none\b/i.test(cell)) return [];
  const paths = ticked(cell);
  return (paths.length > 0 ? paths : cell.split(",")).map((p) => p.trim()).filter((p) => p !== "");
}

/** Shared paths: only the backticked entries. */
function sharedPaths(cell: string): string[] {
  return isPlaceholder(cell) ? [] : ticked(cell).filter((p) => p !== "");
}

/** The `## Epic Domains` table of domain-map.md, in table order. */
export function parseDomainMap(md: string): Domain[] {
  const domains: Domain[] = [];
  const text = md.replace(/^\uFEFF/, "");
  for (const [id = "", name = "", owns = "", shared = ""] of tableRows(section(text, "## Epic Domains"))) {
    if (isPlaceholder(id)) continue;
    // The template's example rows (`| E1 | *(name)* | *(paths)* | none |`) are not epics yet.
    if (name.startsWith("*(") && owns.startsWith("*(")) continue;
    domains.push({ id, name, owns: ownedPaths(owns), shared: sharedPaths(shared) });
  }
  return domains;
}

/** Forward slashes, no leading `./`, no trailing glob or slash. */
function normalize(path: string): string {
  return path
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/\*\*?(\/\*+(\.\w+)?)?$/, "")
    .replace(/\/+$/, "");
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A path pattern as a regex: `**` any depth, `*` within one segment. */
function globRegex(pattern: string): RegExp {
  const body = pattern
    .split(/(\*\*|\*)/)
    .map((part) => (part === "**" ? ".*" : part === "*" ? "[^/]*" : escapeRegex(part)))
    .join("");
  return new RegExp(`^${body}(/.*)?$`);
}

/** Whether `path` is `pattern`, lies under it, or matches its glob. */
function matchesPath(pattern: string, path: string): boolean {
  const p = normalize(pattern);
  const f = normalize(path);
  if (p === "") return true;
  if (p.includes("*")) return globRegex(p).test(f);
  return f === p || f.startsWith(`${p}/`);
}

/** True when two owned paths can name the same file. Globs compare by a sample of each. */
export function pathsOverlap(a: string, b: string): boolean {
  const sample = (path: string) => normalize(path).replace(/\*+/g, "x");
  return matchesPath(a, sample(b)) || matchesPath(b, sample(a));
}

/** Whether any path of one domain overlaps any path of the other. */
export function domainsOverlap(a: string[], b: string[]): boolean {
  return a.some((x) => b.some((y) => pathsOverlap(x, y)));
}
