import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import type { Artifact, Citations, CiteEntry, Experiment, Literature, Overview, PaneData, Run, StaleGroup, Tab } from '../types'

const PANE = 'acadus'
const LOADING = 'loading'
const TITLE = 'Acadus'

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'results', label: 'Results' },
  { id: 'runs', label: 'Runs' },
  { id: 'citations', label: 'Citations' },
  { id: 'overleaf', label: 'Overleaf' },
  { id: 'experiments', label: 'Experiments' },
  { id: 'literature', label: 'Literature' },
]

// Change the tag when PaneData changes: it declines what an earlier version stored.
const pane = atom({ plugin: 'acadus-pane', key: 'pane' } as const, { tab: 'overview', errors: {} } as PaneData, {
  shape: 'pane-3',
})

type Cfg = { cli: string[]; project: string[] }
type Json = Record<string, any>
type Outcome = { ok: true; data: Json } | { ok: false; error: string }

// ---------------------------------------------------------------------------------------------------------
// Turning tool results into what the pane draws. Plain functions, so the test can check them alone.

/** `acadus_status` grouped for the pane: stale results by producer. */
export function toOverview(s: Json): Overview {
  const groups = new Map<string, StaleGroup>()
  for (const a of (s.staleArtifacts ?? []) as Json[]) {
    const id = String(a.producerId ?? 'unknown')
    const g = groups.get(id) ?? { producerId: id, artifactIds: [], reasons: [] }
    g.artifactIds.push(String(a.artifactId))
    if (!g.reasons.includes(String(a.reason))) g.reasons.push(String(a.reason))
    groups.set(id, g)
  }
  return {
    initialized: s.acadusEnabled === true,
    projectDir: String(s.projectDir ?? ''),
    producers: Number(s.producerCount ?? 0),
    artifacts: Number(s.artifactCount ?? 0),
    stale: [...groups.values()],
    problems: ((s.problems ?? []) as unknown[]).map(p => (typeof p === 'string' ? p : JSON.stringify(p))),
    nextSteps: (s.nextSteps ?? []) as string[],
    pdfCurrent: typeof s.pdfCurrent === 'boolean' ? s.pdfCurrent : null,
    overleafConnected: s.overleafConnected === true,
  }
}

export function toArtifacts(r: Json): Artifact[] {
  return ((r.artifacts ?? []) as Json[]).map(a => ({
    id: String(a.id),
    kind: String(a.kind),
    producerId: a.producerId ?? null,
    status: String(a.status ?? 'unknown'),
    currentValue: a.currentValue === null || a.currentValue === undefined ? null : String(a.currentValue),
  }))
}

export function toRuns(r: Json): Run[] {
  return ((r.runs ?? []) as Json[]).map(x => ({
    runId: String(x.runId),
    producerId: String(x.producerId),
    state: String(x.state ?? ''),
    succeeded: x.succeeded === true,
    timestamp: String(x.timestamp ?? ''),
    durationMs: typeof x.durationMs === 'number' ? x.durationMs : null,
    hasStdout: x.hasStdout === true,
    hasStderr: x.hasStderr === true,
  }))
}

export function toExperiments(r: Json): Experiment[] {
  return ((r.experiments ?? []) as Json[]).map(e => ({
    id: String(e.id),
    valid: e.valid !== false,
    problems: (e.problems ?? []) as string[],
    producer: e.producer ?? null,
    state: e.state ?? null,
    planned: typeof e.planned === 'number' ? e.planned : null,
    finished: Number(e.finished ?? 0),
    running: Number(e.running ?? 0),
    failed: Number(e.failed ?? 0),
  }))
}

export function toLiterature(r: Json): Literature {
  return {
    present: r.present === true,
    name: r.name ?? null,
    path: r.path ?? null,
    papers: typeof r.papers === 'number' ? r.papers : null,
    openProposals: typeof r.openProposals === 'number' ? r.openProposals : null,
    nextSteps: (r.nextSteps ?? []) as string[],
  }
}

export function citeEntries(r: Json): CiteEntry[] {
  return ((r.entries ?? []) as Json[]).map(e => ({
    key: String(e.key),
    status: String(e.status),
    reason: String(e.reason ?? ''),
  }))
}

const REASONS: Record<string, string> = {
  never_produced: 'never produced',
  input_changed: 'inputs changed',
  output_missing: 'output missing',
  output_changed: 'output changed',
  upstream_stale: 'depends on a stale result',
}

export function reasonText(reasons: string[]): string {
  return reasons.map(r => REASONS[r] ?? r.replace(/_/g, ' ')).join(', ')
}

/**
 * A next step as a person reads it: the tool names the agent needs are cut off ("The PDF is out of date with
 * the manuscript: acadus_compile_manuscript." becomes "The PDF is out of date with the manuscript.").
 */
export function stepText(step: string): string {
  const lead = step.match(/^(?:call\s+)?acadus_[a-z_]+\s+(?:to\s+)?(.+)$/i)
  if (lead) return lead[1]![0]!.toUpperCase() + lead[1]!.slice(1)
  const cut = step.search(/(?::|;|,)?\s*(?:call\s+)?acadus_[a-z_]+/i)
  const text = (cut === -1 ? step : step.slice(0, cut))
    .trim()
    .replace(/[:;,]$/, '')
    .replace(/\s+(?:with|using|via|by|run)$/i, '')
  return text === '' ? step : /[.!?]$/.test(text) ? text : `${text}.`
}

/** The sync estimate in words. */
export function planText(p: Json): string {
  const parts: string[] = []
  if (typeof p.papers === 'number') parts.push(`${p.papers} new papers`)
  if (typeof p.cards === 'number') parts.push(`${p.cards} cards to compute`)
  let text = parts.join(', ') || 'Nothing to sync'
  if (typeof p.estimatedCostUsd === 'number') text += `, about $${p.estimatedCostUsd.toFixed(2)}`
  if (typeof p.budgetUsd === 'number') text += ` (budget $${p.budgetUsd})`
  return `${text}.`
}

function staleCount(o: Overview | undefined): number {
  return (o?.stale ?? []).reduce((sum, g) => sum + g.artifactIds.length, 0)
}

function statusLine(d: PaneData): string | undefined {
  const o = d.overview
  if (!o || !o.initialized) return undefined
  if (d.busy) return `Acadus: ${d.busy}`
  const n = staleCount(o)
  return n === 0 ? 'Acadus: up to date' : `Acadus: ${n} stale`
}

function ago(iso: string): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return iso
  const s = Math.max(0, Math.round((Date.now() - t) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  return `${Math.round(s / 86400)}d ago`
}

function lastLine(text: string): string {
  return text.trim().split('\n').filter(Boolean).pop() ?? ''
}

// ---------------------------------------------------------------------------------------------------------
// Talking to the Acadus CLI. Every tool goes through `acadus tool <name> <json>`.

/** Most tools answer with JSON; a few (the run log) answer with plain text, kept as `{ text }`. */
export function parseResult(stdout: string): Json {
  try {
    const value = JSON.parse(stdout) as unknown
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : { text: String(value) }
  } catch {
    return { text: stdout }
  }
}

async function tool($: EngineInterface, cfg: Cfg, name: string, args: Json = {}, timeoutMs = 120_000): Promise<Outcome> {
  try {
    const res = await $.process.run([...cfg.cli, 'tool', name, JSON.stringify(args), ...cfg.project], { timeoutMs })
    if (res.exitCode !== 0) {
      return { ok: false, error: lastLine(res.stderr).replace(/^acadus: /, '') || `acadus exited with ${res.exitCode}` }
    }
    return { ok: true, data: parseResult(res.stdout) }
  } catch {
    return {
      ok: false,
      error: `Could not run "${cfg.cli.join(' ')}". Install the Acadus CLI (npm install -g @acadus-io/cli, or npm link in vscode/packages/cli of a checkout), or set the Acadus command in this mod's settings to, for example, node /path/to/acadus.cjs.`,
    }
  }
}

async function setError($: EngineInterface, tab: Tab, error: string | undefined): Promise<void> {
  await update($, pane, d => ({ ...d, errors: { ...d.errors, [tab]: error } }))
}

/** Loads one tab's data. */
async function load($: EngineInterface, cfg: Cfg, tab: Tab): Promise<void> {
  switch (tab) {
    case 'overview': {
      const r = await tool($, cfg, 'status')
      if (r.ok) await update($, pane, d => ({ ...d, overview: toOverview(r.data) }))
      await setError($, tab, r.ok ? undefined : r.error)
      $.ui.status(statusLine(await read($, pane)))
      return
    }
    case 'results': {
      const r = await tool($, cfg, 'list_artifacts')
      if (r.ok) await update($, pane, d => ({ ...d, results: toArtifacts(r.data) }))
      return setError($, tab, r.ok ? undefined : r.error)
    }
    case 'runs': {
      const r = await tool($, cfg, 'list_runs', { limit: 20 })
      if (r.ok) await update($, pane, d => ({ ...d, runs: toRuns(r.data) }))
      return setError($, tab, r.ok ? undefined : r.error)
    }
    case 'citations': {
      const r = await tool($, cfg, 'bib_status')
      if (r.ok) {
        const c: Citations = { files: (r.data.bibliographyFiles ?? []) as string[], tracked: ((r.data.tracked ?? []) as unknown[]).length }
        await update($, pane, d => ({ ...d, citations: { ...c, check: d.citations?.check } }))
      }
      return setError($, tab, r.ok ? undefined : r.error)
    }
    case 'overleaf':
      // Whether Overleaf is connected comes from the overview.
      return load($, cfg, 'overview')
    case 'experiments': {
      const r = await tool($, cfg, 'experiments')
      if (r.ok) await update($, pane, d => ({ ...d, experiments: toExperiments(r.data) }))
      return setError($, tab, r.ok ? undefined : r.error)
    }
    case 'literature': {
      const r = await tool($, cfg, 'kb_status')
      if (r.ok) await update($, pane, d => ({ ...d, literature: { ...toLiterature(r.data), plan: d.literature?.plan } }))
      return setError($, tab, r.ok ? undefined : r.error)
    }
  }
}

async function showTab($: EngineInterface, cfg: Cfg, tab: Tab): Promise<void> {
  await update($, pane, d => ({ ...d, tab, message: undefined }))
  await load($, cfg, tab)
}

/**
 * Runs one action with the tool `name`, at most one at a time. `label` is what the status line and the
 * button show while it runs; `done` turns the result into the message under the tabs.
 */
async function act(
  $: EngineInterface,
  cfg: Cfg,
  label: string,
  name: string,
  args: Json,
  done: (data: Json) => string,
  after: Tab[] = [],
  timeoutMs = 600_000,
): Promise<Json | undefined> {
  if ((await read($, pane)).busy) return undefined
  await update($, pane, d => ({ ...d, busy: label, message: undefined }))
  $.ui.status(`Acadus: ${label}`)
  const r = await tool($, cfg, name, args, timeoutMs)
  const message = r.ok ? done(r.data) : `${label[0]!.toUpperCase()}${label.slice(1)} failed: ${r.error}`
  await update($, pane, d => ({ ...d, busy: undefined, message }))
  $.ui.toast(message)
  for (const tab of new Set<Tab>(['overview', ...after])) await load($, cfg, tab)
  return r.ok ? r.data : undefined
}

/** What a regeneration report says in one line, and which results it changed. */
export function regenSummary(d: Json): { message: string; producers: string[]; artifacts: string[] } {
  const runs = (d.runs ?? []) as Json[]
  const failed = runs.filter(r => r.succeeded === false).map(r => String(r.producerId))
  const ok = runs.filter(r => r.succeeded !== false)
  const artifacts = ok.flatMap(r => ((r.changedArtifacts ?? []) as unknown[]).map(String))
  const producers = ok.filter(r => ((r.changedArtifacts ?? []) as unknown[]).length > 0).map(r => String(r.producerId))
  const names = ok.map(r => String(r.producerId)).join(', ') || 'nothing'
  let message = `Regenerated ${names}: ${artifacts.length === 0 ? 'no result changed' : `${artifacts.length} results changed`}.`
  if (failed.length > 0) message += ` ${failed.join(', ')} failed; see Runs.`
  return { message, producers, artifacts }
}

async function regenerate($: EngineInterface, cfg: Cfg, producerId: string | null): Promise<void> {
  const [label, name, args] = producerId === null ? ['regenerating', 'regenerate_all_stale', {}] : [`regenerating ${producerId}`, 'regenerate', { producerId }]
  const data = await act($, cfg, label, name, args, d => regenSummary(d).message, ['results', 'runs'])
  if (data) {
    const { producers, artifacts } = regenSummary(data)
    await update($, pane, d => ({ ...d, changed: artifacts.length ? { producers, artifacts } : undefined }))
  }
}

async function compile($: EngineInterface, cfg: Cfg): Promise<void> {
  await act($, cfg, 'compiling', 'compile_manuscript', {}, d =>
    d.success === false ? `The manuscript did not compile: ${d.error ?? 'see the LaTeX log'}` : 'The manuscript compiled.')
}

async function readLog($: EngineInterface, cfg: Cfg, run: Run): Promise<void> {
  const stream = run.hasStderr && !run.succeeded ? 'stderr' : 'stdout'
  const r = await tool($, cfg, 'read_run_log', { runId: run.runId, stream, maxChars: 3000 })
  const text = r.ok ? String(r.data.text ?? r.data.content ?? r.data.log ?? JSON.stringify(r.data)) : r.error
  await update($, pane, d => ({ ...d, log: { runId: run.runId, stream, text } }))
}

async function checkCitations($: EngineInterface, cfg: Cfg): Promise<void> {
  const data = await act($, cfg, 'checking citations', 'check_citations', {}, d => {
    const entries = citeEntries(d)
    const bad = entries.filter(e => e.status === 'mismatch' || e.status === 'not_found').length
    return bad === 0 ? `All ${entries.length} references were found.` : `${bad} of ${entries.length} references need a look.`
  })
  if (data) {
    await update($, pane, d => ({
      ...d,
      citations: { files: d.citations?.files ?? [], tracked: d.citations?.tracked ?? 0, check: { status: String(data.status), entries: citeEntries(data), offline: data.offline === true } },
    }))
  }
}

async function overleaf($: EngineInterface, cfg: Cfg, way: 'pull' | 'push'): Promise<void> {
  const data = await act($, cfg, way === 'pull' ? 'pulling from Overleaf' : 'pushing to Overleaf', `overleaf_${way}`, {}, d => {
    if (d.success === false && !(d.conflicts ?? []).length) return `Overleaf ${way} failed: ${d.error ?? 'unknown error'}`
    if ((d.conflicts ?? []).length) return `${d.conflicts.length} files changed on both sides. Ask Claude to review them.`
    const n = ((d.changedFiles ?? []) as unknown[]).length
    return way === 'pull' ? `Pulled ${n} changed files from Overleaf.` : `Pushed to Overleaf (${n} files).`
  })
  if (data) {
    const conflicts = ((data.conflicts ?? []) as Json[]).map(c => String(c.path ?? c.file ?? JSON.stringify(c)))
    await update($, pane, d => ({ ...d, overleaf: { lastSync: `${way} ${new Date().toLocaleTimeString()}`, conflicts } }))
  }
}

async function runExperiment($: EngineInterface, cfg: Cfg, id: string, cancel: boolean): Promise<void> {
  await act($, cfg, cancel ? `cancelling ${id}` : `starting ${id}`, cancel ? 'cancel_experiment' : 'run_experiment', { experimentId: id },
    () => (cancel ? `Cancelled ${id}.` : `Started ${id}. Its runs show under Runs as they finish.`), ['experiments', 'runs'])
}

async function planSync($: EngineInterface, cfg: Cfg): Promise<void> {
  const data = await act($, cfg, 'estimating a sync', 'kb_plan_sync', {}, () => 'Estimated the knowledge base sync.', ['literature'])
  if (data) {
    await update($, pane, d => ({ ...d, literature: d.literature ? { ...d.literature, plan: planText(data) } : d.literature }))
  }
}

/** Puts a request in the prompt box for the person to send; decisions that need a review stay in the chat. */
async function ask($: EngineInterface, text: string): Promise<void> {
  await $.prompt.fill({ text })
}

// ---------------------------------------------------------------------------------------------------------

export const register: Register = (on, options) => {
  const projectDir = String(options.projectDir ?? '').trim()
  const cfg: Cfg = {
    cli: String(options.cli ?? 'acadus').trim().split(/\s+/).filter(Boolean),
    project: projectDir ? ['-C', projectDir] : [],
  }

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'acadus', description: 'Open the Acadus pane: results, runs, citations, Overleaf, experiments, literature' })
    await load($, cfg, 'overview')
    if ((await read($, pane)).overview?.initialized) void $.ui.open({ id: PANE, title: TITLE })
    return next(e)
  })

  on('command.run', { command: 'acadus' }, async $ => {
    await load($, cfg, (await read($, pane)).tab)
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: 'Acadus pane opened.' }
  })

  // Claude edits scripts, data and the manuscript during a turn; look again when the turn ends.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    const d = await read($, pane)
    void (async () => {
      await load($, cfg, 'overview')
      if (d.tab !== 'overview' && d.tab !== 'overleaf') await load($, cfg, d.tab)
    })()
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const d = await read($, pane)
    const o = d.overview
    const busy = d.busy !== undefined
    const err = d.errors[d.tab]

    const tabs = (
      <Box flexDirection="row" gap={1} flexWrap="wrap">
        {TABS.map(t => (
          <Button key={`tab-${t.id}`} variant={t.id === d.tab ? 'primary' : 'secondary'} onPress={() => showTab($, cfg, t.id)}>
            {t.label}
          </Button>
        ))}
      </Box>
    )
    const header = (
      <Box flexDirection="row" justifyContent="space-between" gap={1}>
        <Text dimColor wrap="truncate-end">{o?.projectDir || 'Acadus'}</Text>
        <Button key="refresh" onPress={() => load($, cfg, d.tab)}>Refresh</Button>
      </Box>
    )
    const frame = (content: RenderChildren) => {
      const body = content === LOADING ? <Text dimColor>Loading...</Text> : content
      return (
      <Box flexDirection="column" gap={1}>
        {header}
        {tabs}
        {d.message && <Text color={d.message.includes('failed') ? 'error' : 'success'}>{d.message}</Text>}
        {err && <Text color="error">{err}</Text>}
        {err && content === LOADING ? null : body}
      </Box>
      )
    }

    if (o && !o.initialized && d.tab === 'overview') {
      return frame(
        <Box flexDirection="column" gap={1}>
          <Text>This folder is not an Acadus project yet.</Text>
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Text dimColor>Set it up with a manuscript, a manifest and an example producer.</Text>
            <Button key="init" variant="primary" onPress={() => ask($, 'Set up this folder as an Acadus project (acadus_initialize_project). Ask me which venue template to use first.')}>
              Ask Claude to set up
            </Button>
          </Box>
        </Box>,
      )
    }

    switch (d.tab) {
      case 'overview': {
        if (!o) return frame(LOADING)
        const total = staleCount(o)
        return frame(
          <Box flexDirection="column" gap={1}>
            <Text>
              {o.producers} producers, {o.artifacts} results. PDF {o.pdfCurrent === true ? 'up to date' : o.pdfCurrent === false ? 'out of date' : 'not built'}.
            </Text>
            <Box flexDirection="row" justifyContent="space-between" gap={1}>
              {total === 0 ? <Text color="success">Every result in the manuscript is up to date.</Text> : <Text bold>{total} stale results</Text>}
              <Box flexDirection="row" gap={1}>
                {total > 0 && (
                  <Button key="all" variant="primary" dimColor={busy} onPress={() => regenerate($, cfg, null)}>
                    {d.busy === 'regenerating' ? 'Regenerating...' : 'Regenerate all'}
                  </Button>
                )}
                <Button key="compile" dimColor={busy} onPress={() => compile($, cfg)}>
                  {d.busy === 'compiling' ? 'Compiling...' : 'Compile PDF'}
                </Button>
              </Box>
            </Box>
            {o.stale.map(g => (
              <Box key={`p-${g.producerId}`} flexDirection="row" justifyContent="space-between" gap={1}>
                <Box flexDirection="column">
                  <Text bold>{g.producerId}</Text>
                  <Text dimColor>
                    {g.artifactIds.length} stale, {reasonText(g.reasons)}
                  </Text>
                </Box>
                <Box flexDirection="row" gap={1}>
                  <Button key={`why-${g.producerId}`} onPress={() => ask($, `Explain why the results of the producer ${g.producerId} are stale (acadus_explain_freshness).`)}>
                    Why?
                  </Button>
                  <Button key={`r-${g.producerId}`} dimColor={busy} onPress={() => regenerate($, cfg, g.producerId)}>
                    {d.busy === `regenerating ${g.producerId}` ? 'Running...' : 'Regenerate'}
                  </Button>
                </Box>
              </Box>
            ))}
            {d.changed && (
              <Box flexDirection="row" justifyContent="space-between" gap={1}>
                <Text dimColor wrap="truncate-end">
                  Changed: {d.changed.artifacts.slice(0, 6).join(', ')}{d.changed.artifacts.length > 6 ? `, and ${d.changed.artifacts.length - 6} more` : ''}
                </Text>
                <Button key="checktext" variant="primary" onPress={async () => {
                  await ask($, `I regenerated ${d.changed!.producers.join(', ')} and these results changed: ${d.changed!.artifacts.join(', ')}. Find where the manuscript uses them (acadus_list_artifacts), read each sentence, and propose a fix for any claim the new values no longer support. Do not edit before I agree.`)
                  await update($, pane, x => ({ ...x, changed: undefined }))
                }}>
                  Ask Claude to check the text
                </Button>
              </Box>
            )}
            {o.problems.length > 0 && (
              <Box flexDirection="column">
                <Text bold color="warning">Problems</Text>
                {o.problems.slice(0, 8).map((p, i) => (
                  <Text key={`pr-${i}`}>{p}</Text>
                ))}
              </Box>
            )}
            {o.nextSteps.length > 0 && (
              <Box flexDirection="column">
                <Text bold>Next steps</Text>
                {o.nextSteps.slice(0, 5).map((s, i) => (
                  <Text key={`ns-${i}`} dimColor>{stepText(s)}</Text>
                ))}
              </Box>
            )}
          </Box>,
        )
      }

      case 'results': {
        const list = d.results
        if (!list) return frame(LOADING)
        const room = Math.max(5, (e.viewport?.rows ?? 40) - 12)
        const sorted = [...list].sort((a, b) => Number(a.status === 'fresh') - Number(b.status === 'fresh'))
        return frame(
          <Box flexDirection="column">
            <Text dimColor>
              {list.length} results, {list.filter(a => a.status !== 'fresh').length} stale. Stale ones first.
            </Text>
            {sorted.slice(0, room).map(a => (
              <Box key={`a-${a.id}`} flexDirection="row" justifyContent="space-between" gap={1}>
                <Text color={a.status === 'fresh' ? undefined : 'warning'} wrap="truncate-end">
                  {a.id} <Text dimColor>({a.producerId ?? 'no producer'})</Text>
                </Text>
                <Text dimColor={a.status === 'fresh'}>{a.kind === 'figure' ? 'figure' : (a.currentValue ?? 'no value')}</Text>
              </Box>
            ))}
            {sorted.length > room && <Text dimColor>and {sorted.length - room} more</Text>}
          </Box>,
        )
      }

      case 'runs': {
        const runs = d.runs
        if (!runs) return frame(LOADING)
        return frame(
          <Box flexDirection="column" gap={1}>
            {runs.length === 0 && <Text dimColor>No runs yet. Regenerate a producer to make one.</Text>}
            <Box flexDirection="column">
              {runs.slice(0, 12).map(r => (
                <Box key={`run-${r.runId}`} flexDirection="row" justifyContent="space-between" gap={1}>
                  <Text color={r.succeeded ? undefined : 'error'} wrap="truncate-end">
                    {r.producerId} <Text dimColor>{r.state}, {ago(r.timestamp)}{r.durationMs !== null ? `, ${(r.durationMs / 1000).toFixed(1)}s` : ''}</Text>
                  </Text>
                  {(r.hasStdout || r.hasStderr) && (
                    <Button key={`log-${r.runId}`} onPress={() => readLog($, cfg, r)}>Log</Button>
                  )}
                </Box>
              ))}
            </Box>
            {d.log && (
              <Box flexDirection="column">
                <Text bold>
                  {d.log.runId} ({d.log.stream})
                </Text>
                <Text dimColor>{d.log.text.slice(-2000)}</Text>
              </Box>
            )}
          </Box>,
        )
      }

      case 'citations': {
        const c = d.citations
        if (!c) return frame(LOADING)
        const problems = (c.check?.entries ?? []).filter(x => x.status === 'mismatch' || x.status === 'not_found')
        const counts = new Map<string, number>()
        for (const x of c.check?.entries ?? []) counts.set(x.status, (counts.get(x.status) ?? 0) + 1)
        return frame(
          <Box flexDirection="column" gap={1}>
            <Text>
              {c.files.length ? c.files.join(', ') : 'No .bib file declared'}. {c.tracked} references come from Zotero.
            </Text>
            <Box flexDirection="row" justifyContent="space-between" gap={1}>
              <Text dimColor>Looks up every entry in Crossref, OpenAlex and arXiv.</Text>
              <Button key="cite" variant="primary" dimColor={busy || c.files.length === 0} onPress={() => checkCitations($, cfg)}>
                {d.busy === 'checking citations' ? 'Checking...' : 'Check citations'}
              </Button>
            </Box>
            {c.check && (
              <Text>
                {[...counts.entries()].map(([k, v]) => `${v} ${k.replace('_', ' ')}`).join(', ')}
                {c.check.offline ? ' (offline)' : ''}
              </Text>
            )}
            {problems.slice(0, 12).map(x => (
              <Box key={`c-${x.key}`} flexDirection="column">
                <Text color="warning">
                  {x.key} <Text dimColor>{x.status.replace('_', ' ')}</Text>
                </Text>
                {x.reason && <Text dimColor>{x.reason}</Text>}
              </Box>
            ))}
            {problems.length > 0 && (
              <Button key="fixcite" onPress={() => ask($, `Look at the citation problems in my .bib file (${problems.map(p => p.key).join(', ')}) and propose fixes. Do not change the file before I agree.`)}>
                Ask Claude to fix these
              </Button>
            )}
          </Box>,
        )
      }

      case 'overleaf': {
        if (!o) return frame(LOADING)
        if (!o.overleafConnected) {
          return frame(
            <Box flexDirection="column" gap={1}>
              <Text>The manuscript is not linked to an Overleaf project.</Text>
              <Box flexDirection="row" justifyContent="space-between" gap={1}>
                <Text dimColor>Linking needs the project's git URL and a git token from Overleaf.</Text>
                <Button key="olc" onPress={() => ask($, 'Help me link this manuscript to my Overleaf project (acadus_overleaf_connect).')}>
                  Ask Claude to link
                </Button>
              </Box>
            </Box>,
          )
        }
        const conflicts = d.overleaf?.conflicts ?? []
        return frame(
          <Box flexDirection="column" gap={1}>
            <Box flexDirection="row" justifyContent="space-between" gap={1}>
              <Text>Linked to Overleaf{d.overleaf?.lastSync ? `, last ${d.overleaf.lastSync}` : ''}.</Text>
              <Box flexDirection="row" gap={1}>
                <Button key="pull" dimColor={busy} onPress={() => overleaf($, cfg, 'pull')}>
                  {d.busy === 'pulling from Overleaf' ? 'Pulling...' : 'Pull'}
                </Button>
                <Button key="push" variant="primary" dimColor={busy} onPress={() => overleaf($, cfg, 'push')}>
                  {d.busy === 'pushing to Overleaf' ? 'Pushing...' : 'Push'}
                </Button>
              </Box>
            </Box>
            <Text dimColor>Push merges Overleaf's changes first. Files changed on both sides are not pushed.</Text>
            {conflicts.length > 0 && (
              <Box flexDirection="column" gap={1}>
                <Text bold color="warning">Changed on both sides</Text>
                {conflicts.map(c => (
                  <Text key={`olx-${c}`}>{c}</Text>
                ))}
                <Button key="olr" onPress={() => ask($, `Overleaf and my local manuscript both changed ${conflicts.join(', ')}. Pull again, show me each conflict (acadus_overleaf_show_conflict) and resolve them only after I decide.`)}>
                  Ask Claude to review
                </Button>
              </Box>
            )}
          </Box>,
        )
      }

      case 'experiments': {
        const list = d.experiments
        if (!list) return frame(LOADING)
        return frame(
          <Box flexDirection="column" gap={1}>
            {list.length === 0 && (
              <Box flexDirection="row" justifyContent="space-between" gap={1}>
                <Text dimColor>No experiments yet. An experiment is a sweep over a producer's parameters.</Text>
                <Button key="newexp" onPress={() => ask($, 'Help me design an Acadus experiment (a parameter sweep) for one of my producers. Start by listing the producers and their parameters.')}>
                  Ask Claude to plan one
                </Button>
              </Box>
            )}
            {list.map(x => (
              <Box key={`x-${x.id}`} flexDirection="row" justifyContent="space-between" gap={1}>
                <Box flexDirection="column">
                  <Text bold color={x.valid ? undefined : 'error'}>{x.id}</Text>
                  <Text dimColor>
                    {x.valid
                      ? `${x.state ?? 'unknown'}, ${x.finished}/${x.planned ?? '?'} finished${x.running ? `, ${x.running} running` : ''}${x.failed ? `, ${x.failed} failed` : ''}`
                      : x.problems.join('; ')}
                  </Text>
                </Box>
                {x.valid && (
                  <Box flexDirection="row" gap={1}>
                    {x.state === 'running' ? (
                      <Button key={`xc-${x.id}`} dimColor={busy} onPress={() => runExperiment($, cfg, x.id, true)}>Cancel</Button>
                    ) : (
                      <Button key={`xr-${x.id}`} dimColor={busy} onPress={() => runExperiment($, cfg, x.id, false)}>
                        {x.state === 'complete' ? 'Run again' : 'Run'}
                      </Button>
                    )}
                    <Button key={`xa-${x.id}`} onPress={() => ask($, `Compare the configurations of the experiment ${x.id} (acadus_experiment_compare) and tell me what the results show.`)}>
                      Compare
                    </Button>
                  </Box>
                )}
              </Box>
            ))}
          </Box>,
        )
      }

      case 'literature': {
        const k = d.literature
        if (!k) return frame(LOADING)
        if (!k.present) {
          return frame(
            <Box flexDirection="row" justifyContent="space-between" gap={1}>
              <Text>This project has no knowledge base yet.</Text>
              <Button key="kbc" onPress={() => ask($, 'Create a knowledge base for this project (acadus_kb_create) and tell me how to add my papers.')}>
                Ask Claude to create one
              </Button>
            </Box>,
          )
        }
        return frame(
          <Box flexDirection="column" gap={1}>
            <Text>
              <Text bold>{k.name ?? 'Knowledge base'}</Text> in {k.path}: {k.papers ?? 0} papers, {k.openProposals ?? 0} open proposals.
            </Text>
            <Box flexDirection="row" justifyContent="space-between" gap={1}>
              <Text dimColor>A sync reads new papers with a model and costs money; the estimate is free.</Text>
              <Box flexDirection="row" gap={1}>
                <Button key="plan" dimColor={busy} onPress={() => planSync($, cfg)}>
                  {d.busy === 'estimating a sync' ? 'Estimating...' : 'Estimate sync'}
                </Button>
                <Button key="sync" onPress={() => ask($, 'Sync my knowledge base (acadus_kb_plan_sync first, then acadus_kb_sync). Show me the estimate and wait for my yes before spending anything.')}>
                  Sync with Claude
                </Button>
              </Box>
            </Box>
            {k.plan && <Text dimColor>{k.plan}</Text>}
            {k.nextSteps.map((s, i) => (
              <Text key={`kn-${i}`} dimColor>{stepText(s)}</Text>
            ))}
            <Button key="kbask" onPress={() => ask($, 'What does my knowledge base say about ')}>Ask the literature</Button>
          </Box>,
        )
      }
    }
  })
}
