export const meta = {
  name: 'cook',
  description: 'Build and review the ready slices, round by round: epics that share no paths in parallel, epic-less slices one at a time, then the tester, until nothing is left.',
  whenToUse: 'After /meto:slices, or whenever slices are ready or in testing. Args: { dryRun?: boolean, epics?: string[], maxRounds?: number } as JSON, or words such as: dry-run E3 maxRounds=3.',
}

// /meto:cook reads `meto status --json` each round and launches the plugin's agents from it.
// It makes no commits and edits no files: the agents commit their own work, and `meto move` commits status changes.
// Every agent it launches returns before the round ends; none waits for another.

const STRINGS = { type: 'array', items: { type: 'string' } }

const STATUS_SCHEMA = {
  type: 'object',
  properties: {
    error: { type: 'string' },
    version: { type: 'number' },
    counts: {
      type: 'object',
      properties: {
        backlog: { type: 'number' },
        todo: { type: 'number' },
        'in-progress': { type: 'number' },
        testing: { type: 'number' },
        blocked: { type: 'number' },
        done: { type: 'number' },
      },
      required: ['backlog', 'todo', 'in-progress', 'testing', 'blocked', 'done'],
    },
    ready: STRINGS,
    inProgress: {
      type: 'array',
      items: { type: 'object', properties: { id: { type: 'string' }, agent: { type: ['string', 'null'] } }, required: ['id', 'agent'] },
    },
    blocked: {
      type: 'array',
      items: { type: 'object', properties: { id: { type: 'string' }, blocker: { type: 'string' } }, required: ['id', 'blocker'] },
    },
    epics: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          owns: STRINGS,
          state: { type: 'string' },
          ready: STRINGS,
          inProgress: STRINGS,
          testing: STRINGS,
          blocked: STRINGS,
          waiting: STRINGS,
          model: { type: 'string' },
        },
        required: ['id', 'name', 'owns', 'state', 'ready', 'inProgress', 'testing', 'blocked', 'waiting', 'model'],
      },
    },
    unowned: { type: 'object', properties: { ready: STRINGS, testing: STRINGS }, required: ['ready', 'testing'] },
    runTogether: STRINGS,
    models: { type: 'object', additionalProperties: { type: 'string' } },
    problems: STRINGS,
    digest: { type: 'string' },
  },
  required: ['version', 'counts', 'ready', 'inProgress', 'blocked', 'epics', 'unowned', 'runTogether', 'models', 'problems', 'digest'],
}

// --- status digest, copied from src/cli/slices/digest.ts: the same algorithm, byte for byte ---

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function statusDigest(status) {
  const { digest, ...rest } = status
  const text = canonicalJson(rest)
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0
  return h.toString(16).padStart(8, '0')
}

const BUILD_SCHEMA = {
  type: 'object',
  properties: {
    slices: {
      type: 'array',
      items: { type: 'object', properties: { id: { type: 'string' }, status: { type: 'string' } }, required: ['id', 'status'] },
    },
    filesChanged: STRINGS,
    blocker: { type: 'string' },
    followUps: STRINGS,
  },
  required: ['slices', 'filesChanged', 'blocker', 'followUps'],
}

const TEST_SCHEMA = {
  type: 'object',
  properties: { passed: STRINGS, failed: STRINGS, followUps: STRINGS },
  required: ['passed', 'failed', 'followUps'],
}

// Paths any building agent may write besides its own.
const SHARED_WRITES = ['ai/slices', 'ai/rubric', '.claude/agent-memory']

// --- path match, copied from src/cli/slices/domains.ts (matchesPath and its helpers) ---

function normalize(path) {
  return path
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/\*\*?(\/\*+(\.\w+)?)?$/, '')
    .replace(/\/+$/, '')
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function globRegex(pattern) {
  const body = pattern
    .split(/(\*\*|\*)/)
    .map((part) => (part === '**' ? '.*' : part === '*' ? '[^/]*' : escapeRegex(part)))
    .join('')
  return new RegExp(`^${body}(/.*)?$`)
}

function matchesPath(pattern, path) {
  const p = normalize(pattern)
  const f = normalize(path)
  if (p === '') return true
  if (p.includes('*')) return globRegex(p).test(f)
  return f === p || f.startsWith(`${p}/`)
}

// --- arguments ---

const DEFAULT_ROUNDS = 6
const MAX_ROUNDS = 20

/** A positive whole number of rounds, else null. */
function positiveRounds(value) {
  const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value
  return Number.isInteger(n) && n > 0 ? n : null
}

const ARG_KEYS = ['dryRun', 'epics', 'maxRounds']

/**
 * `{ dryRun, epics, maxRounds }` from an object. Only those keys, each with its exact type:
 * a near miss such as `"dryRun": "true"` or `dry_run` must not run a cook that commits.
 */
function fromObject(a) {
  const shown = (key) => `${key} ${JSON.stringify(a[key])}`
  const unknown = Object.keys(a).filter((k) => !ARG_KEYS.includes(k))
  if (unknown.length > 0) return { error: `unknown key ${unknown.join(', ')}` }
  const settings = { dryRun: false, epics: null, maxRounds: DEFAULT_ROUNDS }
  if ('dryRun' in a) {
    if (typeof a.dryRun !== 'boolean') return { error: shown('dryRun') }
    settings.dryRun = a.dryRun
  }
  if ('epics' in a) {
    const ok = Array.isArray(a.epics) && a.epics.length > 0 && a.epics.every((e) => typeof e === 'string' && e.trim() !== '')
    if (!ok) return { error: shown('epics') }
    settings.epics = a.epics.map((e) => e.trim())
  }
  if ('maxRounds' in a) {
    if (typeof a.maxRounds !== 'number' || positiveRounds(a.maxRounds) === null) return { error: shown('maxRounds') }
    settings.maxRounds = a.maxRounds
  }
  return { settings }
}

/** `dryRun`, `maxRounds=N`, `--max-rounds N` and epic ids, as words. */
function fromWords(words) {
  const settings = { dryRun: false, epics: [], maxRounds: DEFAULT_ROUNDS }
  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    const lower = word.toLowerCase()
    if (lower === 'dryrun' || lower === 'dry-run' || lower === '--dry-run') {
      settings.dryRun = true
      continue
    }
    let max, shown
    if (/^(--)?max-?rounds=/i.test(word)) {
      max = word.slice(word.indexOf('=') + 1)
      shown = word
    } else if (lower === '--max-rounds') {
      max = words[i + 1] ?? ''
      shown = max === '' ? word : `${word} ${max}`
      i++
    }
    if (max !== undefined) {
      settings.maxRounds = positiveRounds(max)
      if (settings.maxRounds === null) return { error: shown }
      continue
    }
    if (word.startsWith('-')) return { error: word }
    settings.epics.push(word)
  }
  return { settings }
}

/** The workflow's `args`: an object, a JSON string, or a word list. */
function readArgs(raw) {
  let parsed
  if (raw === undefined || raw === null) parsed = { settings: fromObject({}).settings }
  else if (typeof raw === 'object' && !Array.isArray(raw)) parsed = fromObject(raw)
  else if (Array.isArray(raw)) parsed = fromWords(raw.map(String).filter((w) => w.trim() !== ''))
  else if (typeof raw === 'string') {
    const text = raw.trim()
    if (text.startsWith('{')) {
      let a
      try {
        a = JSON.parse(text)
      } catch {
        return { error: text }
      }
      parsed = a && typeof a === 'object' && !Array.isArray(a) ? fromObject(a) : { error: text }
    } else {
      parsed = fromWords(text.split(/[\s,]+/).filter(Boolean))
    }
  } else parsed = { error: String(raw) }

  if (parsed.error !== undefined) return parsed
  const settings = parsed.settings
  if (settings.epics && settings.epics.length === 0) settings.epics = null
  if (settings.maxRounds > MAX_ROUNDS) {
    log(`maxRounds ${settings.maxRounds} is above the cap; running at most ${MAX_ROUNDS} rounds.`)
    settings.maxRounds = MAX_ROUNDS
  }
  return { settings }
}

const MODELS = ['haiku', 'sonnet', 'opus', 'fable']

/** A model the agent call accepts, else null (logged). */
function modelName(value, who) {
  if (value === undefined || value === null || value === '' || value === 'none') return null
  const name = String(value).trim().toLowerCase()
  if (MODELS.includes(name)) return name
  log(`${who}: model "${value}" is not one of ${MODELS.join(', ')}; the agent's own model is used.`)
  return null
}

// --- helpers ---

const list = (value) => (Array.isArray(value) ? value : [])
const errorText = (e) => (e && e.message ? e.message : String(e))
const clip = (text) => (text.length > 200 ? `${text.slice(0, 200)}…` : text)

/** A reply as an object: the schema makes it one, a string is parsed as a fallback. */
function asObject(reply) {
  if (reply && typeof reply === 'object') return reply
  if (typeof reply === 'string') {
    const text = reply.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed === 'object') return parsed
    } catch {}
    throw new Error(`unparsable reply: ${clip(reply)}`)
  }
  throw new Error('no reply')
}

/** `{ status }` on success, `{ error }` (never empty) when the status cannot be read. */
async function readStatus(phase) {
  const openBoard =
    phase === 'Round 1'
      ? ' First, run `meto board --open` once in the project root; if it fails or prints nothing useful, ignore it and go on.'
      : ''
  const failed = (text) => ({ error: text && String(text).trim() !== '' ? String(text) : 'unknown error' })
  const prompt =
    'Use the Bash tool (or the PowerShell tool if there is no Bash tool) to run exactly `meto status --json` in the project root, with nothing added. ' +
    (openBoard ? openBoard.trim() + ' Its output is not part of your reply. ' : '') +
    'Return its JSON output unchanged as your reply. Copy it exactly, every field and every character, including the digest field. ' +
    'If the command fails or prints no JSON, return {"error": "<the command and its error output>"}.'

  /** One ask: `{ status }`, `{ error }` (the command's or a shape error), or `{ mismatch: true }`. */
  const ask = async (model, again) => {
    // On the second ask a reply that is unreadable or of the wrong shape counts as a digest failure.
    const unreadable = (text) => (again ? { mismatch: true } : failed(text))
    let reply
    try {
      reply = await agent(prompt, { label: 'meto status', phase, model, schema: STATUS_SCHEMA })
    } catch (e) {
      return unreadable(errorText(e))
    }
    let s
    try {
      s = asObject(reply)
    } catch (e) {
      return unreadable(errorText(e))
    }
    if (typeof s.error === 'string' && s.error.trim() !== '') return failed(s.error)
    if (!Array.isArray(s.ready) || !Array.isArray(s.epics)) return unreadable(`not a meto status reply: ${clip(JSON.stringify(s))}`)
    // `meto status --json` never prints `error`, so the printed digest does not cover it.
    const { error: _error, ...body } = s
    if (typeof s.digest !== 'string' || statusDigest(body) !== s.digest) return { mismatch: true }
    return { status: s }
  }

  const first = await ask('haiku')
  if (!first.mismatch) return first
  log('meto status: the relayed copy did not match its digest; asking again')
  const second = await ask('sonnet', true)
  if (!second.mismatch) return second
  return failed('meto status: the relayed copy did not match its digest twice; nothing was launched')
}

const result = {
  rounds: 0,
  built: [],
  tested: [],
  blocked: [],
  interrupted: [],
  outsideDomain: [],
  followUps: [],
  problems: [],
  stopped: '',
}

function problem(text) {
  if (result.problems.includes(text)) return
  log(`Problem: ${text}`)
  result.problems.push(text)
}

function followUps(lines) {
  for (const line of list(lines)) if (!result.followUps.includes(line)) result.followUps.push(line)
}

function recordOutside(epic, files) {
  const outside = list(files).filter(
    (f) => !SHARED_WRITES.some((p) => matchesPath(p, f)) && !list(epic.owns).some((p) => matchesPath(p, f)),
  )
  if (outside.length === 0) return
  log(`meto:epic (${epic.id}) changed files outside its domain: ${outside.join(', ')}`)
  const entry = result.outsideDomain.find((o) => o.epic === epic.id)
  if (!entry) result.outsideDomain.push({ epic: epic.id, files: outside })
  else for (const f of outside) if (!entry.files.includes(f)) entry.files.push(f)
}

/** Launches one building agent; a failure becomes a problem, never an exception. */
async function build(who, prompt, opts, epic) {
  try {
    const r = asObject(await agent(prompt, { ...opts, schema: BUILD_SCHEMA }))
    if (!Array.isArray(r.slices)) throw new Error(`reply has no slices list: ${clip(JSON.stringify(r))}`)
    const blocker = typeof r.blocker === 'string' && r.blocker !== '' ? r.blocker : 'none'
    result.built.push({ who, slices: r.slices, blocker })
    for (const s of r.slices) {
      if (s && s.status === 'blocked' && !result.blocked.some((b) => b.id === s.id)) {
        result.blocked.push({ id: s.id, blocker: blocker === 'none' ? '' : blocker })
      }
    }
    followUps(r.followUps)
    if (epic) recordOutside(epic, r.filesChanged)
  } catch (e) {
    problem(`${who}: ${errorText(e)}`)
  }
}

async function test(who, prompt, opts) {
  try {
    const r = asObject(await agent(prompt, { ...opts, schema: TEST_SCHEMA }))
    if (!Array.isArray(r.passed) || !Array.isArray(r.failed)) throw new Error(`reply has no passed/failed lists: ${clip(JSON.stringify(r))}`)
    result.tested.push({ who, passed: r.passed, failed: r.failed })
    followUps(r.followUps)
  } catch (e) {
    problem(`${who}: ${errorText(e)}`)
  }
}

const REPLY = 'Follow your agent file and return the JSON reply described in your agent file.'

const epicPrompt = (e, slices) => {
  const owns = list(e.owns).length > 0 ? list(e.owns).map((p) => `\`${p}\``).join(', ') : '(none listed)'
  return `Build epic ${e.id}. Its owned paths: ${owns}. Its ready slices: ${slices.join(', ')}. ${REPLY}`
}
const developerPrompt = (id) => `Build slice ${id}. ${REPLY}`
const testerPrompt = (ids) => `Review the slices in testing: ${ids.join(', ')}. ${REPLY}`

// --- rounds ---

const parsedArgs = readArgs(args)
const settings = parsedArgs.settings || { dryRun: false, epics: null, maxRounds: 0 }
if (parsedArgs.error !== undefined) result.stopped = `arguments not understood: ${parsedArgs.error}`
let previousKey = null

for (let round = 1; round <= settings.maxRounds; round++) {
  const phase = `Round ${round}`
  const read = await readStatus(phase)
  if (read.error !== undefined) {
    result.stopped = `status failed: ${read.error}`
    log(`meto status failed: ${read.error}`)
    break
  }
  const s = read.status

  result.blocked = list(s.blocked).map((b) => ({ id: b.id, blocker: b.blocker || '' }))
  if (round === 1) {
    result.interrupted = list(s.inProgress).map((p) => p.id)
    for (const p of list(s.inProgress)) {
      log(`${p.id} was in progress when cook started (${p.agent || 'no Agent line'}); it is not built. If no agent is working it, run meto move ${p.id} blocked --blocker "interrupted", then meto move ${p.id} todo.`)
    }
  }
  for (const p of list(s.problems)) problem(p)

  const skip = new Set(result.interrupted)
  const unowned = s.unowned || {}
  const epicsById = new Map(s.epics.map((e) => [e.id, e]))
  const wanted = (id) => !settings.epics || settings.epics.includes(id)
  const modelOf = (e) => modelName(e.model, `meto:epic (${e.id})`)
  const sliceModel = (id) => modelName((s.models || {})[id], `meto:developer (${id})`)

  if (round === 1 && settings.epics) {
    const unknown = settings.epics.filter((id) => !epicsById.has(id))
    if (unknown.length > 0) {
      result.stopped = `unknown epic: ${unknown.join(', ')}`
      break
    }
    const together = list(s.runTogether)
    const left = settings.epics.filter((id) => !together.includes(id))
    if (left.length > 0) log(`Not in run together, so not built: ${left.join(', ')} (no ready slice, or sharing paths with another ready epic).`)
  }

  const builds = list(s.runTogether)
    .filter(wanted)
    .map((id) => epicsById.get(id))
    .filter(Boolean)
    .map((e) => ({ epic: e, slices: list(e.ready).filter((id) => !skip.has(id)) }))
    .filter((b) => b.slices.length > 0)
  const serial = settings.epics ? [] : list(unowned.ready).filter((id) => !skip.has(id))
  const tests = s.epics
    .filter((e) => wanted(e.id) && list(e.testing).length > 0)
    .map((e) => ({ who: e.id, slices: list(e.testing) }))
  if (list(unowned.testing).length > 0) tests.push({ who: 'unowned', slices: list(unowned.testing) })

  if (settings.dryRun) {
    result.wouldRun = {
      epics: builds.map((b) => ({ epic: b.epic.id, model: modelOf(b.epic), slices: b.slices })),
      developer: serial.map((id) => ({ slice: id, model: sliceModel(id) })),
      tester: tests,
    }
    result.stopped = 'dry run'
    break
  }

  if (builds.length === 0 && serial.length === 0 && tests.length === 0) {
    result.stopped = 'nothing left to build or test'
    break
  }

  const ids = [
    ...list(s.ready),
    ...s.epics.flatMap((e) => list(e.testing)),
    ...list(unowned.testing),
    ...list(s.inProgress).map((p) => p.id),
  ]
  const key = JSON.stringify({
    ready: [...list(s.ready)].sort(),
    testing: [...s.epics.flatMap((e) => list(e.testing)), ...list(unowned.testing)].sort(),
    inProgress: list(s.inProgress).map((p) => p.id).sort(),
  })
  if (key === previousKey) {
    result.stopped = `no progress: ${[...new Set(ids)].sort().join(', ')}`
    break
  }
  previousKey = key
  result.rounds = round

  log(
    `${phase}: epics ${builds.map((b) => b.epic.id).join(', ') || '-'}; ` +
      `developer ${serial.join(', ') || '-'}; tester ${tests.map((t) => t.who).join(', ') || '-'}`,
  )

  await parallel(
    builds.map((b) => () => {
      const model = modelOf(b.epic)
      return build(
        `meto:epic (${b.epic.id})`,
        epicPrompt(b.epic, b.slices),
        { agentType: 'meto:epic', label: `epic ${b.epic.id}`, phase, ...(model ? { model } : {}) },
        b.epic,
      )
    }),
  )

  for (const id of serial) {
    const model = sliceModel(id)
    await build(`meto:developer (${id})`, developerPrompt(id), {
      agentType: 'meto:developer',
      label: `developer ${id}`,
      phase,
      ...(model ? { model } : {}),
    })
  }

  for (const t of tests) {
    await test(`meto:tester (${t.who})`, testerPrompt(t.slices), { agentType: 'meto:tester', label: `tester ${t.who}`, phase })
  }
}

if (result.stopped === '') result.stopped = `max rounds reached (${settings.maxRounds})`
log(`Cook stopped: ${result.stopped}`)
return result
