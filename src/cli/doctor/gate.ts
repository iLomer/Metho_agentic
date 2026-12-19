import { gateFix, missingDod, readGate } from "../gate-advice.js";
import { DOD_PATH } from "../gate-checks.js";
import { readScripts } from "../package-scripts.js";
import { runsTests, scriptCall, splitCommand } from "./commands.js";
import type { Finding } from "./finding.js";

const ALLOWS_NO_TESTS = /--pass-?with-?no-?tests/i;
const NPM_PLACEHOLDER = /no test specified/;
const IGNORES_FAILURE = /\|\|\s*(true|:|exit 0)\s*$/;

interface Reading {
  tests: boolean;
  /** The command and every script text it leads to. */
  texts: string[];
  missing: string[];
}

/** Follows a command through the package scripts it calls; `seen` stops scripts that call each other. */
function follow(command: string, scripts: Record<string, string> | undefined, reading: Reading, seen: Set<string>): void {
  reading.texts.push(command);
  for (const { part, here } of splitCommand(command)) {
    if (runsTests(part)) reading.tests = true;
    const call = here && scripts !== undefined ? scriptCall(part) : undefined;
    if (call === undefined || scripts === undefined || seen.has(call.name)) continue;
    seen.add(call.name);
    const script = scripts[call.name];
    if (script !== undefined) follow(script, scripts, reading, seen);
    else if (call.certain) reading.missing.push(call.name);
  }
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
  if (texts.some((t) => IGNORES_FAILURE.test(t))) {
    return {
      problem: `\`${command}\` ignores its own failure ("|| true").`,
      means: "the gate stays green when this check fails.",
      fix: 'remove the "|| true" part.',
    };
  }
  return undefined;
}

/** Whether the Gate exists, runs tests, and can fail. */
export async function checkGate(root: string): Promise<Finding[]> {
  const commands = await readGate(root);
  const means = "meto has no checks to run, so the tester cannot pass any slice.";
  if (commands === undefined) return [{ problem: `${DOD_PATH} is missing.`, means, fix: missingDod() }];
  if (commands.length === 0) return [{ problem: `${DOD_PATH} has no Gate section.`, means, fix: await gateFix(root) }];

  const scripts = await readScripts(root);
  const findings: Finding[] = [];
  let tests = false;
  for (const command of commands) {
    const reading: Reading = { tests: false, texts: [], missing: [] };
    follow(command, scripts, reading, new Set());
    tests ||= reading.tests;
    const finding = checkCommand(command, reading);
    if (finding) findings.push(finding);
  }
  if (!tests) {
    findings.unshift({
      problem: "The Gate runs no tests.",
      means: "a slice can pass even when it breaks something that used to work.",
      fix: `add the project's test command to the Gate in ${DOD_PATH}. With no tests yet, make adding a test runner and a first test the first slice.`,
    });
  }
  return findings;
}
