import { decodeLiteral } from './literal.js';
import { fromRawCall, type Candidate, type Detector } from './rules.js';

/** What most people write first: one regex over the raw text, first argument only. */
const NAIVE = /([A-Za-z_]\w*)\s*\(\s*([rRuUbBfF]{0,2}(?:"[^"\n]*"|'[^'\n]*'))/g;

export class NaiveRegexDetector implements Detector {
  readonly name = 'naive-regex';

  detect(source: string): Candidate[] {
    const out: Candidate[] = [];
    for (const m of source.matchAll(NAIVE)) {
      const line = source.slice(0, m.index).split('\n').length;
      const c = fromRawCall({ calleeName: m[1] as string, firstStringArg: decodeLiteral(m[2] as string), line });
      if (c) out.push(c);
    }
    return out;
  }
}
