import { gateFix, missingDod, readGate } from "../gate-advice.js";
import { DOD_PATH } from "../gate-checks.js";
import { readPackage, type Package } from "../package-scripts.js";
import { isCheck, isTestName, runsTests, scriptCall, splitCommand, together, withoutComment, type ScriptCall, type Verdict } from "./commands.js";
import type { Finding } from "./finding.js";

const ALLOWS_NO_TESTS = /--pass-?with-?no-?tests(?!\s*=?\s*false)/i;
const NPM_PLACEHOLDER = /no test specified/;
/** The command ends in one that always succeeds: what stands before it, and what joins them. */
const ALWAYS_SUCCEEDS = /^(.*?)(\|\||;)\s*(true|:|exit 0|(echo|printf)\b[^&|;]*)\s*\)?$/;

type PackageFile = Package | "missing" | "broken";

interface Reading {
  /** The command and every script text it leads to. */
  texts: string[];
  missing: string[];
  /** It calls a package script, so it needs a package.json. */
  needsPackage: boolean;
}

/** Follows a command through the package scripts it calls and says whether it runs tests; `seen` stops loops. */
function follow(command: string, pkg: PackageFile, reading: Reading, seen: ReadonlySet<string>): Verdict {
  reading.texts.push(command);
  const verdicts: Verdict[] = [];
  for (const { part, here } of splitCommand(command)) {
    const call = here ? scriptCall(part) : undefined;
    verdicts.push(call === undefined ? runsTests(part) : followScript(call, part, pkg, reading, seen));
  }
  return together(verdicts);
}

function followScript({ name, certain }: ScriptCall, part: string, pkg: PackageFile, reading: Reading, seen: ReadonlySet<string>): Verdict {
  if (seen.has(name)) return "no";
  if (typeof pkg !== "string" && Object.hasOwn(pkg.scripts, name)) {
    const verdict = follow(pkg.scripts[name], pkg, reading, new Set([...seen, name]));
    // A script named "test" that starts something meto does not know: believe the name.
    return verdict === "unknown" && isTestName(name) ? "yes" : verdict;
  }
  if (!certain) return runsTests(part);
  if (typeof pkg === "string") reading.needsPackage = true;
  else reading.missing.push(name);
  // It can't run. A missing test script is reported as missing, not as "no tests" too.
  return isTestName(name) ? "yes" : "no";
}

/** Whether a check fails without the command failing: `npm test || true`. A clean-up may fail: `rm -rf dist || true`. */
function hidesFailure(text: string): boolean {
  const m = ALWAYS_SUCCEEDS.exec(withoutComment(text));
  if (!m) return false;
  // `a; b || true` hides only b; after a last `;` nothing before it counts.
  const hidden = m[2] === "||" ? m[1].slice(m[1].lastIndexOf(";") + 1) : m[1];
  return splitCommand(hidden).some(({ part }) => isCheck(part));
}

/** The one thing most wrong with a Gate command, if anything. */
function checkCommand(command: string, { texts, missing }: Reading): Finding | undefined {
  if (missing.length > 0 && command.includes("--if-present")) {
    return {
      problem: `\`${command}\` skips itself: package.json has no \`${missing[0]}\` script.`,
      means: "the gate stays green although this check never ran.",
      fix: `add the \`${missing[0]}\` script and remove --if-present. For tests, make that the first slice.`,
    };
  }
  if (missing.length > 0) {
    return {
      problem: `The Gate runs \`${command}\`, but package.json has no such script (\`${missing[0]}\`).`,
      means: "every slice fails its gate at this command.",
      fix: `add a \`${missing[0]}\` script to package.json. For tests, make that the first slice.`,
    };
  }
  if (texts.some((t) => NPM_PLACEHOLDER.test(t))) {
    return {
      problem: `\`${command}\` runs npm's placeholder, not a test.`,
      means: "the project has no tests, and every slice fails its gate at this command.",
      fix: "add a test runner and a first test. Make that the first slice.",
    };
  }
  if (texts.some((t) => ALLOWS_NO_TESTS.test(t))) {
    return {
      problem: `\`${command}\` passes when there are no tests.`,
      means: "a green gate does not prove that anything was tested.",
      fix: `remove the "pass with no tests" option from ${ALLOWS_NO_TESTS.test(command) ? `the Gate in ${DOD_PATH}` : "the script in package.json"}.`,
    };
  }
  if (texts.some(hidesFailure)) {
    return {
      problem: `\`${command}\` ignores its own failure.`,
      means: "the gate stays green when this check fails.",
      fix: 'remove the last part, after "||" or ";".',
    };
  }
  return undefined;
}

/** Scripts are called, but there is no package.json to hold them. */
function packageFinding(pkg: "missing" | "broken", commands: string[]): Finding {
  const gate = `The Gate runs ${commands.map((c) => `\`${c}\``).join(", ")}`;
  const means = "every slice fails its gate at the first of these commands.";
  if (pkg === "broken") return { problem: `${gate}, but package.json is not valid JSON.`, means, fix: "correct package.json, or restore it from git." };
  return {
    problem: `${gate}, but there is no package.json here.`,
    means,
    fix: "in a new project, make setting it up, with a test runner and a first test, the first slice. Otherwise check that this is the project's folder.",
  };
}

/** Whether the Gate exists, runs tests, and can fail. */
export async function checkGate(root: string): Promise<Finding[]> {
  const commands = await readGate(root);
  const means = "meto has no checks to run, so the tester cannot pass any slice.";
  if (commands === undefined) return [{ problem: `${DOD_PATH} is missing.`, means, fix: missingDod() }];
  if (commands.length === 0) return [{ problem: `${DOD_PATH} has no Gate section.`, means, fix: await gateFix(root) }];

  const pkg = await readPackage(root);
  const findings: Finding[] = [];
  const verdicts: Verdict[] = [];
  const unclear: string[] = [];
  const needPackage: string[] = [];
  for (const command of commands) {
    const reading: Reading = { texts: [], missing: [], needsPackage: false };
    const verdict = follow(command, pkg, reading, new Set());
    verdicts.push(verdict);
    if (verdict === "unknown") unclear.push(command);
    if (reading.needsPackage) needPackage.push(command);
    const finding = checkCommand(command, reading);
    if (finding) findings.push(finding);
  }
  if (typeof pkg === "string" && needPackage.length > 0) findings.unshift(packageFinding(pkg, needPackage));
  const tests = together(verdicts);
  // npm's placeholder is reported as such already.
  if (tests === "no" && !findings.some((f) => f.problem.includes("placeholder"))) {
    findings.unshift({
      problem: "The Gate runs no tests.",
      means: "a slice can pass even when it breaks something that used to work.",
      fix: `add the project's test command to the Gate in ${DOD_PATH}. With no tests yet, make adding a test runner and a first test the first slice.`,
    });
  }
  if (tests === "unknown") {
    findings.push({
      note: true,
      problem: `meto can't tell whether the Gate runs tests. It does not know what this does: ${unclear.map((c) => `\`${c}\``).join(", ")}.`,
      means: "if none of it runs the tests, a slice can pass even when it breaks something that used to work.",
      fix: `if the tests are not run there, add the test command to the Gate in ${DOD_PATH}. Otherwise there is nothing to do.`,
    });
  }
  return findings;
}
