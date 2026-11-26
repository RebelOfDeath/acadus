// Downloads Typesafe Config (the version the plugin pins in gradle/libs.versions.toml) from Maven Central
// into lib/ and checks its SHA-1. The jar is not committed.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '1.4.3';
const SHA1 = 'b57e0fbdc7270d8ea59c1ba367457a5cc7ba0e98';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, 'lib', `config-${VERSION}.jar`);
mkdirSync(dirname(target), { recursive: true });
if (existsSync(target) && createHash('sha1').update(readFileSync(target)).digest('hex') === SHA1) {
  console.log('already present', target);
  process.exit(0);
}
const response = await fetch(`https://repo1.maven.org/maven2/com/typesafe/config/${VERSION}/config-${VERSION}.jar`);
if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`);
const bytes = Buffer.from(await response.arrayBuffer());
const actual = createHash('sha1').update(bytes).digest('hex');
if (actual !== SHA1) throw new Error(`SHA-1 mismatch: ${actual}`);
writeFileSync(target, bytes);
console.log('downloaded', target);
