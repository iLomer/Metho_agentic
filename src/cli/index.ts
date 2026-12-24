#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { runBoard } from "./commands/board.js";
import { runDoctor } from "./commands/doctor.js";
import { runInit } from "./commands/init.js";
import { runGate } from "./commands/gate.js";
import { runMigrate } from "./commands/migrate.js";
import { runMove } from "./commands/move.js";
import { runPolicy } from "./commands/policy.js";
import { runRead } from "./commands/read.js";
import { runSlice } from "./commands/slice.js";
import { runStatus } from "./commands/status.js";
import { runUsage } from "./commands/usage.js";
import {
  isLegacyProject,
  LEGACY_COMMANDS,
  MIGRATE_HINT,
  REMOVED_COMMANDS,
  runLegacy,
} from "./legacy.js";

// dist/cli/index.js -> package root is ../../
const PACKAGE_JSON = new URL("../../package.json", import.meta.url);

const COMMANDS: readonly string[] = ["init", "status", "slice", "migrate", "gate", "move", "board", "doctor", "policy", "read", "usage"];

const HELP = `Usage: meto-cli <command> [options]

Commands:
  init [folder] [--name N] [--stack S] [--yes, -y]
                               Set meto up in this folder (never overwrites files)
  status [--json]              Show the slices: ready, in progress, blocked
  slice [count] [--prefix P]   Reserve the next slice IDs
  migrate [--check] [--yes, -y]
                               Move a meto 0.x project to 2.0
  gate <slice> [--timeout S]   Run the Gate commands on the slice's last commit
  move <slice> <status> [--agent L] [--reason R] [--blocker B] [--question Q]
                               Move a slice and commit its file
  board                        Live board of the slices (arrows move, enter opens a card, b backlog, q quits)
  doctor                       Say what is missing for the tester to do its job, and how to fix it
  policy                       Show the meto settings read from METO_POLICY
  read "<task>" [--file a,b] [--chore C] [--stdin]
                               Hand a reading chore to the policy's reader
  usage [--month yyyy-mm]      Report a month of local reading

Options:
  --help, -h      Show this help
  --version, -v   Show the installed version

Plan and build in Claude Code with the meto plugin: open it in your project and describe the work you want done.
`;

async function readVersion(): Promise<string> {
  const pkg = JSON.parse(await readFile(PACKAGE_JSON, "utf8")) as { version: string };
  return pkg.version;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...args] = argv;

  if (command === undefined || command === "--help" || command === "-h") {
    process.stdout.write(HELP);
    return 0;
  }
  if (command === "--version" || command === "-v") {
    process.stdout.write((await readVersion()) + "\n");
    return 0;
  }

  if (COMMANDS.includes(command) && (args.includes("--help") || args.includes("-h"))) {
    process.stdout.write(HELP);
    return 0;
  }

  const root = process.cwd();
  // init checks its own target dir, which may differ from cwd.
  if (command !== "init" && command !== "migrate" && (await isLegacyProject(root))) {
    if (LEGACY_COMMANDS.includes(command)) return runLegacy(argv);
    if (command === "slice" || command === "board") {
      process.stderr.write(MIGRATE_HINT + "\n");
      return 1;
    }
  }

  return runCommand(command, args, root);
}

async function runCommand(command: string, args: string[], root: string): Promise<number> {
  switch (command) {
    case "init":
      return runInit(args, root);
    case "status":
      return runStatus(args, root);
    case "slice":
      return runSlice(args, root);
    case "migrate":
      return runMigrate(args, root);
    case "gate":
      return runGate(args, root);
    case "move":
      return runMove(args, root);
    case "board":
      return runBoard(args, root);
    case "doctor":
      return runDoctor(args, root);
    case "policy":
      return runPolicy(args);
    case "read":
      return runRead(args, root, { stdin: process.stdin.isTTY ? undefined : process.stdin });
    case "usage":
      return runUsage(args);
  }

  if (Object.hasOwn(REMOVED_COMMANDS, command)) {
    process.stderr.write(REMOVED_COMMANDS[command] + "\n");
    return 1;
  }

  process.stderr.write(`unknown command: ${command}\n\n${HELP}`);
  return 1;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`meto: ${message}\n`);
    process.exitCode = 1;
  },
);
