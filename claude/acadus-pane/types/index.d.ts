export type Tab = 'overview' | 'results' | 'runs' | 'citations' | 'overleaf' | 'experiments' | 'literature'

export type StaleGroup = { producerId: string; artifactIds: string[]; reasons: string[] }

export type Overview = {
  initialized: boolean
  projectDir: string
  producers: number
  artifacts: number
  stale: StaleGroup[]
  problems: string[]
  nextSteps: string[]
  pdfCurrent: boolean | null
  overleafConnected: boolean
}

export type Artifact = {
  id: string
  kind: string
  producerId: string | null
  status: string
  currentValue: string | null
}

export type Run = {
  runId: string
  producerId: string
  state: string
  succeeded: boolean
  timestamp: string
  durationMs: number | null
  hasStdout: boolean
  hasStderr: boolean
}

export type CiteEntry = { key: string; status: string; reason: string }
export type Citations = {
  files: string[]
  tracked: number
  check?: { status: string; entries: CiteEntry[]; offline: boolean }
}

export type Experiment = {
  id: string
  valid: boolean
  problems: string[]
  producer: string | null
  state: string | null
  planned: number | null
  finished: number
  running: number
  failed: number
}

export type Literature = {
  present: boolean
  name: string | null
  path: string | null
  papers: number | null
  openProposals: number | null
  nextSteps: string[]
  plan?: string
}

/** What the pane shows. A tab's part is loaded when the tab opens and kept until it is refreshed. */
export type PaneData = {
  tab: Tab
  overview?: Overview
  results?: Artifact[]
  runs?: Run[]
  log?: { runId: string; stream: string; text: string }
  citations?: Citations
  overleaf?: { lastSync?: string; conflicts: string[] }
  experiments?: Experiment[]
  literature?: Literature
  /** An error per tab, from the last time it was loaded. */
  errors: Partial<Record<Tab, string>>
  /** The action that is running now; one at a time. */
  busy?: string
  /** The outcome of the last action. */
  message?: string
  /** Results the last regeneration from the pane changed, for Claude to check the text around them. */
  changed?: { producers: string[]; artifacts: string[] }
}

declare module 'claude-code' {
  interface PluginState {
    'acadus-pane': { pane: Shaped<PaneData> }
  }
}
