import { stat } from "node:fs/promises";
import { join } from "node:path";
import { isLegacyProject, VERSION } from "../legacy.js";
import { checkGate } from "./gate.js";
import { checkHandoffs } from "./handoffs.js";
import { checkPermissions } from "./permissions.js";
import { checkUnreviewed } from "./unreviewed.js";
import type { Finding } from "./finding.js";

const RUBRIC_PATH = "ai/rubric/tester-rubric.md";

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function checkRubric(root: string): Promise<Finding[]> {
  if (await exists(join(root, RUBRIC_PATH))) return [];
  return [
    {
      problem: `${RUBRIC_PATH} is missing.`,
      means: "the tester has no score sheet, so slices are not judged the same way each time.",
      fix: `run \`npx meto-cli@${VERSION} init --yes\` in the project folder. It adds missing files and keeps yours; it may add permissions to .claude/settings.json, so look at that change.`,
    },
  ];
}

/** Everything wrong with the project's meto setup. A project without meto 2 gets that one finding only. */
export async function checkProject(root: string): Promise<Finding[]> {
  if (await isLegacyProject(root)) {
    return [
      {
        problem: "This is a meto 0.x project.",
        means: "the tester's gate and the slice files do not exist here yet.",
        fix: `run \`npx meto-cli@${VERSION} migrate --check\` to see what would change, then \`npx meto-cli@${VERSION} migrate\`.`,
      },
    ];
  }
  if (!(await exists(join(root, "ai/slices")))) {
    return [
      {
        problem: "meto is not set up in this folder (there is no ai/slices/).",
        means: "nothing here goes through the tester.",
        fix: `run \`npx meto-cli@${VERSION} init\`. It keeps the files you have.`,
      },
    ];
  }
  return [
    ...(await checkGate(root)),
    ...(await checkRubric(root)),
    ...(await checkHandoffs(root)),
    ...(await checkUnreviewed(root)),
    ...(await checkPermissions(root)),
  ];
}
