import { describe, expect, it } from 'vitest';
import {
  effectiveOverleafUrl,
  embeddedOverleafToken,
  normalizeOverleafUrl,
  redactUserInfo,
} from '../../src/overleaf';

describe('OverleafUrlNormalizer', () => {
  it('accepts the full url, the bare project id, and the git@ form', () => {
    const expected = 'https://git.overleaf.com/abc123';
    expect(normalizeOverleafUrl('https://git.overleaf.com/abc123')).toBe(expected);
    expect(normalizeOverleafUrl('  abc123 ')).toBe(expected);
    expect(normalizeOverleafUrl('https://git@git.overleaf.com/abc123.git')).toBe(expected);
  });

  it('strips an embedded token so it never lands in project settings', () => {
    expect(normalizeOverleafUrl('https://git:olp_secret@git.overleaf.com/abc123')).toBe(
      'https://git.overleaf.com/abc123',
    );
  });

  it('recovers an embedded token so pasting the authenticated url still connects', () => {
    expect(embeddedOverleafToken('https://git:olp_secret@git.overleaf.com/abc123')).toBe(
      'olp_secret',
    );
    expect(embeddedOverleafToken('https://git@git.overleaf.com/abc123')).toBeUndefined();
    expect(embeddedOverleafToken('https://git.overleaf.com/abc123')).toBeUndefined();
    expect(embeddedOverleafToken('abc123')).toBeUndefined();
  });

  it('redacts user info from git error text', () => {
    expect(
      redactUserInfo(
        'git fetch https://git:olp_secret@git.overleaf.com/abc123 failed: ' +
          "fatal: unable to access 'https://git:olp_secret@git.overleaf.com/abc123/'",
      ),
    ).toBe(
      "git fetch https://git.overleaf.com/abc123 failed: fatal: unable to access 'https://git.overleaf.com/abc123/'",
    );
  });

  describe('edge cases', () => {
    it('keeps a blank input blank', () => {
      expect(normalizeOverleafUrl('')).toBe('');
      expect(normalizeOverleafUrl('   ')).toBe('');
      expect(normalizeOverleafUrl('/')).toBe('');
      expect(normalizeOverleafUrl(' .git ')).toBe('');
    });

    it('strips one trailing slash and then one .git, not more', () => {
      expect(normalizeOverleafUrl('https://git.overleaf.com/abc123.git/')).toBe(
        'https://git.overleaf.com/abc123',
      );
      // The slash is removed before the suffix, so this one keeps its slash (Kotlin order).
      expect(normalizeOverleafUrl('https://git.overleaf.com/abc123/.git')).toBe(
        'https://git.overleaf.com/abc123/',
      );
      expect(normalizeOverleafUrl('abc123.git')).toBe('https://git.overleaf.com/abc123');
    });

    it('turns http into https and keeps other hosts', () => {
      expect(normalizeOverleafUrl('http://git.overleaf.com/abc123')).toBe(
        'https://git.overleaf.com/abc123',
      );
      expect(normalizeOverleafUrl('https://git.example.org/team/abc123')).toBe(
        'https://git.example.org/team/abc123',
      );
    });

    it('drops user info up to the first @ after the scheme, as the Kotlin code does', () => {
      expect(normalizeOverleafUrl('https://git:a@b@git.overleaf.com/abc123')).toBe(
        'https://b@git.overleaf.com/abc123',
      );
    });

    it('reads an embedded token with a colon in it as everything after the first colon', () => {
      expect(embeddedOverleafToken('https://git:ab:cd@git.overleaf.com/x')).toBe('ab:cd');
      expect(embeddedOverleafToken('https://git:@git.overleaf.com/x')).toBeUndefined();
      expect(embeddedOverleafToken('  https://git:tok@git.overleaf.com/x  ')).toBe('tok');
    });

    it('redacts several occurrences and leaves text without user info alone', () => {
      expect(redactUserInfo('a https://u@h/x b ssh://git:p@h2/y')).toBe(
        'a https://h/x b ssh://h2/y',
      );
      expect(redactUserInfo('plain text, no url')).toBe('plain text, no url');
    });
  });

  describe('effectiveOverleafUrl', () => {
    it('normalizes the Overleaf forms', () => {
      expect(effectiveOverleafUrl('abc123')).toBe('https://git.overleaf.com/abc123');
      expect(effectiveOverleafUrl(' https://git@git.overleaf.com/abc123.git ')).toBe(
        'https://git.overleaf.com/abc123',
      );
    });

    it('leaves a remote that is not an http form as written', () => {
      expect(effectiveOverleafUrl('file:///tmp/remote.git')).toBe('file:///tmp/remote.git');
      expect(effectiveOverleafUrl('ssh://git@host/repo.git')).toBe('ssh://git@host/repo.git');
      expect(effectiveOverleafUrl('')).toBe('');
      expect(effectiveOverleafUrl('  ')).toBe('');
    });
  });
});
