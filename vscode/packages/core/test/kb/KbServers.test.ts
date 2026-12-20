import { describe, expect, it } from 'vitest';
import { KbServers } from '../../src/kb';

/** The rules that decide where a personal access token may go. Kotlin: `KbServersTest`. */
describe('KbServers', () => {
  it('normalises addresses and refuses credentials', () => {
    expect(KbServers.normalize(' https://kb.example.org/ ')).toBe('https://kb.example.org');
    expect(KbServers.normalize('https://example.org/acadus/')).toBe('https://example.org/acadus');
    expect(KbServers.normalize('kb.example.org')).toBeUndefined();
    expect(KbServers.normalize('ftp://kb.example.org')).toBeUndefined();
    expect(KbServers.normalize('https://user:pw@kb.example.org')).toBeUndefined();
    expect(KbServers.normalize('https://@kb.example.org')).toBeUndefined();
    expect(KbServers.normalize('https://kb.example.org?token=x')).toBeUndefined();
    expect(KbServers.normalize('https://kb.example.org#frag')).toBeUndefined();
    expect(KbServers.normalize('')).toBeUndefined();
  });

  it('refuses what java.net.URI refuses', () => {
    expect(KbServers.normalize('https://kb example.org')).toBeUndefined();
    expect(KbServers.normalize('https://kb_example.org')).toBeUndefined();
    expect(KbServers.normalize('https://kb.example.org:port')).toBeUndefined();
    expect(KbServers.normalize('https://')).toBeUndefined();
    expect(KbServers.normalize('https://kb.example.org/a b')).toBeUndefined();
    expect(KbServers.normalize('https://[::1')).toBeUndefined();
    expect(KbServers.normalize('http://[::1]:8480')).toBe('http://[::1]:8480');
    expect(KbServers.normalize('http://127.0.0.1:8480/')).toBe('http://127.0.0.1:8480');
  });

  it('accepts plain http for the local machine only', () => {
    expect(KbServers.problem('https://kb.example.org')).toBeUndefined();
    expect(KbServers.problem('http://127.0.0.1:8480')).toBeUndefined();
    expect(KbServers.problem('http://localhost:8480')).toBeUndefined();
    expect(KbServers.problem('http://[::1]:8480')).toBeUndefined();
    expect(KbServers.problem('http://kb.example.org')).toContain('plain http');
    expect(KbServers.problem('')).toBe(
      "Enter the server's address, for example https://kb.example.org.",
    );
    expect(KbServers.problem('nonsense')).toBe(
      'The server address must be an http or https URL without credentials, a query, or a fragment.',
    );
  });

  it('sends the token to the server origin and nowhere else', () => {
    const server = 'https://kb.example.org';
    expect(KbServers.shouldSendToken(server, 'https://kb.example.org/kb/hall/')).toBe(true);
    expect(KbServers.shouldSendToken(server, 'https://KB.Example.org/kb/hall/api/papers?x=1')).toBe(
      true,
    );
    expect(KbServers.shouldSendToken(server, 'https://kb.example.org:443/kb/hall/')).toBe(true);
    expect(KbServers.shouldSendToken(server, 'https://kb.example.org')).toBe(true);

    // A prefix test would accept these.
    expect(KbServers.shouldSendToken(server, 'https://kb.example.org.evil.test/kb/hall/')).toBe(
      false,
    );
    expect(KbServers.shouldSendToken(server, 'https://kb.example.org@evil.test/kb/hall/')).toBe(
      false,
    );
    expect(KbServers.shouldSendToken(server, 'https://kb.example.org:8443/kb/hall/')).toBe(false);
    expect(KbServers.shouldSendToken(server, 'http://kb.example.org/kb/hall/')).toBe(false);
    expect(KbServers.shouldSendToken(server, 'https://other.example.org/')).toBe(false);
    expect(KbServers.shouldSendToken(server, 'https://cdn.example.org/script.js')).toBe(false);
    expect(KbServers.shouldSendToken(server, 'data:text/html,hi')).toBe(false);
    expect(KbServers.shouldSendToken(server, 'not a url')).toBe(false);
    expect(KbServers.shouldSendToken(server, undefined)).toBe(false);
    expect(KbServers.shouldSendToken(server, 'https://user:pw@kb.example.org/')).toBe(false);
  });

  it('never lets a token travel over plain http to a remote host', () => {
    expect(
      KbServers.shouldSendToken('http://kb.example.org', 'http://kb.example.org/kb/hall/'),
    ).toBe(false);
    expect(
      KbServers.shouldSendToken('http://127.0.0.1:8480', 'http://127.0.0.1:8480/kb/hall/'),
    ).toBe(true);
    expect(
      KbServers.shouldSendToken('http://127.0.0.1:8480', 'http://127.0.0.1:8481/kb/hall/'),
    ).toBe(false);
  });

  it('derives the token variable from the address', () => {
    expect(KbServers.tokenEnv('https://kb.example.org')).toBe('ACADUS_PAT_KB_EXAMPLE_ORG');
    expect(KbServers.tokenEnv('https://kb.example.org:443')).toBe('ACADUS_PAT_KB_EXAMPLE_ORG');
    expect(KbServers.tokenEnv('https://kb.example.org:8480')).toBe(
      'ACADUS_PAT_KB_EXAMPLE_ORG_8480',
    );
    expect(KbServers.tokenEnv('https://kb.example.org:8443/')).toBe(
      'ACADUS_PAT_KB_EXAMPLE_ORG_8443',
    );
    expect(KbServers.tokenEnv('http://127.0.0.1:18480')).toBe('ACADUS_PAT_127_0_0_1_18480');
    expect(KbServers.tokenEnv('http://kb.example.org:80')).toBe('ACADUS_PAT_KB_EXAMPLE_ORG');
  });

  it('splits hosted addresses into server and slug', () => {
    expect(KbServers.kbUrl('https://kb.example.org/', 'hall')).toBe(
      'https://kb.example.org/kb/hall',
    );
    expect(KbServers.split('https://kb.example.org/kb/hall')).toEqual({
      server: 'https://kb.example.org',
      slug: 'hall',
    });
    expect(KbServers.split('https://kb.example.org/kb/hall/')).toEqual({
      server: 'https://kb.example.org',
      slug: 'hall',
    });
    expect(KbServers.split('https://example.org/acadus/kb/u-alice')).toEqual({
      server: 'https://example.org/acadus',
      slug: 'u-alice',
    });
    expect(KbServers.split('https://kb.example.org/hall')).toBeUndefined();
    expect(KbServers.split('https://kb.example.org/kb/Bad Slug')).toBeUndefined();
    expect(KbServers.split('https://kb.example.org/kb/-x')).toBeUndefined();
    expect(KbServers.split('ftp://kb.example.org/kb/hall')).toBeUndefined();
  });

  it('keeps origins apart by scheme, host and effective port', () => {
    expect(KbServers.origin('HTTPS://KB.Example.org:443/x')).toBe('https://kb.example.org:443');
    expect(KbServers.origin('https://kb.example.org/x')).toBe('https://kb.example.org');
    expect(KbServers.origin('mailto:a@b')).toBeUndefined();
    expect(KbServers.origin(undefined)).toBeUndefined();
    expect(KbServers.sameOrigin('http://a.test', 'http://a.test:80/x')).toBe(true);
    expect(KbServers.sameOrigin('http://a.test', 'http://a.test:81/x')).toBe(false);
  });
});
