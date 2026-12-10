---
name: meto-swarm-guide
description: How swarm mode works in this project - starting a swarm, the domain map, checkpoints, the testing phase, resolving file conflicts, and ending a swarm. Use when setting up or running parallel epic agents, or when an epic is blocked on a file outside its domain.
---

# Swarm mode

Each epic has its own agent, scoped to the files its epic owns. Epics whose files and features don't overlap run in parallel; the tester validates one epic at a time.

Use swarm when epics own distinct files and a task cycling back through testing is an acceptable cost. If epics share files, or one blocked epic would stall the rest, work in sprint order with `@meto-developer` instead.

## Starting a swarm
