import { describe, expect, it } from 'vitest';
import { KbUpstreams } from '../../src/kb';

const toml = `# my notes on this knowledge base
[kb]
name = "Personal"

[provider]
kind = "claude-cli"   # the default

[[upstreams]]
name = "lab"
path = "../lab-kb"

# the team's knowledge base
[[upstreams]]
name = "hall"
url = "https://kb.example.org/kb/hall"
token_env = "ACADUS_PAT_KB_EXAMPLE_ORG"   # exported in ~/.zshrc

[federation]
upstreams_max_mb = 200
`;

/** Kotlin: `KbUpstreamsTest`. */
describe('KbUpstreams', () => {
  it('reads entries in file order', () => {
    const ups = KbUpstreams.parse(toml);
    expect(ups.map((u) => u.name)).toEqual(['lab', 'hall']);
    expect(ups[0]?.path).toBe('../lab-kb');
    expect(ups[0]?.url).toBeUndefined();
    expect(ups[1]?.url).toBe('https://kb.example.org/kb/hall');
    expect(ups[1]?.tokenEnv).toBe('ACADUS_PAT_KB_EXAMPLE_ORG');
  });

  it('finds none in a knowledge base without upstreams', () => {
    expect(KbUpstreams.parse('[kb]\nname = "x"\n')).toEqual([]);
    expect(KbUpstreams.parse('')).toEqual([]);
  });

  it('appends a table and leaves everything else alone', () => {
    const updated = KbUpstreams.add(toml, {
      name: 'commons',
      url: 'https://kb.example.org/kb/research-commons',
      tokenEnv: 'ACADUS_PAT_KB_EXAMPLE_ORG',
    });
    expect(updated.startsWith(toml)).toBe(true);
    expect(updated.slice(toml.length)).toBe(
      '\n[[upstreams]]\nname = "commons"\nurl = "https://kb.example.org/kb/research-commons"\ntoken_env = "ACADUS_PAT_KB_EXAMPLE_ORG"\n',
    );
    expect(KbUpstreams.parse(updated).map((u) => u.name)).toEqual(['lab', 'hall', 'commons']);
  });

  it('adds to a file without a trailing newline or any upstreams', () => {
    const updated = KbUpstreams.add('[kb]\nname = "x"', {
      name: 'hall',
      url: 'https://kb.example.org/kb/hall',
    });
    expect(updated).toBe(
      '[kb]\nname = "x"\n\n[[upstreams]]\nname = "hall"\nurl = "https://kb.example.org/kb/hall"\n',
    );
    expect(KbUpstreams.add('', { name: 'hall' })).toBe('[[upstreams]]\nname = "hall"\n');
  });

  it('adds one blank line after a file that ends with one already', () => {
    const updated = KbUpstreams.add('[kb]\nname = "x"\n\n', { name: 'hall' });
    expect(updated).toBe('[kb]\nname = "x"\n\n[[upstreams]]\nname = "hall"\n');
  });

  it('refuses an invalid name when adding', () => {
    expect(() => KbUpstreams.add('', { name: 'Bad Name' })).toThrow(
      "'Bad Name' is not a valid upstream name",
    );
    expect(() => KbUpstreams.add('', { name: 'local' })).toThrow();
  });

  it('removes only that table', () => {
    const updated = KbUpstreams.remove(toml, 'lab');
    expect(updated).not.toContain('lab-kb');
    expect(updated).toContain("# the team's knowledge base");
    expect(updated).toContain('# my notes on this knowledge base');
    expect(updated).toContain('[federation]\nupstreams_max_mb = 200');
    expect(KbUpstreams.parse(updated).map((u) => u.name)).toEqual(['hall']);
    // The tables around the removed one stay one blank line apart.
    expect(updated).not.toContain('\n\n\n');
  });

  it('keeps the newline of the file when the last table goes', () => {
    const one = KbUpstreams.add('[kb]\nname = "x"\n', {
      name: 'hall',
      url: 'https://kb.example.org/kb/hall',
    });
    expect(KbUpstreams.remove(one, 'hall')).toBe('[kb]\nname = "x"\n');
    expect(KbUpstreams.remove(toml, 'missing')).toBe(toml);
  });

  it('follows the rule of acadus-kb for names', () => {
    expect(KbUpstreams.isValidName('hall')).toBe(true);
    expect(KbUpstreams.isValidName('u-alice_2')).toBe(true);
    expect(KbUpstreams.isValidName('local')).toBe(false);
    expect(KbUpstreams.isValidName('all')).toBe(false);
    expect(KbUpstreams.isValidName('-hall')).toBe(false);
    expect(KbUpstreams.isValidName('Hall')).toBe(false);
    expect(KbUpstreams.isValidName('a'.repeat(41))).toBe(false);
    expect(KbUpstreams.isValidName('a'.repeat(40))).toBe(true);
  });

  it('turns a slug into a free valid name', () => {
    expect(KbUpstreams.nameFor('hall', new Set())).toBe('hall');
    expect(KbUpstreams.nameFor('hall', new Set(['hall']))).toBe('hall-2');
    expect(KbUpstreams.nameFor('hall', new Set(['hall', 'hall-2']))).toBe('hall-3');
    // Reserved layer names get a prefix.
    expect(KbUpstreams.nameFor('all', new Set())).toBe('kb-all');
    expect(KbUpstreams.nameFor('local', new Set())).toBe('kb-local');
    expect(KbUpstreams.nameFor('Hall Team!', new Set())).toBe('hall-team');
    expect(KbUpstreams.nameFor('--', new Set())).toBe('kb');
    expect(KbUpstreams.nameFor('x'.repeat(50), new Set())).toBe('x'.repeat(36));
  });

  it('escapes quotes and backslashes in values', () => {
    const updated = KbUpstreams.add('', { name: 'lab', path: 'C:\\kbs\\"lab"' });
    expect(KbUpstreams.parse(updated)[0]?.path).toBe('C:\\kbs\\"lab"');
    expect(updated).toContain('path = "C:\\\\kbs\\\\\\"lab\\""');
  });

  it('survives CRLF files, comments after headers and single-quoted values', () => {
    const crlf = toml
      .replaceAll('\n', '\r\n')
      .replace('[[upstreams]]\r\nname = "lab"', "[[upstreams]]  # first\r\nname = 'lab'");
    expect(KbUpstreams.parse(crlf).map((u) => u.name)).toEqual(['lab', 'hall']);
    const removed = KbUpstreams.remove(crlf, 'lab');
    expect(removed).not.toContain('lab-kb');
    expect(removed).toContain('# my notes on this knowledge base\r\n');
    expect(KbUpstreams.parse(removed).map((u) => u.name)).toEqual(['hall']);
  });

  it('skips entries without a plain name and values it cannot read', () => {
    const text =
      '[[upstreams]]\nurl = "https://a.test/kb/x"\n\n[[upstreams]]\nname = 5\n\n[[upstreams]]\nname = "ok"\nurl = ""\n';
    const ups = KbUpstreams.parse(text);
    expect(ups.map((u) => u.name)).toEqual(['ok']);
    expect(ups[0]?.url).toBeUndefined();
  });

  it('does not mistake other tables or commented headers for upstreams', () => {
    const text = '[kb]\nname = "x"\n# [[upstreams]]\n[upstreams_other]\nname = "no"\n';
    expect(KbUpstreams.parse(text)).toEqual([]);
  });
});
