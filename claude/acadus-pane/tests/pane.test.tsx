import { expect, test } from 'claude-code/testing'

import { planText, regenSummary, stepText } from '../hooks/register'

const PANE = {
  plugin: 'acadus-pane',
  component: 'Pane',
  requestId: 'acadus',
  props: {
    title: 'Acadus',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const STATUS = {
  acadusEnabled: true,
  projectDir: '/work/iris',
  producerCount: 2,
  artifactCount: 3,
  staleArtifacts: [
    { artifactId: 'acc', producerId: 'train', reason: 'input_changed' },
    { artifactId: 'f1', producerId: 'train', reason: 'input_changed' },
  ],
  problems: [],
  pdfCurrent: false,
  overleafConnected: false,
  nextSteps: ['2 artifact(s) are stale: acadus_regenerate_all_stale reruns their producers in dependency order.'],
}

/** Stands for the Acadus CLI: answers `acadus tool <name> <json>` from `answers`, and records each call. */
function fakeCli(on: any, answers: Record<string, unknown>, calls: string[][] = []) {
  on('command.register', () => ({ value: { command: 'acadus' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('process.run', (_: unknown, e: any) => {
    calls.push([...e.argv])
    const name = e.argv[2] as string
    const answer = answers[name]
    if (answer === undefined) return { value: { exitCode: 1, stdout: '', stderr: `acadus: no fake for ${name}` } }
    // A string stands for a tool that answers with plain text, as read_run_log does.
    return { value: { exitCode: 0, stdout: typeof answer === 'string' ? answer : JSON.stringify(answer), stderr: '' } }
  })
  return calls
}

test('the overview groups stale results by producer, on every surface', async ($, on) => {
  fakeCli(on, { status: STATUS })
  await $.session.start({ cwd: '/work/iris', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /stale results/ }))?.text).toBe('2 stale results')
    expect((await ui.find({ type: 'Text', text: /inputs changed/ }))?.text).toBe('2 stale, inputs changed')
    expect((await ui.find({ type: 'Text', text: /artifact\(s\) are stale/ }))?.text).toBe('2 artifact(s) are stale.')
    await ui.unmount()
  }
})

test('Regenerate reruns that producer through the CLI and reloads', async ($, on) => {
  const regenerated = { runs: [{ producerId: 'train', succeeded: true, changedArtifacts: ['acc', 'f1'] }] }
  const calls = fakeCli(on, { status: STATUS, regenerate: regenerated, list_artifacts: { artifacts: [] }, list_runs: { runs: [] } })
  const filled: string[] = []
  on('prompt.fill', (_: unknown, e: any) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  await $.session.start({ cwd: '/work/iris', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'r-train' })

  const regen = calls.find(c => c[2] === 'regenerate')
  expect(regen).toEqual(['acadus', 'tool', 'regenerate', '{"producerId":"train"}'])
  expect((await ui.find({ type: 'Text', text: /Regenerated/ }))?.text).toBe('Regenerated train: 2 results changed.')

  // The numbers in the PDF follow by themselves; the words around them are for Claude to check.
  await ui.press({ key: 'checktext' })
  expect(filled[0]).toContain('acc, f1')
  await ui.unmount()
})

test('the Runs tab lists runs and shows a log', async ($, on) => {
  fakeCli(on, {
    status: STATUS,
    list_runs: { runs: [{ runId: 'train-1', producerId: 'train', state: 'failed', succeeded: false, timestamp: '2026-01-01T00:00:00Z', durationMs: 1500, hasStdout: false, hasStderr: true }] },
    read_run_log: 'Traceback: boom',
  })
  await $.session.start({ cwd: '/work/iris', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'tab-runs' })
  expect(await ui.find({ type: 'Text', text: /^train/ })).toBeDefined()
  await ui.press({ key: 'log-train-1' })
  expect((await ui.find({ type: 'Text', text: /Traceback/ }))?.text).toBe('Traceback: boom')
  await ui.unmount()
})

test('a CLI that cannot start says how to install it', async ($, on) => {
  on('command.register', () => ({ value: { command: 'acadus' } }))
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('process.run', () => {
    throw new Error('ENOENT')
  })
  await $.session.start({ cwd: '/x', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /npm install -g @acadus\/cli/ }))).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Loading/ })).toBeUndefined()
  await ui.unmount()
})

test('next steps read without tool names', () => {
  expect(stepText('The PDF is out of date with the manuscript: acadus_compile_manuscript.')).toBe('The PDF is out of date with the manuscript.')
  expect(stepText('Call acadus_initialize_project to scaffold this repository as an Acadus project.')).toBe('Scaffold this repository as an Acadus project.')
  expect(stepText('Register a producer script with acadus_register_producer (acadus_detect_artifacts suggests its outputs).')).toBe('Register a producer script.')
  expect(stepText('Compile the paper.')).toBe('Compile the paper.')
})

test('a sync estimate and a regeneration read as sentences', () => {
  expect(planText({ papers: 0, cards: 6, estimatedCostUsd: 0.5889, budgetUsd: 5 })).toBe('0 new papers, 6 cards to compute, about $0.59 (budget $5).')
  expect(regenSummary({ runs: [{ producerId: 'eda', succeeded: true, changedArtifacts: [] }, { producerId: 'train', succeeded: false }] }).message).toBe(
    'Regenerated eda: no result changed. train failed; see Runs.',
  )
})
