import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { broadRule, checkPermissions } from "../../src/cli/doctor/permissions.js";

describe("broadRule", () => {
  for (const rule of [
    "Bash", "Bash(*)", "PowerShell", "PowerShell(*)",
    "Bash(git *)", "Bash(git:*)", "PowerShell(git *)", "Bash(git*)", "Bash(git push)", "Bash(git push *)", "Bash(git push origin main)", "Bash(git reset *)", "Bash(git clean *)",
    "Bash(rm *)", "Bash(rm -rf *)", "Bash(find *)", "Bash(npx *)", "Bash(npm *)", "Bash(npm run *)", "Bash(npm run:*)", "Bash(pnpm *)", "Bash(yarn *)",
    "Bash(node *)", "Bash(python *)", "Bash(pip *)", "Bash(gh *)", "Bash(vercel *)", "Bash(sudo *)", "Bash(bash *)", "Bash(npm publish)", "Bash(npm publish *)",
    "Bash(rm -rf ./*)", "Bash(rm -r -f .)", "Bash(NODE_ENV=test *)", "Bash(npx prisma migrate reset *)", "Bash(npx prisma db push *)", "Bash(vercel env rm *)", "Bash(npx vercel env *)", "Bash(curl -X POST *)", "Bash(find src *)", "Bash(git -C . push *)", "Bash(git -C app push)", "Bash(deno run *)", "Bash(bun x *)", "Bash(yarn exec *)", "Bash(npm run-script *)", "Bash(py *)", "Bash(vercel env *)",
    "Bash(docker compose exec *)", "Bash(NODE_ENV=test node *)", "Bash(cd app && git push)", "Bash(npm run build && git push)", "Bash(rm -rf .)", "Bash(npx prisma *)", "Bash(kubectl *)", "Bash(terraform *)", "Bash(psql *)",
    "Bash(npx -y *)", "Bash(npx tsx *)", "Bash(npm exec *)", "Bash(node -e *)", "Bash(python -c *)", "Bash(python -m *)", "Bash(bash -c *)", "PowerShell(powershell -Command *)", "Bash(make *)",
    "Bash(git -C *)", "Bash(git checkout *)", "Bash(git restore *)", "Bash(git branch *)", "Bash(git stash *)", "Bash(git p*)", "Bash(g*)",
    "Bash(find . *)", "Bash(rmdir *)", "Bash(/bin/rm *)", "PowerShell(Remove-Item *)", "PowerShell(iex *)", "Bash(mv *)", "Bash(cp *)",
    "Bash(gh pr merge *)", "Bash(gh pr *)", "Bash(vercel --prod *)", "Bash(vercel deploy *)", "Bash(npx supabase db *)", "Bash(supabase db reset *)", "Bash(docker run *)",
    "Bash(npm i *)", "Bash(yarn add *)", "Bash(ssh *)", "Bash(curl -X *)", "Bash(flutter pub *)", "Bash(git reset --hard)", "Bash(git clean -fd)",
  ]) {
    it(`flags ${rule}`, () => expect(broadRule(rule)).toEqual(expect.any(String)));
  }

  for (const rule of [
    "Read", "Edit", "Write", "mcp__x__y", "Bash(meto *)", "Bash(git status *)", "Bash(git add *)", "Bash(git commit *)", "Bash(git config user.email)",
    "Bash(npm test *)", "Bash(npm run build)", "Bash(npm run test:*)", "Bash(npx tsc *)", "Bash(npx vitest *)", "Bash(ls *)", "Bash(node scripts/check.mjs)", "Bash(gh pr view *)",
    "Bash(git checkout -b *)", "Bash(git restore --staged *)", "Bash(node --test *)", "Bash(git push --dry-run *)", "Bash(git branch -a *)", "Bash(git -C app status *)", "Bash(CI=1 npm test *)", "Bash(node --version:*)", "Bash(npm --version *)", "Bash(git config --get *)", "Bash(git branch --list *)", "Bash(git reset --soft HEAD~1)", "Bash(git clean -n)", "Bash(git push --dry-run)", "Bash(npm publish --dry-run)", "Bash(rm -rf dist)", "Bash(python -m pytest *)", "Bash(npm run test*)", "Bash(make test)", "Bash(git stash list)", "Bash(git checkout --help)", "Bash(npx jest *)", "Bash(find . -name x)",
  ]) {
    it(`does not flag ${rule}`, () => expect(broadRule(rule)).toBeUndefined());
  }
});

describe("checkPermissions", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "meto-perm-"));
    await mkdir(join(root, ".claude"));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  const settings = (name: string, allow: unknown): Promise<void> =>
    writeFile(join(root, ".claude", name), JSON.stringify({ permissions: { allow } }));

  it("says nothing with no settings or only narrow rules", async () => {
    expect(await checkPermissions(root)).toEqual([]);
    await settings("settings.json", ["Read", "Bash(git status *)"]);
    expect(await checkPermissions(root)).toEqual([]);
  });

  it("makes one finding per file, naming each broad rule and what it allows", async () => {
    await settings("settings.json", ["Read", "Bash(git *)", "Bash(rm *)"]);
    await settings("settings.local.json", ["Bash(npx *)"]);
    const before = await readFile(join(root, ".claude/settings.json"), "utf8");
    const found = await checkPermissions(root);
    expect(found).toHaveLength(2);
    expect(found[0].problem).toContain(".claude/settings.json");
    expect(found[0].fix).toContain("Bash(git *)");
    expect(found[0].fix).toContain("push");
    expect(found[0].fix).toContain("Bash(rm *)");
    expect(found[0].fix).not.toContain("Read");
    expect(found[1].problem).toContain(".claude/settings.local.json");
    expect(await readFile(join(root, ".claude/settings.json"), "utf8")).toBe(before);
  });

  it("reports a mode that never asks", async () => {
    await writeFile(join(root, ".claude/settings.json"), JSON.stringify({ permissions: { defaultMode: "bypassPermissions" } }));
    const found = await checkPermissions(root);
    expect(found).toHaveLength(1);
    expect(found[0].problem).toContain("never asks");
  });

  it("takes an empty settings file as no settings", async () => {
    await writeFile(join(root, ".claude/settings.json"), "\n");
    expect(await checkPermissions(root)).toEqual([]);
  });

  it("ignores rules that are not text and reports a file it cannot read as JSON", async () => {
    await settings("settings.json", [5, null]);
    await writeFile(join(root, ".claude/settings.local.json"), "{ nope");
    const found = await checkPermissions(root);
    expect(found).toHaveLength(1);
    expect(found[0].problem).toContain(".claude/settings.local.json");
    expect(found[0].problem).toContain("not valid");
  });
});
