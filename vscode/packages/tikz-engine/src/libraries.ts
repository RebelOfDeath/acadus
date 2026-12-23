/**
 * The engine asks for `arrows.meta` as soon as a picture has an arrow. TeX draws `->`, `latex` and `stealth` without
 * it, so the editor only asks when the source writes something that fails without the library.
 */
import type { EvaluateTikzResult } from '@tikz-editor/core/semantic/evaluate';

/** Tips that only `arrows.meta` defines. `To` and `Bar` work without it, as do the lower case names. */
const META_TIPS =
  /(?<![A-Za-z])(Stealth|Latex|Triangle|Circle|Kite|Straight Barb|Rectangle|Square|Turned Square|Ellipse|Diamond|Hooks|Rays|Arc Barb|Tee Barb|Parenthesis|Bracket|Implies|Computer Modern Rightarrow|Classical TikZ Rightarrow|Round Cap|Butt Cap|Triangle Cap|Fast Triangle|Fast Round)(?![A-Za-z])/;

/** The contents of every bracket group, `.style={...}` and `\\tikzset{...}`, which is where arrows are asked for. */
function optionLists(source: string): string[] {
  const out: string[] = [];
  const open: { at: number; close: string }[] = [];
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '\\') i++;
    else if (c === '[') open.push({ at: i, close: ']' });
    else if (c === '{') {
      const style = /(?:\/\.(?:style|append style)\s*=|\\tikzset)\s*$/.test(
        source.slice(Math.max(0, i - 40), i),
      );
      open.push({ at: i, close: style ? '}' : '' });
    } else if (c === ']' || c === '}') {
      const group = open.pop();
      if (group && group.close === c) out.push(source.slice(group.at + 1, i));
    }
  }
  return out;
}

/** Splits at `separator` where no brace or bracket is open. */
function split(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') depth--;
    else if (c === separator && depth === 0) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(text.slice(from));
  return parts;
}

export function needsArrowsMeta(source: string): boolean {
  const code = source.replace(/(^|[^\\])%.*$/gm, '$1');
  return optionLists(code).some((list) =>
    split(list, ',').some((entry) => {
      const [key = '', ...rest] = split(entry, '=');
      const name = key.trim();
      // `>=tip` and `arrows=spec` name a tip in the value; `-tip` and `tip-tip` are the whole entry.
      const spec =
        rest.length === 0
          ? name.includes('-')
            ? name
            : ''
          : name === '>' || name === '<' || name === 'arrows'
            ? rest.join('=')
            : '';
      // Any tip with options of its own, such as `{latex[length=2mm]}`, is arrows.meta syntax.
      return spec !== '' && (META_TIPS.test(spec) || spec.includes('['));
    }),
  );
}

export function withLibrariesTexNeeds(
  semantic: EvaluateTikzResult,
  source: string,
): EvaluateTikzResult {
  const wanted = semantic.scene.requiredTikzLibraries;
  if (!wanted.includes('arrows.meta') || needsArrowsMeta(source)) return semantic;
  return {
    ...semantic,
    scene: {
      ...semantic.scene,
      requiredTikzLibraries: wanted.filter((library) => library !== 'arrows.meta'),
    },
  };
}
