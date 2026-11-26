import Mocha from 'mocha';
import path from 'node:path';

/** Suite name (the value of ACADUS_SUITE) to the compiled test file. */
const FILES: Readonly<Record<string, string>> = {
  active: 'active.test.js',
  inactive: 'inactive.test.js',
  multiroot: 'multiroot.test.js',
  import: 'importSettings.test.js',
  review: 'review.test.js',
  compile: 'compile.test.js',
  iris: 'iris.test.js',
  overleaf: 'overleaf.test.js',
  views: 'views.test.js',
  viewcommands: 'viewCommands.test.js',
  startup: 'startup.test.js',
  slowscan: 'slowscan.test.js',
  exp: 'exp.test.js',
  pdf: 'pdfViewer.test.js',
};

/** Entry point that VS Code calls inside the extension host. */
export function run(): Promise<void> {
  const suite = process.env['ACADUS_SUITE'] ?? '';
  const file = FILES[suite];
  if (!file) {
    return Promise.reject(
      new Error(`ACADUS_SUITE must be one of ${Object.keys(FILES).join(', ')}, got "${suite}"`),
    );
  }
  const mocha = new Mocha({ ui: 'bdd', color: true, timeout: 60_000, reporter: 'spec' });
  mocha.addFile(path.join(__dirname, file));
  return new Promise((resolve, reject) => {
    try {
      mocha.run((failures) =>
        failures > 0 ? reject(new Error(`${failures} integration tests failed`)) : resolve(),
      );
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
