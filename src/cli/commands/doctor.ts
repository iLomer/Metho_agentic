import { checkProject } from "../doctor/checks.js";
import type { Finding } from "../doctor/finding.js";
import { findProjectRoot } from "../project-root.js";

/** Later lines of a fix are text to paste: they keep their own indentation, under the finding's. */
const indent = (text: string): string => text.replace(/\n(?=[^\n])/g, "\n   ");

function formatFindings(findings: Finding[]): string {
  const count = `${findings.length} problem${findings.length === 1 ? "" : "s"}`;
  const items = findings.map((f, i) => `${i + 1}. ${f.problem}\n   What it means: ${f.means}\n   Fix: ${indent(f.fix)}`);
  return [`meto doctor: ${count}`, ...items].join("\n\n");
}

/** `meto-cli doctor`: whether the project's work really gets tested. Reads only. Exits 1 when something is wrong. */
export async function runDoctor(args: string[], cwd: string): Promise<number> {
  if (args.length > 0) {
    process.stderr.write(`unknown option: ${args[0]}\n`);
    return 1;
  }
  const findings = await checkProject(await findProjectRoot(cwd));
  if (findings.length === 0) {
    process.stdout.write("meto doctor: no problems found.\n");
    return 0;
  }
  process.stdout.write(formatFindings(findings) + "\n");
  return 1;
}
