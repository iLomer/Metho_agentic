type Placeholder = "task" | "files" | "chore" | "project";
type Values = Record<Placeholder, string>;

const PLACEHOLDER = /\{(task|files|chore|project)\}/g;
// Match quoted text first so brackets inside quotes stay literal.
const OPTIONAL_PART = /"[^"]*"|\[([^"\]]*(?:"[^"]*"[^"\]]*)*)\]/g;
const ARGUMENT = /(?:[^\s"]+|"[^"]*")+/g;

export function fillReaderTemplate(template: string, values: Values): string[] {
  const included = template.replace(OPTIONAL_PART, (part, optional: string | undefined) => {
    if (optional === undefined) return part;
    const empty = Array.from(optional.matchAll(PLACEHOLDER), ([, name]) => name as Placeholder)
      .some((name) => values[name] === "");
    return empty ? "" : optional;
  });
  return (included.match(ARGUMENT) ?? []).map((argument) =>
    argument.replace(/"/g, "").replace(PLACEHOLDER, (_, name: Placeholder) => values[name]),
  );
}
