// Reads the values a form webview sends. The webview is not trusted: every field is checked and coerced, and
// anything that does not fit is dropped or replaced by a safe default, so a malformed message cannot reach a
// manifest write or a scaffold.
import type {
  DeclareArtifactValues,
  DeclaredArtifactValues,
  FeedbackValues,
  InitializeValues,
  RecordResultValues,
  RegisterProducerValues,
} from '@acadus/webview-ui/src/forms/types';

type Loose = Record<string, unknown>;

function isObject(value: unknown): value is Loose {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function nullableText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** `figure` stays a figure; anything else is a value, as in the plugin's table cell. */
export function artifactKind(value: unknown): 'figure' | 'value' {
  return typeof value === 'string' && value.toLowerCase() === 'figure' ? 'figure' : 'value';
}

/** The manuscript root the scaffold uses: blank means `paper` (InitializeAcadusProjectAction). */
export function effectiveManuscriptRoot(root: string): string {
  return root.trim() === '' ? 'paper' : root;
}

export function parseInitializeValues(
  raw: unknown,
  knownTemplateIds: readonly string[],
): InitializeValues | undefined {
  if (!isObject(raw)) return undefined;
  const requested = text(raw['paperTemplate'], 'plain');
  return {
    manuscriptRoot: text(raw['manuscriptRoot'], 'paper'),
    paperTemplate: knownTemplateIds.includes(requested) ? requested : 'plain',
    createExampleProducer: flag(raw['createExampleProducer'], false),
    initGit: flag(raw['initGit'], false),
    appendRequirements: flag(raw['appendRequirements'], true),
    gitignoreArtifacts: flag(raw['gitignoreArtifacts'], false),
    connectOverleaf: flag(raw['connectOverleaf'], false),
  };
}

function parseArtifact(raw: unknown): DeclaredArtifactValues | undefined {
  if (!isObject(raw)) return undefined;
  return {
    id: text(raw['id']).trim(),
    kind: artifactKind(raw['kind']),
    path: text(raw['path']).trim(),
    selector: nullableText(raw['selector']),
    format: nullableText(raw['format']),
  };
}

export function parseRegisterProducerValues(raw: unknown): RegisterProducerValues | undefined {
  if (!isObject(raw)) return undefined;
  const artifacts = Array.isArray(raw['artifacts'])
    ? raw['artifacts'].flatMap((entry) => {
        const artifact = parseArtifact(entry);
        return artifact ? [artifact] : [];
      })
    : [];
  return { producerId: text(raw['producerId']).trim(), artifacts };
}

export function parseDeclareArtifactValues(raw: unknown): DeclareArtifactValues | undefined {
  if (!isObject(raw)) return undefined;
  const artifact = parseArtifact(raw['artifact']);
  if (!artifact) return undefined;
  const extra = Array.isArray(raw['extraInputs'])
    ? raw['extraInputs']
        .filter((item): item is string => typeof item === 'string')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  return { producerId: text(raw['producerId']).trim(), artifact, extraInputs: extra };
}

export function parseRecordResultValues(
  raw: unknown,
  outcomes: readonly string[],
): RecordResultValues | undefined {
  if (!isObject(raw)) return undefined;
  const outcome = text(raw['outcome']);
  const statement = text(raw['statement']).trim();
  // The webview checks this too; the host does not trust it.
  if (!outcomes.includes(outcome) || statement === '') return undefined;
  return { outcome, statement, tests: text(raw['tests']).trim() };
}

export function parseFeedbackValues(raw: unknown, draftCount: number): FeedbackValues | undefined {
  if (!isObject(raw) || !Array.isArray(raw['drafts'])) return undefined;
  const seen = new Set<number>();
  const drafts: FeedbackValues['drafts'] = [];
  for (const entry of raw['drafts']) {
    if (!isObject(entry)) continue;
    const index = entry['index'];
    if (
      typeof index !== 'number' ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= draftCount ||
      seen.has(index)
    )
      continue;
    const statement = text(entry['statement']).trim();
    if (statement === '') continue;
    seen.add(index);
    drafts.push({
      index,
      label: text(entry['label']).trim(),
      statement,
      rationale: text(entry['rationale']).trim(),
    });
  }
  return { drafts };
}
