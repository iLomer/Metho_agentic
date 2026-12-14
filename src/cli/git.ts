import { execFile } from "node:child_process";
import { resolve } from "node:path";

/**
 * The env git runs with: never prompt for credentials. A BatchMode ssh command
 * is added only when the user has no ssh setup of their own (GIT_SSH_COMMAND,
 * GIT_SSH or the repo's core.sshCommand), since GIT_SSH_COMMAND would override it.
 */
export function gitEnv(base: NodeJS.ProcessEnv = process.env, coreSshCommand?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" };
  if (!base.GIT_SSH_COMMAND && !base.GIT_SSH && !coreSshCommand) env.GIT_SSH_COMMAND = "ssh -o BatchMode=yes";
  return env;
}

/**
 * Executes a git command in the specified directory, never prompting.
 * Resolves with trimmed stdout; rejects on a non-zero exit, or once timeoutMs
 * (default 20s) passes. A timer settles the promise, so a grandchild that keeps
 * the pipes open after the kill cannot leave it pending.
 */
export function runGit(args: string[], cwd: string, timeoutMs = 20_000, env: NodeJS.ProcessEnv = gitEnv()): Promise<string> {
  return new Promise((promiseResolve, promiseReject) => {
    let settled = false;
    const child = execFile("git", args, { cwd, env }, (error, stdout, stderr) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        const message = stderr.trim() || error.message;
        promiseReject(new Error(`git ${args[0]}: ${message}`));
        return;
      }
      promiseResolve(stdout.trim());
    });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      promiseReject(new Error(`git ${args[0]}: timed out after ${timeoutMs} ms`));
    }, timeoutMs);
  });
}

/** The checked-out branch's name; "" outside a git repo or on a detached HEAD. */
export async function currentBranch(root: string): Promise<string> {
  try {
    return await runGit(["symbolic-ref", "--short", "-q", "HEAD"], root);
  } catch {
    return "";
  }
}

/** The repo's common git folder, shared by all its worktrees; undefined outside a git repo. */
export async function gitCommonDir(root: string): Promise<string | undefined> {
  try {
    return resolve(root, await runGit(["rev-parse", "--git-common-dir"], root));
  } catch {
    return undefined;
  }
}
