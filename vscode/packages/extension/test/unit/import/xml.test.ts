import { describe, expect, it } from 'vitest';
import { parseIdeaState } from '../../../src/import/ideaState';
import { MAX_XML_LENGTH, parseXml } from '../../../src/import/xml';

const BOM = String.fromCharCode(0xfeff);

function root(text: string) {
  const parsed = parseXml(text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.root;
}

describe('parseXml', () => {
  it('reads elements, attributes and nested children', () => {
    const doc = root(
      '<project version="4"><component name="A"><option name="x" value="1"/></component></project>',
    );
    expect(doc.name).toBe('project');
    expect(doc.attributes['version']).toBe('4');
    expect(doc.children[0]?.children[0]?.attributes).toEqual({ name: 'x', value: '1' });
  });

  it('skips the declaration, comments, processing instructions and a DOCTYPE', () => {
    const doc = root(
      '<?xml version="1.0" encoding="UTF-8"?>\n<!-- one -->\n<!DOCTYPE project>\n<project><!-- two --><?pi data?><a/></project>\n<!-- three -->',
    );
    expect(doc.children.map((c) => c.name)).toEqual(['a']);
  });

  it('decodes the predefined entities and numeric references in values and text', () => {
    const doc = root(
      '<p a="x &amp; y &lt;z&gt; &quot;q&quot; &apos;s&apos; &#65;&#x42;">1 &amp; 2</p>',
    );
    expect(doc.attributes['a']).toBe('x & y <z> "q" \'s\' AB');
    expect(doc.text).toBe('1 & 2');
  });

  it('leaves custom entities and invalid references as they are', () => {
    const doc = root('<p a="&custom; &#xD800; &#99999999;"/>');
    expect(doc.attributes['a']).toBe('&custom; &#xD800; &#99999999;');
  });

  it('reads CDATA, single-quoted values, unicode, spaces and astral characters', () => {
    const doc = root("<p a='pfad mit Leerzeichen/文件 🧪'><![CDATA[<raw & text>]]></p>");
    expect(doc.attributes['a']).toBe('pfad mit Leerzeichen/文件 🧪');
    expect(doc.text).toBe('<raw & text>');
  });

  it('reads a file with a byte order mark and CRLF line endings', () => {
    const doc = root(BOM + '<?xml version="1.0"?>\r\n<project>\r\n  <a x="1"/>\r\n</project>\r\n');
    expect(doc.children[0]?.attributes['x']).toBe('1');
  });

  it.each([
    ['empty input', ''],
    ['only whitespace', '  \n '],
    ['unclosed element', '<a><b></a>'],
    ['mismatched closing tag', '<a></b>'],
    ['unquoted attribute', '<a x=1/>'],
    ['attribute without value', '<a x/>'],
    ['unterminated attribute', '<a x="1/>'],
    ['"<" in an attribute', '<a x="<"/>'],
    ['content after the root', '<a/><b/>'],
    ['text only', 'hello'],
    ['unclosed comment', '<a><!-- x</a>'],
    ['unclosed CDATA', '<a><![CDATA[x</a>'],
    ['unclosed declaration', '<?xml version="1.0"'],
    ['truncated tag', '<project><component name="A"'],
  ])('returns an error and does not throw for %s', (_name, text) => {
    const parsed = parseXml(text);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error.length).toBeGreaterThan(0);
  });

  it('refuses deeply nested elements and oversized input', () => {
    expect(parseXml('<a>'.repeat(200) + '</a>'.repeat(200)).ok).toBe(false);
    expect(parseXml(`<a>${'x'.repeat(MAX_XML_LENGTH)}</a>`).ok).toBe(false);
  });

  it('names the line of a problem', () => {
    const parsed = parseXml('<a>\n<b>\n</a>');
    expect(parsed.ok ? '' : parsed.error).toMatch(/line 3/);
  });
});

describe('parseIdeaState', () => {
  it('reads options of a component and ignores everything else', () => {
    const parsed = parseIdeaState(`<project version="4">
      <component name="AcadusProjectSettings">
        <option name="manuscriptRoot" value="paper/" />
        <option name="empty" />
        <other name="x" value="y"/>
      </component>
      <component name="Other"><option name="a" value="b"/></component>
      <notacomponent name="N"/>
    </project>`);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect([...parsed.components.keys()]).toEqual(['AcadusProjectSettings', 'Other']);
    expect([...(parsed.components.get('AcadusProjectSettings')?.options ?? [])]).toEqual([
      ['manuscriptRoot', 'paper/'],
    ]);
  });

  it('reads list and map options', () => {
    const parsed = parseIdeaState(`<project><component name="C">
      <option name="l"><list><option value="a"/><option value="b &amp; c"/></list></option>
      <option name="m"><map><entry key="k" value="v"/><entry key="only-key"/></map></option>
    </component></project>`);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const options = parsed.components.get('C')?.options;
    expect(options?.get('l')).toEqual(['a', 'b & c']);
    expect(options?.get('m')).toEqual({ k: 'v' });
  });

  it('passes a parse error through', () => {
    expect(parseIdeaState('<project>').ok).toBe(false);
  });
});
