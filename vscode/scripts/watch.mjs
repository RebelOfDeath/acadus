// Rebuilds the extension bundle and the webview app when their sources change.
import { spawn } from 'node:child_process';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const children = ['packages/extension', 'packages/webview-ui'].map((workspace) =>
  spawn(npm, ['run', 'watch', '-w', workspace], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  }),
);

function stop() {
  for (const child of children) child.kill();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const child of children) {
  child.on('exit', (code) => {
    if (code) {
      stop();
      process.exit(code);
    }
  });
}
