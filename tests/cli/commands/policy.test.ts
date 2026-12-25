import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const cli = fileURLToPath(new URL("../../../dist/cli/index.js", import.meta.url));

it.each([["--help"], ["policy", "--help"], ["policy", "-h"]].map((args) => ({ args })))(
  "lists policy for $args",
  ({ args }) => {
    const run = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", timeout: 20_000 });
    if (run.error) throw run.error;
    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/^  policy\s+\S/m);
    if (args.length === 1) for (const c of ["read", "usage"]) expect(run.stdout).toMatch(new RegExp(`^  ${c} `, "m"));
    expect(run.stderr).toBe("");
  },
);

it("dispatches policy with no configured file", () => {
  const env = { ...process.env };
  delete env.METO_POLICY;
  const run = spawnSync(process.execPath, [cli, "policy"], {
    encoding: "utf8",
    env,
    timeout: 20_000,
  });
  if (run.error) throw run.error;
  expect(run.status).toBe(0);
  expect(run.stdout).toBe("No policy: METO_POLICY is not set, so meto works as before.\n");
  expect(run.stderr).toBe("");
});
