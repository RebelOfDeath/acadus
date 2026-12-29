// Builds everything for production and packages the extension into artifacts/acadus-<version>.vsix.
// Run it through `npm run package` (the working directory is packages/extension).
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const extensionDir = process.cwd();
const repoRoot = path.resolve(extensionDir, '..', '..');
const pkg = JSON.parse(readFileSync(path.join(extensionDir, 'package.json'), 'utf8'));
const vsixPath = path.join(repoRoot, 'artifacts', `${pkg.name}-${pkg.version}.vsix`);

/** Files the package may contain. Anything else fails the build. */
const allowed = [
  /^extension\/package\.json$/,
  /^extension\/readme\.md$/i,
  /^extension\/license(\.md|\.txt)?$/i,
  /^extension\/changelog\.md$/i,
  /^extension\/dist\/extension\.js$/,
  /^extension\/media\/(?!.*\.map$).+/,
  /^extension\/dist\/resources\/.+/,
];
/**
 * Size budget for the whole VSIX. The PDF viewer (pdf.js), the webview apps and the core resources take under
 * 2 MB. The diagram editor's engine takes about 5.4 MB compressed, nearly all of it the TeX fonts and
 * hyphenation patterns it draws text with, so the budget is 9 MB. Raise it on purpose.
 */
const maxVsixBytes = 9 * 1024 * 1024;

/** Files the package must contain. The license texts travel with the code and fonts they belong to. */
const tikzMedia = 'media/webview/tikz';
const slidesMedia = 'media/webview/slides';
const required = () => [
  ...['editor.js', 'editor.css', 'LICENSE-tikz-editor.md', 'engine/engine.mjs'].map(
    (name) => `${tikzMedia}/${name}`,
  ),
  `${tikzMedia}/engine/notices/tikz-editor-MIT.txt`,
  ...readdirSync(path.join(extensionDir, tikzMedia, 'engine', 'notices')).map(
    (name) => `${tikzMedia}/engine/notices/${name}`,
  ),
  ...['editor.js', 'editor.css', 'LICENSE-pdfjs.md'].map((name) => `${slidesMedia}/${name}`),
  // The slide editor uses these too.
  ...['pdf.worker.js', 'wasm/openjpeg.wasm', 'wasm/jbig2.wasm', 'wasm/qcms_bg.wasm'].map(
    (name) => `media/webview/pdf/${name}`,
  ),
  'dist/resources/slide-templates/default/main.tex',
];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: repoRoot, ...options });
  if (result.status !== 0) {
    console.error(`Command failed: ${command} ${args.join(' ')}`);
    process.exit(result.status ?? 1);
  }
}

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
run(npm, ['run', 'build:prod'], { shell: process.platform === 'win32' });

copyFileSync(path.join(repoRoot, 'LICENSE'), path.join(extensionDir, 'LICENSE'));
copyFileSync(path.join(repoRoot, 'CHANGELOG.md'), path.join(extensionDir, 'CHANGELOG.md'));
mkdirSync(path.dirname(vsixPath), { recursive: true });

const require = createRequire(import.meta.url);
const vsceBin = path.join(path.dirname(require.resolve('@vscode/vsce/package.json')), 'vsce');
const vsce = (args, options) => spawnSync(process.execPath, [vsceBin, ...args], options);

const list = vsce(['ls', '--no-dependencies'], { cwd: extensionDir, encoding: 'utf8' });
if (list.status !== 0) {
  console.error(list.stdout, list.stderr);
  process.exit(list.status ?? 1);
}
const files = list.stdout
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line.length > 0 && !line.startsWith('Executing') && !line.startsWith('npm'))
  .map((line) => `extension/${line.replaceAll('\\', '/')}`);
const unexpected = files.filter((file) => !allowed.some((pattern) => pattern.test(file)));
if (unexpected.length > 0) {
  console.error(
    `The package would contain files that are not on the allow list:\n${unexpected.join('\n')}`,
  );
  process.exit(1);
}

const missing = required()
  .map((file) => `extension/${file}`)
  .filter((file) => !files.includes(file));
if (missing.length > 0) {
  console.error(`The package would lack files it must contain:\n${missing.join('\n')}`);
  process.exit(1);
}

const packed = vsce(['package', '--no-dependencies', '--out', vsixPath], {
  cwd: extensionDir,
  stdio: 'inherit',
});
if (packed.status !== 0) process.exit(packed.status ?? 1);

const size = statSync(vsixPath).size;
console.log(`\n${path.relative(repoRoot, vsixPath)}: ${size} bytes, ${files.length} files`);
if (size > maxVsixBytes) {
  console.error(`The VSIX is larger than the ${maxVsixBytes} byte budget.`);
  process.exit(1);
}
