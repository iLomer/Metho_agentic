/** A round's gate and score files: where they live and what their first lines say. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { GateResult, RoundEntry, ScoreResult } from "./history.js";

/** `ai/rubric/<slice>-gate-<round>.md`, written by `meto gate`. */
export const gateFilePath = (id: string, round: number): string => `ai/rubric/${id}-gate-${round}.md`;

/** `ai/rubric/<slice>-score-<round>.md`, written by the tester. */
export const scoreFilePath = (id: string, round: number): string => `ai/rubric/${id}-score-${round}.md`;

export interface GateVerdict {
  result: GateResult;
  /** The `COMMIT:` line's SHA, or undefined when the line is missing. */
  commit: string | undefined;
}

/** What one round's files say: "missing" when there is no file, "unreadable" when its first line is not a verdict. */
export interface RoundFiles {
  round: number;
  gateFile: string;
  gate: GateVerdict | "missing" | "unreadable";
  scoreFile: string;
  score: ScoreResult | "missing" | "unreadable";
}

const firstLines = (text: string): string[] => text.replace(/^﻿/, "").split(/\r?\n/);

/** `GATE: PASS|FAIL` on the first line and the `COMMIT:` line after it; undefined when the first line is neither. */
export function parseGateVerdict(text: string): GateVerdict | undefined {
  const [first = "", second = ""] = firstLines(text);
  const m = /^GATE:\s*(PASS|FAIL)\s*$/.exec(first);
  if (!m) return undefined;
  const commit = /^COMMIT:\s*(\S+)\s*$/.exec(second)?.[1];
  return { result: m[1] as GateResult, commit };
}

/** The score file's first line, `Result: PASS|CONDITIONAL PASS|FAIL`; undefined when it is anything else. */
export function parseScoreResult(text: string): ScoreResult | undefined {
  const m = /^Result:\s*(CONDITIONAL PASS|PASS|FAIL)\s*$/.exec(firstLines(text)[0] ?? "");
  return m ? (m[1] as ScoreResult) : undefined;
}

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** Reads the slice's gate and score files for `round`. */
export async function readRoundFiles(root: string, id: string, round: number): Promise<RoundFiles> {
  const gateFile = gateFilePath(id, round);
  const scoreFile = scoreFilePath(id, round);
  const gateText = await readOptional(join(root, gateFile));
  const scoreText = await readOptional(join(root, scoreFile));
  return {
    round,
    gateFile,
    gate: gateText === undefined ? "missing" : (parseGateVerdict(gateText) ?? "unreadable"),
    scoreFile,
    score: scoreText === undefined ? "missing" : (parseScoreResult(scoreText) ?? "unreadable"),
  };
}

/** The History entry for the round, from the verdicts its files carry. */
export function roundEntry(files: RoundFiles): Omit<RoundEntry, "kind"> {
  const gate = typeof files.gate === "object" ? files.gate.result : undefined;
  const score = files.score === "missing" || files.score === "unreadable" ? undefined : files.score;
  return {
    round: files.round,
    gate,
    gateFile: gate ? files.gateFile : undefined,
    score,
    scoreFile: score ? files.scoreFile : undefined,
  };
}
