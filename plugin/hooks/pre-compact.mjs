// meto PreCompact hook: tells the compaction summary what to keep.
try {
  process.stdout.write(
    "Keep in the summary: the active slice ID and its Status, acceptance criteria not yet met, files changed but not committed, and decisions not yet written to ai/context/decisions.md.\n",
  );
} catch {
  // never fail the session
}
process.exitCode = 0;
