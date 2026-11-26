import { existsSync } from 'node:fs';
import { cp, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'yaml';
import type { AcadusWorkspace, ServiceRegistration } from '../../src/contracts';
import { registerLatexServices } from '../../src/latex';
import type { ArtifactDecl, Producer } from '../../src/model/provenance';
import {
  FileDocuments,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  SystemClock,
} from '../../src/node';
import { createTestWorkspace, sourceResources, type TestPlatform } from '../../src/testing';

/** The path of `name` on this machine, or `undefined`. */
export async function toolPath(name: string): Promise<string | undefined> {
  return await new NodeProcessRunner(new NodeEnvironment()).findExecutable(name);
}

export interface RealTools {
  latexmk: boolean;
  pdflatex: boolean;
  biber: boolean;
  synctex: boolean;
  pdftotext: boolean;
}

export async function detectTools(): Promise<RealTools> {
  const [latexmk, pdflatex, biber, synctex, pdftotext] = await Promise.all(
    ['latexmk', 'pdflatex', 'biber', 'synctex', 'pdftotext'].map(toolPath),
  );
  return {
    latexmk: latexmk !== undefined,
    pdflatex: pdflatex !== undefined,
    biber: biber !== undefined,
    synctex: synctex !== undefined,
    pdftotext: pdftotext !== undefined,
  };
}

/** A workspace over a real folder: real file system, documents, processes and clock; everything else a double. */
export function realWorkspace(
  root: string,
  registrations: readonly ServiceRegistration[] = [],
  homeDir?: string,
): { workspace: AcadusWorkspace; platform: TestPlatform } {
  const fs = new NodeFileSystem();
  // `homeDir` keeps the biber thin copy cache of a test out of the real user cache.
  const env = new NodeEnvironment(homeDir === undefined ? {} : { homeDir });
  return createTestWorkspace({
    root,
    platform: {
      fs,
      documents: new FileDocuments(fs),
      process: new NodeProcessRunner(env),
      env,
      clock: new SystemClock(),
      resources: sourceResources(),
    },
    registrations: [registerLatexServices, ...registrations],
  });
}

/** The text of a PDF through `pdftotext`, with line breaks and hyphenation left as the tool prints them. */
export async function pdfText(pdf: string): Promise<string> {
  const result = await new NodeProcessRunner(new NodeEnvironment()).run({
    argv: ['pdftotext', pdf, '-'],
  });
  return result.stdout.replace(/\s+/g, ' ');
}

/**
 * The example project of the plugin, which the tests copy into a temporary folder. Found from the
 * `ACADUS_PLUGIN_DIR` variable, else by walking up from this file to a folder that has `acadus-plugin`
 * next to it (the layout of the Acadus working folder, in the main checkout and in a worktree).
 */
function findIrisExample(): string {
  const relative = path.join('acadus-plugin', 'examples', 'iris-classification');
  const fromEnv = process.env['ACADUS_PLUGIN_DIR'];
  if (fromEnv) return path.join(fromEnv, 'examples', 'iris-classification');
  let dir = import.meta.dirname;
  for (;;) {
    const candidate = path.join(dir, relative);
    if (existsSync(path.join(candidate, 'paper', 'main.tex'))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return path.join(dir, relative);
    dir = parent;
  }
}

export const IRIS_EXAMPLE = findIrisExample();

export async function copyIris(into: string): Promise<void> {
  await mkdir(into, { recursive: true });
  for (const entry of [
    'paper',
    'results',
    'figures',
    'data',
    'scripts',
    'acadus-values.tex',
    '.acadus',
  ]) {
    await cp(path.join(IRIS_EXAMPLE, entry), path.join(into, entry), { recursive: true });
  }
}

interface ManifestArtifact {
  id?: string;
  kind: 'figure' | 'value' | 'values';
  path: string;
  selector?: string;
  format?: string;
  prefix?: string;
  entries?: Record<string, { selector: string; format?: string }>;
}

/** Producers of a manifest, expanding the `kind: values` shorthand (one value artifact per entry). */
export function producersFromManifest(yamlText: string): Producer[] {
  const manifest = parse(yamlText) as {
    producers: { id: string; script: string; inputs?: string[]; artifacts: ManifestArtifact[] }[];
  };
  return manifest.producers.map((p) => {
    const artifacts: ArtifactDecl[] = [];
    for (const a of p.artifacts) {
      if (a.kind === 'values') {
        for (const [key, entry] of Object.entries(a.entries ?? {})) {
          artifacts.push({
            id: `${a.prefix ?? ''}${key}`,
            kind: 'value',
            path: a.path,
            selector: entry.selector,
            format: entry.format ?? null,
          });
        }
      } else {
        artifacts.push({
          id: a.id as string,
          kind: a.kind,
          path: a.path,
          selector: a.selector ?? null,
          format: a.format ?? null,
        });
      }
    }
    return {
      id: p.id,
      script: p.script,
      interpreter: 'project',
      inputs: p.inputs ?? [],
      artifacts,
      args: [],
      env: {},
      tests: [],
    };
  });
}
