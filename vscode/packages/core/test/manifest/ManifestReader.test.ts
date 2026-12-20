import { describe, expect, it } from 'vitest';
import { ManifestReaderKey } from '../../src/implementation/seams';
import { registerImplementationServices } from '../../src/implementation';
import { ManifestReaderImpl, registerManifestServices } from '../../src/manifest';
import { createTestWorkspace } from '../../src/testing';

describe('ManifestReaderImpl (the seam of the implementation flow)', () => {
  const reader = new ManifestReaderImpl();

  it('reads producers and gives the problems as texts', () => {
    const result = reader.parse(
      'version: 1\nproducers:\n  - {id: a, script: a.py, artifacts: [{id: x, kind: image, path: x.png}]}\n  - {id: b}\n',
      '/p/.acadus/manifest.yaml',
    );
    expect(result.producers.map((p) => p.id)).toEqual(['a']);
    expect(result.problems).toEqual([
      "Artifact 'x' has invalid kind: image",
      "Producer 'b' missing 'script'",
    ]);
  });

  it('never throws: broken YAML, a list and an empty text', () => {
    expect(reader.parse('a: [unclosed', 'm').problems[0]).toMatch(/^Failed to read manifest: /);
    expect(reader.parse('- a\n', 'm').problems[0]).toMatch(/^Failed to read manifest: /);
    expect(reader.parse('', 'm')).toEqual({ producers: [], problems: [] });
  });

  it('reads a manifest with a byte order mark', () => {
    expect(
      reader.parse('﻿version: 1\nproducers:\n  - {id: a, script: a.py}\n', 'm').producers,
    ).toHaveLength(1);
  });

  it('is registered under the implementation key and composes with the implementation services', () => {
    const { workspace } = createTestWorkspace({ registrations: [registerManifestServices] });
    expect(workspace.get(ManifestReaderKey)).toBeInstanceOf(ManifestReaderImpl);
    const both = createTestWorkspace({
      registrations: [registerImplementationServices, registerManifestServices],
    });
    expect(both.workspace.get(ManifestReaderKey)).toBeInstanceOf(ManifestReaderImpl);
  });
});
