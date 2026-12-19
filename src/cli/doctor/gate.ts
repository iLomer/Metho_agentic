import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DOD_PATH, parseGateCommands, suggestGateSection } from "../gate-checks.js";
import { readScripts, scriptName } from "../package-scripts.js";
import type { Finding } from "./finding.js";

const TEST_WORD = /\b(tests?|vitest|jest|pytest|mocha|ava|playwright|cypress|unittest|rspec|phpunit|ctest)\b/i;
const ALLOWS_NO_TESTS = /--pass-?with-?no-?tests/i;
const NPM_PLACEHOLDER = /no test specified/;

async function readDefinitionOfDone(root: string): Promise<string> {
  try {
    return await readFile(join(root, DOD_PATH), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

const noGate = async (root: string): Promise<Finding> => ({
  problem: `${DOD_PATH} has no Gate section.`,
  means: "meto has no checks to run, so the tester cannot pass any slice.",
  fix: `add this to ${DOD_PATH} and commit it on its own (a slice that edits this file fails its gate):\n\n${await suggestGateSection(root)}`,
});

/** What is wrong with one Gate command, given the package script it runs (if any). */
function checkCommand(command: string, name: string | undefined, script: string | undefined): Finding | undefined {
  if (name !== undefined && script === undefined) {
    return {
      problem: `The Gate runs \`${command}\`, but package.json has no such script.`,
      means: "every slice fails its gate at this command.",
      fix: `add a \`${name}\` script to package.json. For tests, make that the first slice.`,
    };
  }
  if (script !== undefined && NPM_PLACEHOLDER.test(script)) {
    return {
      problem: `The \`${name}\` script in package.json is npm's placeholder.`,
      means: "the project has no tests, and every slice fails its gate at this command.",
      fix: "add a test runner and a first test. Make that the first slice.",
    };
  }
  if (ALLOWS_NO_TESTS.test(command) || (script !== undefined && ALLOWS_NO_TESTS.test(script))) {
    return {
      problem: `\`${command}\` passes when there are no tests.`,
      means: "a green gate does not prove that anything was tested.",
      fix: `remove the "pass with no tests" option${script === undefined ? ` from the Gate in ${DOD_PATH}` : ` from the \`${name}\` script in package.json`}.`,
    };
  }
  return undefined;
}

/** Whether the Gate exists, runs tests, and can fail when there are none. */
export async function checkGate(root: string): Promise<Finding[]> {
  const commands = parseGateCommands(await readDefinitionOfDone(root));
  if (commands.length === 0) return [await noGate(root)];

  const scripts = await readScripts(root);
  const findings: Finding[] = [];
  let tests = false;
  for (const command of commands) {
    const name = scripts === undefined ? undefined : scriptName(command);
    const script = name === undefined ? undefined : scripts?.[name];
    if (TEST_WORD.test(command) || (script !== undefined && TEST_WORD.test(script))) tests = true;
    const finding = checkCommand(command, name, script);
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
