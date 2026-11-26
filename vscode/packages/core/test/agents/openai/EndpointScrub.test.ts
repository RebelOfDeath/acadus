import { describe, expect, it } from 'vitest';
import {
  cleanText,
  parseEndpoint,
  publicEndpoint,
  scrubUrl,
} from '../../../src/agents/openai/EndpointScrub';

describe('EndpointScrub', () => {
  describe('publicEndpoint', () => {
    it('keeps scheme, host and port and nothing else', () => {
      expect(publicEndpoint('https://gw.example.com:8443/v1/s3cr3tpath?token=abcd1234')).toBe(
        'https://gw.example.com:8443',
      );
      expect(publicEndpoint('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1:11434');
      expect(publicEndpoint('https://api.openai.com/v1')).toBe('https://api.openai.com');
    });

    it('keeps an explicit default port as written', () => {
      expect(publicEndpoint('https://api.example.com:443/v1')).toBe('https://api.example.com:443');
    });

    it('shows an IPv6 host in brackets', () => {
      expect(publicEndpoint('http://[::1]:8080/v1')).toBe('http://[::1]:8080');
      expect(publicEndpoint('http://[::1]/v1')).toBe('http://[::1]');
    });

    it('drops user info', () => {
      expect(publicEndpoint('https://user:hunter22@host.example/v1')).toBe('https://host.example');
    });

    it('answers (no endpoint) for blank text, relative paths, bad hosts and spaces', () => {
      for (const text of [
        '',
        '   ',
        '/v1',
        'not a url',
        'http://',
        'http://ex ample.com',
        'api.openai.com/v1',
      ]) {
        expect(publicEndpoint(text), text).toBe('(no endpoint)');
      }
    });
  });

  describe('parseEndpoint', () => {
    it('splits like java.net.URI', () => {
      expect(parseEndpoint('https://u:p@h.example:81/a/b?x=1#frag')).toEqual({
        scheme: 'https',
        host: 'h.example',
        port: 81,
        userInfo: 'u:p',
        rawPath: '/a/b',
        rawQuery: 'x=1',
      });
    });
    it('rejects a URL with a space or a backslash', () => {
      expect(parseEndpoint('http://h/a b')).toBeNull();
      expect(parseEndpoint('http://h\\a')).toBeNull();
    });
  });

  describe('scrubUrl', () => {
    const url = 'https://gw.example.com:8443/v1/s3cr3tpath?token=abcd1234';

    it('replaces the URL by its public form and the secret pieces by [redacted]', () => {
      const text = `failed at ${url} (path /s3cr3tpath, token abcd1234)`;
      const scrubbed = scrubUrl(text, url);
      expect(scrubbed).toBe(
        'failed at https://gw.example.com:8443 (path /[redacted], token [redacted])',
      );
    });

    it('keeps plain API words and short segments', () => {
      expect(scrubUrl('see /v1/chat/completions', 'https://h.example/v1/chat/completions')).toBe(
        'see /v1/chat/completions',
      );
    });

    it('removes a URL-encoded query value in both forms', () => {
      const withQuery = 'https://h.example/v1?key=a%20b%20c%20d';
      expect(scrubUrl('x a b c d y a%20b%20c%20d z', withQuery)).toBe(
        'x [redacted] y [redacted] z',
      );
    });

    it('removes a URL password', () => {
      expect(scrubUrl('pw hunter22 here', 'https://user:hunter22@h.example/v1')).toBe(
        'pw [redacted] here',
      );
    });

    it('treats the URL with and without a trailing slash alike', () => {
      expect(
        scrubUrl(
          'a https://h.example:9/gwsecret b https://h.example:9/gwsecret/ c',
          'https://h.example:9/gwsecret/',
        ),
      ).toBe('a https://h.example:9 b https://h.example:9 c');
    });

    it('ignores blank URLs and leaves text without matches alone', () => {
      expect(scrubUrl('nothing here', '', '   ')).toBe('nothing here');
    });

    it('does not throw on an unparseable URL', () => {
      expect(scrubUrl('x not a url y', 'not a url')).toBe('x (no endpoint) y');
    });
  });

  describe('cleanText', () => {
    it('AGT-13: removes the key, the path and the query, and keeps the public endpoint', () => {
      const base = 'https://gw.example.com:8443/v1/s3cr3tpath?token=abcd1234';
      const key = 'sk-abcdefgh12345';
      const text = `error from ${base} using ${key}, path s3cr3tpath, token abcd1234`;
      const cleaned = cleanText(text, base, key);
      expect(cleaned).toContain('https://gw.example.com:8443');
      expect(cleaned).toContain('[redacted]');
      expect(cleaned).toContain('***');
      for (const secret of ['s3cr3tpath', 'abcd1234', key]) expect(cleaned).not.toContain(secret);
    });

    it('replaces anything shaped like an sk- key, even when it is not the configured key', () => {
      expect(cleanText('other sk-abcdefgh12345 and sk-short', 'http://h.example', 'real')).toBe(
        'other sk-[redacted] and sk-short',
      );
    });

    it('ignores a blank or missing key', () => {
      expect(cleanText('plain', 'http://h.example', '  ')).toBe('plain');
      expect(cleanText('plain', 'http://h.example', null)).toBe('plain');
    });

    it('replaces every occurrence of the key', () => {
      expect(cleanText('k1 k1 k1', 'http://h.example', 'k1')).toBe('*** *** ***');
    });

    it('handles regular expression characters in the key', () => {
      expect(cleanText('a.b*c(d', 'http://h.example', 'a.b*c(d')).toBe('***');
    });
  });
});
