import Mocha from 'mocha';
import path from 'node:path';

/** Entry point that VS Code calls inside the extension host for the PDF viewer suites. */
export function run(): Promise<void> {
  const grep = process.env['ACADUS_PDF_GREP'];
  const mocha = new Mocha({
    ui: 'bdd',
    color: true,
    timeout: 90_000,
    reporter: 'spec',
    ...(grep ? { grep } : {}),
  });
  mocha.addFile(path.join(__dirname, 'pdf.test.js'));
  return new Promise((resolve, reject) => {
    try {
      mocha.run((failures) =>
        failures > 0
          ? reject(new Error(`${failures} PDF viewer integration tests failed`))
          : resolve(),
      );
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
