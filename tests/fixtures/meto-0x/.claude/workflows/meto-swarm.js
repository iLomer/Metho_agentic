export const meta = {
  name: 'meto-swarm',
  description: 'Run the swarm: plan a request if one is given, launch the epic agents that share no files, test finished epics, repeat until every epic is complete or blocked',
  whenToUse: 'In a swarm-mode meto project, to build what is in ai/tasks/tasks-todo.md, or to plan and build a new request. Args: a plain sentence, or { request: "add a logout button" }, is planned by the PM first; { dryRun: true } only prints the plan; { epics: ["E1","E2"] } limits the run; { maxRounds: 3 } caps the rounds (default 6).',
  phases: [
    { title: 'Plan', detail: 'the PM slices a request into the board, when one is given' },
    { title: 'Read', detail: 'meto-cli repair --swarm, then the swarm state from meto-cli status --json' },
    { title: 'Build', detail: 'one epic agent per epic, non-overlapping epics in parallel; then the developer for slices no epic owns' },
    { title: 'Test', detail: 'the tester, one epic at a time' },
  ],
}

