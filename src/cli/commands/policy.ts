import { readPolicy } from "../policy.js";

export async function runPolicy(args: string[]): Promise<number> {
  if (args.length > 0) {
    process.stderr.write(`unknown option: ${args[0]}\n`);
    return 1;
  }

  const policy = await readPolicy();
  if (policy.source === null) {
    process.stdout.write("No policy: METO_POLICY is not set, so meto works as before.\n");
    return 0;
  }

  const path = policy.source.replace(/\r/g, "\\r").replace(/\n/g, "\\n");
  if (policy.problem) {
    process.stdout.write(`No policy: ${path} could not be read (${policy.problem}), so meto works as before.\n`);
    return 0;
  }

  const lines = [`Policy: ${path}`];
  if (policy.reader) lines.push(`reader: ${policy.reader}`);
  lines.push(`reader-min-lines: ${policy.readerMinLines}`);
  if (policy.readerLog) lines.push(`reader-log: ${policy.readerLog}`);
  if (policy.readLog) lines.push(`read-log: ${policy.readLog}`);
  if (policy.claudeWeekly) lines.push(`claude-weekly: ${policy.claudeWeekly}`);
  process.stdout.write([...lines, ...policy.notes].join("\n") + "\n");
  return 0;
}
