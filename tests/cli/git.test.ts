import { describe, it, expect } from "vitest";
import { gitEnv } from "../../src/cli/git.js";

const BATCH = "ssh -o BatchMode=yes";

describe("gitEnv", () => {
  it("never prompts for credentials", () => {
    const env = gitEnv({ PATH: "/bin" });
    expect(env.PATH).toBe("/bin");
    expect(env.GIT_TERMINAL_PROMPT).toBe("0");
    expect(env.GCM_INTERACTIVE).toBe("never");
  });

  it("sets a BatchMode ssh command when no ssh setup is configured", () => {
    expect(gitEnv({}).GIT_SSH_COMMAND).toBe(BATCH);
    expect(gitEnv({}, undefined).GIT_SSH_COMMAND).toBe(BATCH);
  });

  it("keeps the user's GIT_SSH_COMMAND", () => {
    const env = gitEnv({ GIT_SSH_COMMAND: "plink -batch" });
    expect(env.GIT_SSH_COMMAND).toBe("plink -batch");
  });

  it("leaves ssh alone when GIT_SSH is set", () => {
    const env = gitEnv({ GIT_SSH: "C:/Windows/System32/OpenSSH/ssh.exe" });
    expect(env.GIT_SSH).toBe("C:/Windows/System32/OpenSSH/ssh.exe");
    expect(env.GIT_SSH_COMMAND).toBeUndefined();
  });

  it("leaves ssh alone when the repo sets core.sshCommand", () => {
    const env = gitEnv({}, "C:/Windows/System32/OpenSSH/ssh.exe");
    expect(env.GIT_SSH_COMMAND).toBeUndefined();
  });

  it("does not change the env it is given", () => {
    const base = { GIT_SSH: "x" };
    gitEnv(base);
    expect(base).toEqual({ GIT_SSH: "x" });
  });
});
