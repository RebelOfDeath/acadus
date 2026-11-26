import { describe, expect, it } from 'vitest';
import {
  isOpenableUrl,
  readFrameMessage,
  routeMessage,
  themeMessage,
} from '../../src/kbtab/frameMessages';
import { ideaIdOfHash } from '../../src/kbtab/ideaId';

const frame = {};
const origin = 'http://127.0.0.1:5000';
const read = (data: unknown, over: { origin?: string; source?: unknown } = {}) =>
  readFrameMessage(
    { data, origin: over.origin ?? origin, source: 'source' in over ? over.source : frame },
    frame,
    origin,
  );

describe('what the frame of the knowledge base tab may tell the page (KB-35)', () => {
  it('reads the location and the links that leave the page', () => {
    expect(read({ type: 'acadus-location', hash: '#/paper/x' })).toEqual({
      type: 'location',
      hash: '#/paper/x',
    });
    expect(read({ type: 'acadus-location', hash: '' })).toEqual({ type: 'location', hash: '' });
    expect(read({ type: 'acadus-open-external', url: 'https://example.org/a.pdf' })).toEqual({
      type: 'openExternal',
      url: 'https://example.org/a.pdf',
    });
  });

  it('ignores a message from another window or another origin', () => {
    const data = { type: 'acadus-open-external', url: 'https://example.org' };
    expect(read(data, { source: {} })).toBeUndefined();
    expect(read(data, { origin: 'https://evil.example' })).toBeUndefined();
    expect(read(data, { origin: 'http://127.0.0.1:5001' })).toBeUndefined();
  });

  it('never matches when there is no frame window', () => {
    const data = { type: 'acadus-location', hash: '#/' };
    expect(readFrameMessage({ data, origin, source: null }, null, origin)).toBeUndefined();
    expect(
      readFrameMessage({ data, origin, source: undefined }, undefined, origin),
    ).toBeUndefined();
  });

  it('ignores a message of another shape', () => {
    for (const data of [
      null,
      'text',
      42,
      {},
      { type: 'other' },
      { type: 'acadus-location', hash: 5 },
      { type: 'acadus-location', hash: 'paper' },
      { type: 'acadus-location', hash: `#${'x'.repeat(3000)}` },
      { type: 'acadus-open-external' },
      { type: 'acadus-open-external', url: 'javascript:alert(1)' },
      { type: 'acadus-open-external', url: 'file:///etc/passwd' },
      { type: 'acadus-open-external', url: 'data:text/html,<b>x</b>' },
    ]) {
      expect(read(data), JSON.stringify(data)).toBeUndefined();
    }
  });

  it('opens only http and https addresses in the browser', () => {
    expect(isOpenableUrl('http://a.test/x?y=1#z')).toBe(true);
    expect(isOpenableUrl('https://a.test')).toBe(true);
    for (const value of [
      'ftp://a.test',
      'mailto:a@b.c',
      'a.test',
      '',
      7,
      undefined,
      'https://' + 'a'.repeat(5000),
    ]) {
      expect(isOpenableUrl(value), String(value)).toBe(false);
    }
  });

  it('builds the messages the bridge of the proxy understands', () => {
    expect(routeMessage('paper/x')).toEqual({ type: 'acadus-route', route: 'paper/x' });
    expect(themeMessage('dark')).toEqual({ type: 'acadus-theme', theme: 'dark' });
  });
});

describe('the idea on the page of the knowledge base (KB-36, ACT-79)', () => {
  it('reads the id from the fragment of an idea page', () => {
    expect(ideaIdOfHash('#/x/ideation/idea/idea-trust-probe-l5hip2')).toBe(
      'idea-trust-probe-l5hip2',
    );
    expect(ideaIdOfHash('#/x/ideation/idea/idea-a-b-c-abcdef/versions')).toBe('idea-a-b-c-abcdef');
    expect(ideaIdOfHash('#/x/ideation/idea/idea-trust-probe-l5hip2?turn=2')).toBe(
      'idea-trust-probe-l5hip2',
    );
  });

  it('is nothing for any other page or a malformed id', () => {
    for (const hash of [
      '',
      '#/',
      '#/paper/lovelace2024',
      '#/x/ideation/session/session-20261019-k3x9q2',
      '#/x/ideation/idea/not-an-idea',
      '#/x/ideation/idea/idea-short-abc',
      '#/x/ideation/idea/idea-trust-probe-l5hip2x',
      '#/x/ideation/idea/idea-trust-probe-L5HIP2',
    ]) {
      expect(ideaIdOfHash(hash), hash).toBeUndefined();
    }
  });
});
