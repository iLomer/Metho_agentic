import { readPolicy } from "../policy.js";
import { readUsageReport } from "../usage-report.js";

/** A number with thousands separators. */
const n = (value: number): string => value.toLocaleString("en-US");

function currentMonth(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return `${now.getFullYear()}-${month}`;
}

export async function runUsage(args: string[]): Promise<number> {
  const [option, value] = args;
  const validMonth = value?.length === 7 && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
  if (args.length > 0 && (args.length !== 2 || option !== "--month" || !validMonth)) {
    process.stderr.write("Expected usage [--month yyyy-mm].\n");
    return 1;
  }
  const month = value ?? currentMonth();

  const policy = await readPolicy();
  if (policy.source === null) {
    process.stdout.write("No policy: METO_POLICY is not set.\n");
    return 0;
  }
  if (policy.problem) {
    const path = policy.source.replace(/\r/g, "\\r").replace(/\n/g, "\\n");
    process.stdout.write(`No policy: ${path} could not be read (${policy.problem}).\n`);
    return 0;
  }

  if (!policy.readerLog && !policy.readLog && !policy.claudeWeekly) {
    process.stdout.write("No logs are named in the policy's ## meto section (reader-log, read-log, claude-weekly), so there is nothing to report.\n");
    return 0;
  }
  const report = await readUsageReport(policy, month);
  const lines = [`meto usage ${month}`];
  const projects = [...report.projects].sort(([left], [right]) => left.localeCompare(right));
  for (const [name, { calls, chores, input, output, reads }] of projects) {
    const choreList = [...chores].sort(([left], [right]) => left.localeCompare(right))
      .map(([chore, count]) => `${chore} ${count}`).join(", ");
    const choreCounts = choreList ? ` (${choreList})` : "";
    const { blocked, "read-after-block": afterBlock, "long-read": other } = reads;
    lines.push(
      name,
      `  reader: ${n(calls)} ${calls === 1 ? "call" : "calls"}${choreCounts}, ${n(input)} tokens read, ${n(output)} tokens answered`,
      `  Claude's own long reads: ${n(blocked + afterBlock + other)} (blocked ${n(blocked)}, read after a block ${n(afterBlock)}, other ${n(other)})`,
    );
  }
  lines.push(`About ${n(report.estimate)} tokens Claude did not have to read (reader input minus answers; an estimate).`);
  if (report.weekly.length > 0) {
    lines.push("Weekly Claude use:", ...report.weekly);
  } else {
    lines.push(`Weekly Claude use: none written down for ${month}.`);
  }
  lines.push(...report.notices);
  process.stdout.write(lines.join("\n") + "\n");
  return 0;
}
