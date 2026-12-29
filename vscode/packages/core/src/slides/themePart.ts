// The part of a preamble that decides how a deck looks: between two comments in decks made here, else the theme
// commands themselves. Applying a template changes this part only.
import type { SlideEdit, TextChange, TextRange } from '@acadus/slides';
import { collectDefinitions, documentStart, groupEnd } from '../tikz/tex';

const BEGIN = '% acadus:theme begin';
const END = '% acadus:theme end';

/** Theme commands with their number of required arguments. */
const COMMANDS: Readonly<Record<string, number>> = {
  usetheme: 1,
  usecolortheme: 1,
  usefonttheme: 1,
  useinnertheme: 1,
  useoutertheme: 1,
  setbeamercolor: 2,
  setbeamerfont: 2,
  setbeamersize: 1,
  setbeamertemplate: 1,
  addtobeamertemplate: 3,
  usebackgroundtemplate: 1,
  beamertemplatenavigationsymbolsempty: 0,
  metroset: 1,
  molochset: 1,
};
const LOADING = /^(usetheme|usecolortheme|usefonttheme|useinnertheme|useoutertheme)$/;

interface ThemeCommand extends TextRange {
  name: string;
}

/** The source with comments replaced by spaces, so that offsets stay. */
export function maskComments(source: string): string {
  return source.replace(/\\[\s\S]|%[^\n]*/g, (found) =>
    found.startsWith('%') ? ' '.repeat(found.length) : found,
  );
}

const preambleEnd = (source: string): number => {
  const start = documentStart(source);
  return start < 0 ? source.length : start;
};

function themeCommands(source: string): ThemeCommand[] {
  const text = maskComments(source.slice(0, preambleEnd(source)));
  const inside = collectDefinitions(text);
  const found: ThemeCommand[] = [];
  const pattern = /\\([A-Za-z]+)/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const name = match[1] as string;
    if (!Object.hasOwn(COMMANDS, name)) continue;
    if (inside.some((d) => d.from < match.index && match.index < d.to)) continue;
    let end = pattern.lastIndex;
    const group = (open: string, spaced = true): boolean => {
      const next = spaced ? end + (/^\s*/.exec(text.slice(end))?.[0].length ?? 0) : end;
      if (text[next] !== open) return false;
      const close = open === '<' ? text.indexOf('>', next) + 1 : groupEnd(text, next);
      if (!close) return false;
      end = close;
      return true;
    };
    if (text[end] === '*') end++;
    group('<', false);
    let complete = true;
    for (let left = COMMANDS[name] as number; left > 0 && complete; left--) {
      while (group('[')) continue;
      complete = group('{');
    }
    if (!complete) continue;
    if (name === 'setbeamertemplate') {
      // `{name}[option]...{arguments}` or `{name}{definition}`.
      if (group('[')) {
        while (group('[', false)) continue;
        while (group('{', false)) continue;
      } else group('{');
    }
    found.push({ name, from: match.index, to: end });
    pattern.lastIndex = end;
  }
  return found;
}

/** Between the two comments, without them. */
function marked(source: string): TextRange | undefined {
  const text = source.slice(0, preambleEnd(source));
  const begin = /^[ \t]*% acadus:theme begin[^\n]*\n/m.exec(text);
  if (!begin) return undefined;
  const from = begin.index + begin[0].length;
  const end = /^[ \t]*% acadus:theme end/m.exec(text.slice(from));
  return end ? { from, to: from + end.index } : undefined;
}

/** What makes the look of a deck, as it goes into another one. */
export function themePart(source: string): string {
  const range = marked(source);
  if (range) return source.slice(range.from, range.to).trimEnd();
  const commands = themeCommands(source);
  const said = commands.map((c) => source.slice(c.from, c.to));
  const colors = collectDefinitions(source.slice(0, preambleEnd(source))).filter(
    (d) =>
      /^\\(definecolor|providecolor|colorlet)$/.test(d.command) &&
      said.some((text) => {
        const name = /\{\s*([^{}]+?)\s*\}/.exec(d.text)?.[1];
        return name !== undefined && text.includes(name);
      }),
  );
  return [
    ...colors.map((d) => ({ at: d.from, text: d.text })),
    ...commands.map((c, i) => ({ at: c.from, text: said[i] as string })),
  ]
    .sort((a, b) => a.at - b.at)
    .map((part) => part.text)
    .join('\n');
}

/** `source` with its theme part replaced. Everything else stays byte for byte. */
export function replaceTheme(source: string, theme: string): SlideEdit {
  const range = marked(source);
  const commands = themeCommands(source);
  const changes: TextChange[] = [];
  const remove = (command: ThemeCommand): void => {
    // The whole line when nothing else is on it.
    const lineStart = source.lastIndexOf('\n', command.from - 1) + 1;
    const lineEnd = source.indexOf('\n', command.to);
    const alone =
      source.slice(lineStart, command.from).trim() === '' &&
      lineEnd >= 0 &&
      source.slice(command.to, lineEnd).trim() === '';
    changes.push({
      range: alone ? { from: lineStart, to: lineEnd + 1 } : { from: command.from, to: command.to },
      text: '',
    });
  };
  if (range) {
    changes.push({ range, text: `${theme}\n` });
    // A theme loaded elsewhere would win over the new one, or lose to it. Settings of the person stay.
    for (const c of commands) {
      if (LOADING.test(c.name) && (c.to <= range.from || c.from >= range.to)) remove(c);
    }
  } else {
    const block = `${BEGIN}\n${theme}\n${END}\n`;
    const first = commands[0];
    if (first) {
      for (const command of commands) remove(command);
      const at = changes[0] as TextChange;
      const whole = at.range.to > first.to;
      at.text = whole ? block : `\n${block}`;
    } else {
      const at = afterDocumentClass(source);
      changes.push({
        range: { from: at, to: at },
        text: source[at - 1] === '\n' ? block : `\n${block}`,
      });
    }
  }
  changes.sort((a, b) => a.range.from - b.range.from);
  let next = '';
  let at = 0;
  for (const change of changes) {
    next += source.slice(at, change.range.from) + change.text;
    at = change.range.to;
  }
  return { source: next + source.slice(at), changes };
}

function afterDocumentClass(source: string): number {
  const text = maskComments(source);
  const found = /\\documentclass\s*(\[[^\]]*\])?\s*\{[^}]*\}/.exec(text);
  if (!found) return 0;
  const end = found.index + found[0].length;
  const line = source.indexOf('\n', end);
  return line >= 0 && text.slice(end, line).trim() === '' ? line + 1 : end;
}

/** Style files that the preamble loads, such as `beamerthemeMadrid.sty`. */
export function neededFiles(source: string): string[] {
  const text = maskComments(source.slice(0, preambleEnd(source)));
  const names = new Set<string>();
  const kinds: [RegExp, string, string][] = [
    [/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, '', '.sty'],
    [/\\usetheme\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, 'beamertheme', '.sty'],
    [/\\usecolortheme\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, 'beamercolortheme', '.sty'],
    [/\\usefonttheme\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, 'beamerfonttheme', '.sty'],
    [/\\useinnertheme\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, 'beamerinnertheme', '.sty'],
    [/\\useoutertheme\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, 'beameroutertheme', '.sty'],
    [/\\(?:documentclass|LoadClass)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, '', '.cls'],
  ];
  // A package behind `\IfFileExists` is optional.
  const optional = new Set([...text.matchAll(/\\IfFileExists\s*\{([^}]*)\}/g)].map((m) => m[1]));
  for (const [pattern, prefix, suffix] of kinds) {
    for (const match of text.matchAll(pattern)) {
      for (const name of (match[1] as string).split(',')) {
        const file = `${prefix}${name.trim()}${suffix}`;
        if (/^[\w./+-]+$/.test(name.trim()) && !optional.has(file)) names.add(file);
      }
    }
  }
  return [...names];
}
