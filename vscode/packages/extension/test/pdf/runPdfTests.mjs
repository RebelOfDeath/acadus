#!/usr/bin/env node
// Runs the PDF viewer integration suite (test/pdf/suite) inside VS Code.
//
//   npm run build            (builds the viewer into media/webview/pdf and the suites into out/test)
//   node packages/extension/test/pdf/runPdfTests.mjs
//
// It assembles a small test extension (out/pdf-host) from contributions/pdf.json, the compiled host and the viewer
// bundle, copies the iris-classification example into a temporary folder, compiles its paper with latexmk, and opens
// that folder in VS Code with the suite. Needs latexmk and synctex.
//
// Environment:
//   ACADUS_VSCODE_PATH     use this VS Code executable instead of downloading one
//   ACADUS_VSCODE_VERSION  version to download (default: the minimum from package.json)
//   ACADUS_PDF_GREP        run only the tests whose name matches this text
//   ACADUS_IRIS_PROJECT    the example project to copy (default: acadus-plugin/examples/iris-classification)
import { runTests } from '@vscode/test-electron';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const extensionDir = path.resolve(here, '..', '..');
const repoRoot = path.resolve(extensionDir, '..', '..');

export async function assembleHost(outDir = path.join(extensionDir, 'out', 'pdf-host')) {
  const fragment = JSON.parse(
    await readFile(path.join(extensionDir, 'contributions', 'pdf.json'), 'utf8'),
  );
  // The shell declares these three; the host declares them itself so the fragment can be tested alone.
  const shellCommands = [
    { command: 'acadus.compile', title: 'Compile Manuscript', category: 'Acadus' },
    { command: 'acadus.openPdfPreview', title: 'Open PDF Preview', category: 'Acadus' },
    { command: 'acadus.syncTexForward', title: 'SyncTeX Forward Search', category: 'Acadus' },
  ];
  const manifest = {
    name: 'acadus-pdf-host',
    publisher: 'acadus-test',
    version: '0.0.0',
    engines: { vscode: '^1.101.0' },
    main: './dist/host.js',
    activationEvents: ['onStartupFinished'],
    contributes: { ...fragment, commands: [...shellCommands, ...fragment.commands] },
  };
  await rm(outDir, { recursive: true, force: true });
  await mkdir(path.join(outDir, 'dist'), { recursive: true });
  await writeFile(path.join(outDir, 'package.json'), JSON.stringify(manifest, null, 2));
  await cp(
    path.join(extensionDir, 'out', 'test', 'pdf', 'host', 'main.js'),
    path.join(outDir, 'dist', 'host.js'),
  );
  await cp(
    path.join(extensionDir, 'media', 'webview', 'pdf'),
    path.join(outDir, 'media', 'webview', 'pdf'),
    { recursive: true },
  );
  return outDir;
}

/** A copy of the example project with its paper compiled, in a short temporary path with a space and a non-ASCII letter. */
export async function makeProject() {
  const source =
    process.env.ACADUS_IRIS_PROJECT ??
    path.resolve(repoRoot, '..', '..', '..', 'acadus-plugin', 'examples', 'iris-classification');
  const base = await mkdtemp(path.join('/tmp', 'acadus pdf é '));
  await cp(source, base, { recursive: true });
  await rm(path.join(base, 'paper', 'main.pdf'), { force: true });
  await run(
    'latexmk',
    ['-pdf', '-synctex=1', '-interaction=nonstopmode', '-file-line-error', 'main.tex'],
    { cwd: path.join(base, 'paper') },
  );
  return base;
}

async function main() {
  const host = await assembleHost();
  const project = await makeProject();
  // The IPC socket path of the user data dir is limited to about 100 characters.
  const scratch = await mkdtemp(path.join('/tmp', 'acpdf-'));
  try {
    const pkg = JSON.parse(await readFile(path.join(extensionDir, 'package.json'), 'utf8'));
    const minimum = pkg.engines.vscode.replace(/^[^\d]*/, '');
    const executable = process.env.ACADUS_VSCODE_PATH;
    await runTests({
      ...(executable
        ? { vscodeExecutablePath: executable }
        : { version: process.env.ACADUS_VSCODE_VERSION ?? minimum }),
      cachePath: path.join(repoRoot, '.vscode-test'),
      extensionDevelopmentPath: host,
      extensionTestsPath: path.join(extensionDir, 'out', 'test', 'pdf', 'suite', 'index.js'),
      extensionTestsEnv: {
        ACADUS_PDF_PROJECT: project,
        ACADUS_PDF_GREP: process.env.ACADUS_PDF_GREP ?? '',
        // No window may reach a real model (docs/agent-brief.md, "Never reach a real model")
        ACADUS_FORBID_REAL_ENGINES: '1',
      },
      launchArgs: [
        project,
        '--disable-extensions',
        '--disable-workspace-trust',
        '--skip-welcome',
        '--skip-release-notes',
        '--user-data-dir',
        path.join(scratch, 'ud'),
        '--extensions-dir',
        path.join(scratch, 'ext'),
      ],
    });
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    await rm(project, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error('PDF viewer integration tests failed:', error);
    process.exit(1);
  });
}
