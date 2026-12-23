// What of a paper's preamble the diagram engine gets to read. The engine expands macros itself, and a venue
// style such as icml2026.sty redefines `\small` in terms of `\small`, which TeX handles and the engine would
// expand for ever.
import { collectDefinitions } from '../tex';

/** The engine knows the sizes of these itself. */
const SIZES =
  'tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|@normalsize|normalfont';

/** The definitions of `context`, without font sizes and without macros that call themselves. */
export function engineContext(context: string): string {
  const size = new RegExp(`^(${SIZES})$`);
  return collectDefinitions(context)
    .map((definition) => definition.text)
    .filter((text) => {
      const defined =
        /^\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|[gex]?def)\*?\s*\{?\s*\\([A-Za-z@]+)/.exec(
          text,
        );
      if (!defined) return true;
      const name = defined[1]!;
      if (size.test(name)) return false;
      const body = text.slice(defined[0].length);
      return !new RegExp(`\\\\${name.replace(/@/g, '\\@')}(?![A-Za-z@])`).test(body);
    })
    .join('\n');
}
