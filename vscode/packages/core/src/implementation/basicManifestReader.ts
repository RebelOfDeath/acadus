import { parse as parseYaml } from 'yaml';
import { describeIssues } from '../schemas/common';
import { manifestProducerV1Schema, manifestProducerV2Schema } from '../schemas/manifest';
import type { JsonObject } from '../model/json';
import type { ArtifactDecl, Producer, ProducerTest } from '../model/provenance';
import type { ManifestReader, ManifestReading } from './seams';

/**
 * A manifest reader built on the zod schemas of `schemas/manifest.ts`, enough for the implementation flow:
 * which producers exist, where their scripts are, which idea versions they test, and what is wrong with the
 * file. It stands in until workstream C2's parser (Kotlin: `ArtifactManifestParser`) is registered under
 * {@link ManifestReaderKey}. It skips a bad producer and reports it, as the Kotlin parser does.
 */
export class BasicManifestReader implements ManifestReader {
  parse(text: string, path: string): ManifestReading {
    const problems: string[] = [];
    let document: unknown;
    try {
      document = parseYaml(text, { uniqueKeys: false });
    } catch (error) {
      return {
        producers: [],
        problems: [`${path}: ${(error as Error).message.split('\n')[0] ?? 'invalid YAML'}`],
      };
    }
    if (document === null || document === undefined) return { producers: [], problems: [] };
    if (typeof document !== 'object' || Array.isArray(document)) {
      return { producers: [], problems: [`${path}: the manifest must be a mapping`] };
    }
    const root = document as Record<string, unknown>;
    const version = root['version'];
    if (version !== 1 && version !== 2) {
      return {
        producers: [],
        problems: [`${path}: unsupported manifest version '${String(version)}'`],
      };
    }
    const entries = root['producers'];
    if (entries === null || entries === undefined) return { producers: [], problems: [] };
    if (!Array.isArray(entries)) {
      return { producers: [], problems: [`${path}: 'producers' must be a list`] };
    }
    const schema = version === 1 ? manifestProducerV1Schema : manifestProducerV2Schema;
    const producers: Producer[] = [];
    const seen = new Set<string>();
    entries.forEach((entry: unknown, index) => {
      const checked = schema.safeParse(entry);
      const label = `producers[${index}]${hasId(entry) ? ` '${entry.id}'` : ''}`;
      if (!checked.success) {
        problems.push(`${label}: ${describeIssues(checked.error.issues).join('; ')}`);
        return;
      }
      const raw = checked.data as Record<string, unknown>;
      const id = String(raw['id']);
      if (seen.has(id)) {
        problems.push(`${label}: duplicate producer id '${id}'`);
        return;
      }
      seen.add(id);
      producers.push(toProducer(raw));
    });
    return { producers, problems };
  }
}

function hasId(entry: unknown): entry is { id: string } {
  return (
    typeof entry === 'object' &&
    entry !== null &&
    typeof (entry as { id?: unknown }).id === 'string'
  );
}

function list(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function asObject(value: unknown): JsonObject | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : null;
}

function kindOf(entry: JsonObject): string {
  const kind = entry['kind'];
  return typeof kind === 'string' ? kind.toLowerCase() : '';
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function artifactsOf(value: unknown): ArtifactDecl[] {
  if (!Array.isArray(value)) return [];
  const out: ArtifactDecl[] = [];
  for (const item of value as unknown[]) {
    const entry = asObject(item);
    if (!entry) continue;
    if (kindOf(entry) === 'values') {
      const prefix = text(entry['prefix']) ?? '';
      const entries = asObject(entry['entries']) ?? {};
      for (const [key, sub] of Object.entries(entries)) {
        const subObject = asObject(sub);
        out.push({
          id: `${prefix}${key}`,
          kind: 'value',
          path: text(entry['path']) ?? '',
          selector: text(subObject?.['selector']) ?? null,
          format: text(subObject?.['format']) ?? null,
        });
      }
      continue;
    }
    out.push({
      id: text(entry['id']) ?? '',
      kind: kindOf(entry) === 'figure' ? 'figure' : 'value',
      path: text(entry['path']) ?? '',
      selector: text(entry['selector']) ?? null,
      format: text(entry['format']) ?? null,
    });
  }
  return out;
}

function toProducer(raw: Record<string, unknown>): Producer {
  const run = asObject(raw['run']);
  const python = run !== null && run['kind'] === 'python';
  const scriptText = python ? text(run['script']) : text(raw['script']);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(asObject(raw['env']) ?? {})) {
    env[key] = typeof value === 'string' ? value : JSON.stringify(value);
  }
  const tests: ProducerTest[] = [];
  for (const item of Array.isArray(raw['tests']) ? (raw['tests'] as unknown[]) : []) {
    const entry = asObject(item);
    if (!entry) continue;
    tests.push({
      idea: text(entry['idea']) ?? '',
      version: Number(entry['version']),
      ...(typeof entry['kb'] === 'string' ? { kb: entry['kb'] } : {}),
    });
  }
  const producer: Producer = {
    id: String(raw['id']),
    script: scriptText ?? '',
    interpreter:
      (python ? text(run['interpreter']) : undefined) ?? text(raw['interpreter']) ?? 'project',
    inputs: list(raw['inputs']),
    artifacts: artifactsOf(raw['artifacts']),
    args: python ? list(run['args']).concat(list(raw['args'])) : list(raw['args']),
    env,
    cwd: text(raw['cwd']) ?? null,
    tests,
  };
  if (run !== null) producer.run = run;
  const params = asObject(raw['params']);
  if (params !== null) producer.params = params;
  const style = text(raw['params_style']);
  if (style !== undefined) producer.paramsStyle = style;
  const target = text(raw['target']);
  if (target !== undefined) producer.target = target;
  return producer;
}
