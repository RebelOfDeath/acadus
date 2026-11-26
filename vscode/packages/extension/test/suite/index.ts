import Mocha from 'mocha';
import path from 'node:path';

/** Entry point that VS Code calls inside the extension host. */
export function run(): Promise<void> {
  // The runner names the compiled mocha file of the suite (see support/definition.ts).
  const file = process.env['ACADUS_SUITE_FILE'];
  if (!file) {
    return Promise.reject(new Error('ACADUS_SUITE_FILE names the mocha file of the suite to run.'));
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
