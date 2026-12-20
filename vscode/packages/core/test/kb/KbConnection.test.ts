import { describe, expect, it } from 'vitest';
import {
  FOLDER_CONNECTION,
  type KbConnection,
  describeConnection,
  hostedUrlOf,
  isConnectionConfigured,
  kbConnectionKindOf,
  parseCommandPrefix,
} from '../../src/kb';

const connection = (patch: Partial<KbConnection>): KbConnection => ({
  ...FOLDER_CONNECTION,
  ...patch,
});

describe('KbConnection', () => {
  it('knows its kinds and falls back to folder', () => {
    expect(kbConnectionKindOf('command')).toBe('command');
    expect(kbConnectionKindOf(' Server ')).toBe('server');
    expect(kbConnectionKindOf('folder')).toBe('folder');
    expect(kbConnectionKindOf('nonsense')).toBe('folder');
    expect(kbConnectionKindOf('')).toBe('folder');
  });

  it('is configured when the fields of its kind are filled in', () => {
    expect(isConnectionConfigured(FOLDER_CONNECTION)).toBe(true);
    expect(isConnectionConfigured(connection({ kind: 'command' }))).toBe(false);
    expect(isConnectionConfigured(connection({ kind: 'command', commandPrefix: ['docker'] }))).toBe(
      true,
    );
    expect(
      isConnectionConfigured(connection({ kind: 'server', serverUrl: 'https://kb.example.org' })),
    ).toBe(false);
    expect(
      isConnectionConfigured(
        connection({ kind: 'server', serverUrl: 'https://kb.example.org', serverSlug: 'hall' }),
      ),
    ).toBe(true);
  });

  it('describes itself', () => {
    expect(describeConnection(FOLDER_CONNECTION)).toBe('folder');
    expect(
      describeConnection(
        connection({ kind: 'command', commandPrefix: ['docker', 'exec', '-i', 'kb'] }),
      ),
    ).toBe('command: docker exec -i kb');
    expect(
      describeConnection(
        connection({ kind: 'command', commandPrefix: ['ssh', 'host'], remoteRoot: '/kb' }),
      ),
    ).toBe('command: ssh host (knowledge base at /kb)');
    expect(describeConnection(connection({ kind: 'server' }))).toBe('server (not set up)');
    expect(
      describeConnection(
        connection({ kind: 'server', serverUrl: 'https://kb.example.org', serverSlug: 'hall' }),
      ),
    ).toBe('https://kb.example.org/kb/hall');
    expect(
      hostedUrlOf(connection({ kind: 'command', serverUrl: 'https://x.test', serverSlug: 'a' })),
    ).toBeUndefined();
  });
});

describe('parseCommandPrefix', () => {
  it('splits like a terminal and groups quoted arguments', () => {
    expect(parseCommandPrefix('docker exec -i "my kb"', 'linux')).toEqual([
      'docker',
      'exec',
      '-i',
      'my kb',
    ]);
    expect(parseCommandPrefix("docker exec -i 'my kb'", 'linux')).toEqual([
      'docker',
      'exec',
      '-i',
      'my kb',
    ]);
    expect(parseCommandPrefix('  ssh   host  ', 'linux')).toEqual(['ssh', 'host']);
    expect(parseCommandPrefix('', 'linux')).toEqual([]);
    expect(parseCommandPrefix('   ', 'linux')).toEqual([]);
  });

  it('joins quoted pieces inside one argument and drops empty arguments', () => {
    expect(parseCommandPrefix('a"b c"d', 'linux')).toEqual(['ab cd']);
    expect(parseCommandPrefix('a "" b', 'linux')).toEqual(['a', 'b']);
  });

  it('lets a backslash make a quote literal', () => {
    expect(parseCommandPrefix('echo \\"hi\\"', 'linux')).toEqual(['echo', '"hi"']);
    expect(parseCommandPrefix('echo "say \\"hi\\""', 'linux')).toEqual(['echo', 'say "hi"']);
    expect(parseCommandPrefix("echo \\'x", 'linux')).toEqual(['echo', "'x"]);
  });

  it('does not treat single quotes as quotes on Windows', () => {
    expect(parseCommandPrefix("docker exec 'my kb'", 'win32')).toEqual([
      'docker',
      'exec',
      "'my",
      "kb'",
    ]);
    expect(parseCommandPrefix('docker exec "my kb"', 'win32')).toEqual(['docker', 'exec', 'my kb']);
  });

  it('keeps backslashes that do not precede a quote, such as Windows paths', () => {
    expect(parseCommandPrefix('C:\\tools\\ssh.exe host', 'win32')).toEqual([
      'C:\\tools\\ssh.exe',
      'host',
    ]);
    expect(parseCommandPrefix('"C:\\Program Files\\x\\ssh.exe" host', 'win32')).toEqual([
      'C:\\Program Files\\x\\ssh.exe',
      'host',
    ]);
  });

  it('keeps an unterminated quote open to the end and splits on tabs and newlines', () => {
    expect(parseCommandPrefix('a "b c', 'linux')).toEqual(['a', 'b c']);
    expect(parseCommandPrefix('a\tb\nc', 'linux')).toEqual(['a', 'b', 'c']);
    expect(parseCommandPrefix('ünï "cöde 项目"', 'linux')).toEqual(['ünï', 'cöde 项目']);
  });
});
