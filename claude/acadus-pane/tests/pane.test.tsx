import { expect, test } from 'claude-code/testing'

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
  nextSteps: ['Run `acadus regenerate --all-stale` to rerun the producers of stale results.'],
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
    return { value: { exitCode: 0, stdout: JSON.stringify(answer), stderr: '' } }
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
    await ui.unmount()
  }
})

test('Regenerate reruns that producer through the CLI and reloads', async ($, on) => {
  const calls = fakeCli(on, { status: STATUS, regenerate: { runs: [{}] }, list_artifacts: { artifacts: [] }, list_runs: { runs: [] } })
  await $.session.start({ cwd: '/work/iris', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'r-train' })

  const regen = calls.find(c => c[2] === 'regenerate')
  expect(regen).toEqual(['acadus', 'tool', 'regenerate', '{"producerId":"train"}'])
  expect((await ui.find({ type: 'Text', text: /Regenerated/ }))?.text).toBe('Regenerated train.')
  await ui.unmount()
})

test('the Runs tab lists runs and shows a log', async ($, on) => {
  fakeCli(on, {
    status: STATUS,
    list_runs: { runs: [{ runId: 'train-1', producerId: 'train', state: 'failed', succeeded: false, timestamp: '2026-01-01T00:00:00Z', durationMs: 1500, hasStdout: false, hasStderr: true }] },
    read_run_log: { text: 'Traceback: boom' },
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
  await ui.unmount()
})
