import { describe, expect, it } from 'vitest';
import { referencedValues, substituteValues, valueDefinitions } from '../../src/tikz/values';

const values = new Map([
  ['acc', '93.3\\%'],
  ['eda_n', '150'],
]);

describe('generated values in pictures', () => {
  it('finds each id once', () => {
    const text = '\\acadusvalue{eda_n} \\acadusvalue {acc} \\acadusvalue{acc}';
    expect(referencedValues(text)).toEqual(['acc', 'eda_n']);
  });

  it('writes known values in place of the macro and leaves the others', () => {
    expect(substituteValues('a \\acadusvalue{acc} b \\acadusvalue{none}', values)).toBe(
      'a {93.3\\%} b \\acadusvalue{none}',
    );
  });

  it('defines the macro for the ids that are used and have a value', () => {
    const definition = valueDefinitions(['acc', 'none'], values);
    expect(definition).toBe(
      '\\newcommand{\\acadusvalue}[1]{\\ifthenelse{\\equal{#1}{acc}}{93.3\\%}{??}}',
    );
    expect(valueDefinitions([], values)).toBe('\\newcommand{\\acadusvalue}[1]{??}');
  });
});
