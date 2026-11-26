import Mocha from 'mocha';
import path from 'node:path';

/** Entry point that VS Code calls inside the extension host. */
export function run(): Promise<void> {
  const suite = process.env['ACADUS_SUITE'];
  if (suite !== 'active' && suite !== 'inactive') {
    return Promise.reject(new Error(`ACADUS_SUITE must be "active" or "inactive", got ${suite}`));
  }
  const mocha = new Mocha({ ui: 'bdd', color: true, timeout: 60_000, reporter: 'spec' });
  mocha.addFile(path.join(__dirname, `${suite}.test.js`));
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
