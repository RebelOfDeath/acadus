import path from 'node:path';
import { type AcadusWorkspace, type FileSystem, serviceKey } from '../contracts';

/**
 * The one key of `acadus.conf` the knowledge base reads: `acadus.knowledge-base.path`, the project-relative
 * folder of the knowledge base (default `literature`; an absolute value is used as it is; blank means
 * `literature`). Kotlin: `AcadusConfig.knowledgeBasePath` and `projectConfFile`.
 *
 * Workstream C4 owns the layered `acadus.conf` reader. Until its `AcadusConfig` exists, {@link FileKbProjectConfig}
 * reads this one key from the two layers on its own; C4 or the lead can register an adapter over the real
 * config under {@link KbProjectConfigKey} instead.
 */
export interface KbProjectConfig {
  /** `acadus.knowledge-base.path` from `.acadus/acadus.conf` over `~/.acadus/acadus.conf` over the default. Never blank. */
  knowledgeBasePath(): Promise<string>;
  /** Absolute path of the project's `.acadus/acadus.conf`, which may not exist yet. */
  projectConfFile(): string;
  /** Forget what was read; the next call reads the files again. */
  invalidate(): void;
}

export const KbProjectConfigKey = serviceKey<KbProjectConfig>('acadus.kbProjectConfig');

export const DEFAULT_KB_PATH = 'literature';

/**
 * The value of `acadus.knowledge-base.path` in HOCON text, or `undefined` when the text does not set it.
 * Reads the shapes people write: the dotted line `acadus.knowledge-base.path = "x"` and nested blocks
 * (`acadus { knowledge-base { path = "x" } }`), with `=` or `:`, quoted or bare values, `#` and `//`
 * comments. A later assignment wins, as in HOCON. Substitutions and includes are not followed.
 */
export function readKnowledgeBasePathKey(text: string): string | undefined {
  const wanted = ['acadus', 'knowledge-base', 'path'];
  let found: string | undefined;
  const stack: string[][] = [];
  let i = 0;
  const n = text.length;

  const skipBlank = (): void => {
    for (;;) {
      const ch = text[i];
      if (ch === undefined) return;
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === ',') i++;
      else if (ch === '#' || (ch === '/' && text[i + 1] === '/')) {
        while (i < n && text[i] !== '\n') i++;
      } else return;
    }
  };

  const readQuoted = (): string => {
    // At the opening quote.
    i++;
    let out = '';
    while (i < n && text[i] !== '"') {
      if (text[i] === '\\' && i + 1 < n) {
        const next = text[i + 1] ?? '';
        const map: Record<string, string> = {
          n: '\n',
          t: '\t',
          r: '\r',
          '"': '"',
          '\\': '\\',
          '/': '/',
        };
        out += map[next] ?? next;
        i += 2;
      } else out += text[i++];
    }
    i++;
    return out;
  };

  const readKeyPath = (): string[] | undefined => {
    const parts: string[] = [];
    for (;;) {
      let part: string;
      if (text[i] === '"') part = readQuoted();
      else {
        const start = i;
        while (
          i < n &&
          !/[\s.=:{}[\],"#]/.test(text[i] ?? '') &&
          !(text[i] === '/' && text[i + 1] === '/')
        )
          i++;
        part = text.slice(start, i);
        if (part === '') return undefined;
      }
      parts.push(part);
      if (text[i] === '.') i++;
      else return parts;
    }
  };

  const readValue = (): string | undefined => {
    while (text[i] === ' ' || text[i] === '\t') i++;
    if (text[i] === '"') return readQuoted();
    if (text[i] === '{' || text[i] === '[') return undefined;
    const start = i;
    while (i < n && !/[\n\r,}#]/.test(text[i] ?? '') && !(text[i] === '/' && text[i + 1] === '/')) {
      i++;
    }
    return text.slice(start, i).trim();
  };

  const skipValue = (): void => {
    // Skip a nested array or a value we cannot read, keeping braces balanced.
    let depth = 0;
    while (i < n) {
      const ch = text[i];
      if (ch === '"') {
        readQuoted();
        continue;
      }
      if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') {
        if (depth === 0) return;
        depth--;
        if (depth === 0) {
          i++;
          return;
        }
      } else if ((ch === '\n' || ch === ',') && depth === 0) return;
      i++;
    }
  };

  while (i < n) {
    skipBlank();
    if (i >= n) break;
    if (text[i] === '}') {
      stack.pop();
      i++;
      continue;
    }
    const key = readKeyPath();
    if (key === undefined) {
      i++;
      continue;
    }
    skipBlank();
    const ch = text[i];
    if (ch === '{') {
      stack.push(key);
      i++;
    } else if (ch === '=' || ch === ':') {
      i++;
      while (text[i] === ' ' || text[i] === '\t') i++;
      if (text[i] === '{') {
        stack.push(key);
        i++;
        continue;
      }
      if (text[i] === '[') {
        skipValue();
        continue;
      }
      const full = [...stack.flat(), ...key];
      const value = readValue();
      if (
        value !== undefined &&
        full.length === wanted.length &&
        full.every((p, k) => p === wanted[k])
      ) {
        found = value;
      }
    }
  }
  return found;
}

/** Reads the key from the two files; the project layer wins over the user's. */
export class FileKbProjectConfig implements KbProjectConfig {
  constructor(
    private readonly fs: FileSystem,
    private readonly root: string,
    private readonly homeDir: string,
  ) {}

  projectConfFile(): string {
    return path.join(this.root, '.acadus', 'acadus.conf');
  }

  async knowledgeBasePath(): Promise<string> {
    for (const file of [
      this.projectConfFile(),
      path.join(this.homeDir, '.acadus', 'acadus.conf'),
    ]) {
      let text: string;
      try {
        text = await this.fs.readText(file);
      } catch {
        continue;
      }
      // A layer that sets the key wins, even with a blank value (which then reads as the default).
      const value = readKnowledgeBasePathKey(text)?.trim();
      if (value !== undefined) return value === '' ? DEFAULT_KB_PATH : value;
    }
    return DEFAULT_KB_PATH;
  }

  invalidate(): void {
    // Nothing is cached.
  }
}

export function defaultKbProjectConfig(workspace: AcadusWorkspace): KbProjectConfig {
  return new FileKbProjectConfig(
    workspace.platform.fs,
    workspace.root,
    workspace.platform.env.homeDir,
  );
}
