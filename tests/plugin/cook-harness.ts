import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { statusDigest } from "../../src/cli/slices/digest.js";
import type { StatusJson } from "../../src/cli/slices/types.js";

const COOK = fileURLToPath(new URL("../../plugin/workflows/cook.js", import.meta.url));

export type Kind = "reader" | "epic" | "developer" | "tester";

export interface Call {
  kind: Kind;
  prompt: string;
  opts: Record<string, any>;
  /** The parallel() batch the call was made in, else null. */
  batch: number | null;
  /** Agent calls still running when this one started. */
  concurrent: number;
}

type Reply = (prompt: string, opts: Record<string, any>) => unknown;

export interface Script {
  /** Reader replies in order; the last one repeats. */
  statuses: unknown[];
  epic?: Reply;
  developer?: Reply;
  tester?: Reply;
}

export const BUILD_OK = { slices: [], filesChanged: [], blocker: "none", followUps: [] };
export const TEST_OK = { passed: [], failed: [], followUps: [] };

/** `status` with its digest set from the rest, as `meto status --json` prints it. */
export function withDigest<T extends object>(status: T): T & { digest: string } {
  return { ...status, digest: statusDigest(status) };
}

/** A full StatusJson with empty defaults and a correct digest. */
export function makeStatus(partial: Partial<StatusJson> = {}): StatusJson {
  const { digest: _stale, ...rest } = {
    version: 2,
    counts: { backlog: 0, todo: 0, "in-progress": 0, testing: 0, blocked: 0, done: 0 },
    ready: [],
    inProgress: [],
    blocked: [],
    epics: [],
    unowned: { ready: [], testing: [] },
    runTogether: [],
    models: {},
    problems: [],
    ...partial,
  } as StatusJson;
  return withDigest(rest);
}

export function makeEpic(partial: Partial<StatusJson["epics"][number]> & { id: string }): StatusJson["epics"][number] {
  return {
    name: partial.id,
    owns: [],
    state: "ready",
    ready: [],
    inProgress: [],
    testing: [],
    blocked: [],
    waiting: [],
    model: "none",
    ...partial,
  };
}

const kindOf = (opts: Record<string, any>): Kind => {
  switch (opts.agentType) {
    case undefined: return "reader";
    case "meto:epic": return "epic";
    case "meto:developer": return "developer";
    case "meto:tester": return "tester";
    default: throw new Error(`unexpected agentType ${opts.agentType}`);
  }
};

/** Runs plugin/workflows/cook.js against a scripted `agent`, the way the workflow runtime does. */
export async function runCook(args: unknown, script: Script, options: { throwOn?: number } = {}): Promise<{ result: any; calls: Call[]; logs: string[] }> {
  const body = readFileSync(COOK, "utf8").replace("export const meta", "const meta");
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const cook = new AsyncFunction("args", "agent", "parallel", "log", body);

  const calls: Call[] = [];
  const logs: string[] = [];
  const statuses = [...script.statuses];
  let batch: number | null = null;
  let batches = 0;
  let running = 0;

  const agent = async (prompt: string, opts: Record<string, any> = {}) => {
    const kind = kindOf(opts);
    calls.push({ kind, prompt, opts, batch, concurrent: running });
    if (options.throwOn === calls.length) throw new Error("agent crashed");
    running++;
    try {
      await Promise.resolve();
      if (kind === "reader") return statuses.length > 1 ? statuses.shift() : statuses[0];
      const reply = script[kind];
      if (reply) return reply(prompt, opts);
      return kind === "tester" ? TEST_OK : BUILD_OK;
    } finally {
      running--;
    }
  };

  const parallel = async (thunks: (() => Promise<unknown>)[]) => {
    batch = ++batches;
    const started = thunks.map((t) => t());
    batch = null;
    return Promise.all(started);
  };

  const log = (message: string) => {
    logs.push(message);
  };

  const result = await cook(args, agent, parallel, log);
  return { result, calls, logs };
}

/**
 * cook.js's own statusDigest and STATUS_SCHEMA. The script runs with an agent that always throws, so its first
 * status read fails and it stops; its final `return result` is swapped for returning these two.
 */
export async function loadCookInternals(): Promise<{ statusDigest: (s: object) => string; STATUS_SCHEMA: any }> {
  const body = readFileSync(COOK, "utf8")
    .replace("export const meta", "const meta")
    .replace(/\breturn result\s*$/, "return { statusDigest, STATUS_SCHEMA };");
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const cook = new AsyncFunction("args", "agent", "parallel", "log", body);
  const agent = async () => {
    throw new Error("not a real run");
  };
  return cook({}, agent, async () => [], () => {});
}
