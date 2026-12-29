import { describe, expect, it } from 'vitest';
import { buildPresentation, type PresentationData } from '../../src/slides/present/build';

const EVIL = '</script><img src=x onerror=alert(1)>\u2028<!--';
const data: PresentationData = {
  title: EVIL,
  ratio: 16 / 9,
  images: ['data:image/png;base64,AA=='],
  slides: [
    { pages: [0], title: EVIL, notes: EVIL, transition: 'transfade', text: EVIL, links: [] },
  ],
  total: 1,
  start: 0,
};

describe('the presentation file', () => {
  const html = buildPresentation(data, 'n0nce');

  it('lets no text of the document become markup or end the script', () => {
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).not.toContain('<img src=x');
    const script = html.split('<script')[1];
    expect(script).not.toContain('\u2028');
    expect(script).not.toContain('<!--');
  });

  it('allows only its own script and loads nothing', () => {
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("script-src 'nonce-n0nce'");
    expect(html).not.toMatch(/(?:src|href)="https?:/);
  });

  it('keeps the data as it was', () => {
    const json = /\)\((\{[\s\S]*\}), window\);<\/script>/.exec(html)![1]!;
    expect(JSON.parse(json)).toEqual(data);
  });
});
