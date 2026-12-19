/** What to tell a project whose definition of done has no Gate. */
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { DOD_PATH, parseGateCommands } from "./gate-checks.js";
import { VERSION } from "./legacy.js";
import { detectPackageManager, execCommand, scriptCommand } from "./package-manager.js";
import { readScripts } from "./package-scripts.js";

/** The Gate commands in the project's definition of done: undefined when there is no such file, empty without a Gate. */
export async function readGate(root: string): Promise<string[] | undefined> {
  try {
    return parseGateCommands(await readFile(join(root, DOD_PATH), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** A Gate section for the project, from its package.json. It always asks for tests: a Gate without them proves little. */
export async function suggestGateSection(root: string): Promise<string> {
  const scripts = await readScripts(root);
  if (scripts === undefined) return "## Gate\n<one command per line, each exits 0 when the work is good; include the test command>";
  const manager = await detectPackageManager(root);
  const commands = ["typecheck", "lint", "build"].filter((n) => scripts[n] !== undefined).map((n) => scriptCommand(manager, n));
  if (scripts.typecheck === undefined && (await exists(join(root, "tsconfig.json")))) {
    commands.unshift(execCommand(manager, "tsc --noEmit"));
  }
  return ["## Gate", ...commands, scriptCommand(manager, "test")].join("\n");
}

/** How to add the Gate, with the section to paste. */
export async function gateFix(root: string): Promise<string> {
  const scripts = await readScripts(root);
  const noTests = scripts !== undefined && scripts.test === undefined;
  return [
    `add this to ${DOD_PATH} and commit it on its own (a slice that edits this file fails its gate):`,
    "",
    await suggestGateSection(root),
    ...(noTests ? ["", "There is no test script yet. Make a test runner and a first test the first slice."] : []),
  ].join("\n");
}

/** How to get a definition of done: init writes the whole file, with the stack's Gate. */
export const missingDod = (): string =>
  `run \`npx meto-cli@${VERSION} init\` in the project folder. It writes the file and keeps the ones you have.`;

/** The note for a project without a Gate; undefined when it has one. */
export async function missingGateNote(root: string): Promise<string | undefined> {
  const commands = await readGate(root);
  if (commands === undefined) return `${DOD_PATH} is missing, so the tester cannot pass any slice. To fix it, ${missingDod()}`;
  if (commands.length > 0) return undefined;
  return `${DOD_PATH} has no Gate section, so the tester cannot pass any slice. To fix it, ${await gateFix(root)}`;
}
