import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Audit A, SUP-01 and SUP-02: the Initialize form's template select and checkboxes never change its values in
// a real VS Code window. The shared kit components listen for `vsc-change`, and the installed
// @vscode-elements/elements 2.5.1 dispatches a plain `change` event instead. These tests read both sides, so
// they need no browser. They passed once the kit listened to `change`, the event the elements send.

const root = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const dist = path.join(root, 'node_modules/@vscode-elements/elements/dist');

function names(source: string, pattern: RegExp): string[] {
  return Array.from(source.matchAll(pattern), (m) => m[1] ?? '');
}

function dispatched(file: string): string[] {
  const source = readFileSync(path.join(dist, file), 'utf8');
  return names(source, /new (?:Custom)?Event\('([\w-]+)'/g);
}

function listened(kitFile: string): string[] {
  const source = readFileSync(path.join(root, 'packages/webview-ui/src', kitFile), 'utf8');
  return names(source, /addEventListener\('([\w-]+)'/g);
}

describe('audit A: the kit listens for the events its elements send', () => {
  it('SUP-01: Checkbox listens to an event that vscode-checkbox dispatches', () => {
    const events = dispatched('vscode-checkbox/vscode-checkbox.js');
    expect(events.length).toBeGreaterThan(0);
    for (const name of listened('kit/components/Checkbox.tsx')) expect(events).toContain(name);
    // The table checkbox of the Register Producer form (E5) is its own component.
    for (const name of listened('forms/widgets.tsx')) expect(events).toContain(name);
  });

  it('SUP-01: Select listens to an event that vscode-single-select dispatches', () => {
    const events = [
      ...dispatched('vscode-single-select/vscode-single-select.js'),
      ...dispatched('includes/vscode-select/vscode-select-base.js'),
    ];
    expect(events.length).toBeGreaterThan(0);
    for (const name of listened('kit/components/Select.tsx')) expect(events).toContain(name);
  });

  it('SUP-01: the compact checkbox of the forms listens to an event that vscode-checkbox dispatches', () => {
    const events = dispatched('vscode-checkbox/vscode-checkbox.js');
    const listening = listened('forms/widgets.tsx');
    expect(listening.length).toBeGreaterThan(0);
    for (const name of listening) expect(events).toContain(name);
  });
});
