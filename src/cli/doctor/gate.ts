import { access } from "node:fs/promises";
import { join } from "node:path";
import { gateFix, missingDod, readGate } from "../gate-advice.js";
import { DOD_PATH } from "../gate-checks.js";
import { readPackage, type Package } from "../package-scripts.js";
import { isKnownTool, isTestName, runsTests, scriptCall, splitCommand, together, withoutComment, type ScriptCall, type Verdict } from "./commands.js";
import type { Finding } from "./finding.js";

const ALLOWS_NO_TESTS = /--pass-?with-?no-?tests(?!\s*=?\s*false)/i;
const NPM_PLACEHOLDER = /no test specified/;
/** The last word is a command that always succeeds. */
/** `rm -rf dist || true` hides nothing worth knowing. */
const CLEANS_UP = /^\s*(rm|rimraf|mkdir|del|kill|pkill)\s/;
const IGNORES_FAILURE = /(\|\||;)\s*(true|:|exit 0|(echo|printf)\b[^&|;]*)\s*\)?$/;

/** Where package scripts are looked up. */
interface Project {
  root: string;
  pkg: Package | "missing" | "broken";
}

interface Reading {
  /** The command and every script text it leads to. */
  texts: string[];
  missing: string[];
  /** It calls a package script, so it needs a package.json. */
  needsPackage: boolean;
}

/** Whether a package manager can start this name without a script: a dependency or an installed tool. */
async function isTool({ root, pkg }: Project, name: string): Promise<boolean> {
  if (isKnownTool(name) || (typeof pkg !== "string" && pkg.dependencies.includes(name))) return true;
  try {
    await access(join(root, "node_modules/.bin", name));
    return true;
  } catch {
    return false;
  }
}

/** Follows a command through the package scripts it calls and says whether it runs tests; `seen` stops loops. */
async function follow(command: string, project: Project, reading: Reading, seen: ReadonlySet<string>): Promise<Verdict> {
  reading.texts.push(command);
  const verdicts: Verdict[] = [];
  for (const { part, here } of splitCommand(command)) {
    const call = here ? scriptCall(part) : undefined;
    verdicts.push(call === undefined ? runsTests(part) : await followScript(call, part, project, reading, seen));
  }
  return together(verdicts);
}

async function followScript({ name, maybeTool }: ScriptCall, part: string, project: Project, reading: Reading, seen: ReadonlySet<string>): Promise<Verdict> {
  if (seen.has(name)) return "no";
  const { pkg } = project;
  if (typeof pkg !== "string" && Object.hasOwn(pkg.scripts, name)) {
    const verdict = await follow(pkg.scripts[name], project, reading, new Set([...seen, name]));
    // A script named "test" that starts something meto does not know: believe the name.
    return verdict === "unknown" && isTestName(name) ? "yes" : verdict;
  }
  if (maybeTool && (await isTool(project, name))) return runsTests(part);
  if (typeof pkg === "string") reading.needsPackage = true;
  else reading.missing.push(name);
  return isTestName(name) ? "yes" : "unknown";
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
  if (texts.some((t) => IGNORES_FAILURE.test(withoutComment(t)) && !CLEANS_UP.test(t))) {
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

  const project: Project = { root, pkg: await readPackage(root) };
  const findings: Finding[] = [];
  const verdicts: Verdict[] = [];
  const needPackage: string[] = [];
  for (const command of commands) {
    const reading: Reading = { texts: [], missing: [], needsPackage: false };
    verdicts.push(await follow(command, project, reading, new Set()));
    if (reading.needsPackage) needPackage.push(command);
    const finding = checkCommand(command, reading);
    if (finding) findings.push(finding);
  }
  if (typeof project.pkg === "string" && needPackage.length > 0) findings.unshift(packageFinding(project.pkg, needPackage));
  const tests = together(verdicts);
  // npm's placeholder is reported as such already.
  if (tests !== "yes" && !findings.some((f) => f.problem.includes("placeholder"))) {
    findings.unshift({
      problem: tests === "no" ? "The Gate runs no tests." : "The Gate runs no tests that meto can recognise.",
      means: "a slice can pass even when it breaks something that used to work.",
      fix: `add the project's test command to the Gate in ${DOD_PATH}. With no tests yet, make adding a test runner and a first test the first slice.`,
    });
  }
  return findings;
}
