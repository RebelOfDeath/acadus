import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findOffenders, repoRoot } from './scan';

/**
 * Model and agent calls go through the agent service. Only the claude-cli engine's folder may build a
 * Claude Code command line, so this fails when any other source or test file does. It mirrors the
 * plugin's ClaudeCliGuardTest, with extra patterns for the ways a command line shows up in TypeScript.
 */
const enginePackage = 'packages/core/src/agents/claudecli/';
const helper = ['Claude', 'Cli', '.', 'build', 'Command'].join('');
const claudeOnlyFlags = [
  ['--strict', 'mcp', 'config'],
  ['--no', 'session', 'persistence'],
  ['--dangerously', 'skip', 'permissions'],
  ['--append', 'system', 'prompt'],
  ['--permission', 'mode'],
].map((parts) => parts.join('-'));
const claude = ['cla', 'ude'].join('');

const claudePatterns: RegExp[] = [
  new RegExp(helper.replace('.', '\\.')),
  /\bbuildClaude\w*Command\b/,
  // a process API called with the executable name as its first argument
  new RegExp(
    `\\b(?:spawn|spawnSync|execFile|execFileSync|exec|execSync|fork)\\s*\\(\\s*['"\`]${claude}\\b`,
  ),
  // an argument vector that starts with the executable name and a flag
  new RegExp(`\\[\\s*['"\`]${claude}['"\`]\\s*,\\s*['"\`]-`),
  ...claudeOnlyFlags.map((flag) => new RegExp(flag)),
];

const packagesDir = path.join(repoRoot, 'packages');
const roots = ['core', 'extension', 'webview-ui', 'test-fixtures'].flatMap((name) => [
  path.join(packagesDir, name, 'src'),
  path.join(packagesDir, name, 'test'),
]);
// The engine's own tests pin the command line, so they name the flags.
const engineTests = 'packages/core/test/agents/claudecli/';
const exempt = (file: string) => file.includes(enginePackage) || file.includes(engineTests);

describe('ClaudeCliGuard', () => {
  it('no code outside the engine package builds claude commands', async () => {
    const offenders = await findOffenders(roots, claudePatterns, exempt);
    expect(
      offenders,
      'Only packages/core/src/agents/claudecli/ may build a claude command line; submit an AgentJob instead.',
    ).toEqual([]);
  });

  it('the scan sees the engine package', async () => {
    const engineFile = path.join(repoRoot, enginePackage, 'ClaudeCli.ts');
    const text = await readFile(engineFile, 'utf8');
    expect(
      claudePatterns.some((pattern) => pattern.test(text)),
      'the engine does use the helper, so the scan has something to exclude',
    ).toBe(true);
    const unfiltered = await findOffenders(roots, claudePatterns);
    expect(unfiltered.some((file) => file.startsWith(enginePackage))).toBe(true);
  });

  it('the patterns catch the usual shapes of a claude command line', () => {
    const samples = [
      `${helper}({ prompt })`,
      `spawn('${claude}', ['-p', prompt])`,
      `execFile("${claude}", args)`,
      `execSync(\`${claude} -p hi\`)`,
      `const argv = ['${claude}', '-p', prompt];`,
      `args.push('${claudeOnlyFlags[0]}')`,
      `build${'Claude'}CliCommand(job)`,
    ];
    for (const sample of samples) {
      expect(
        claudePatterns.some((pattern) => pattern.test(sample)),
        sample,
      ).toBe(true);
    }
  });

  it('the patterns leave ordinary mentions alone', () => {
    const samples = [
      `// the ${claude} engine is described in the docs`,
      `const engineId = 'claude-cli';`,
      `spawn('git', ['status'])`,
      `const command = 'latexmk';`,
    ];
    for (const sample of samples) {
      expect(
        claudePatterns.some((pattern) => pattern.test(sample)),
        sample,
      ).toBe(false);
    }
  });
});
