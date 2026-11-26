/**
 * Decode the source text of one Python string literal (prefix, quotes, body) into its value, the way
 * `PyStringLiteralExpression.stringValue` does for the cases that matter here: raw strings keep backslashes,
 * other strings decode the common escapes, and the replacement fields of an f-string stay as written (an
 * assumption about PyCharm's PSI that the spike could not run; see `docs/spikes/python-parse.md`).
 */
export function decodeLiteral(text: string): string {
  const match = /^([A-Za-z]{0,2})("""|'''|"|')/.exec(text);
  if (!match) return text;
  const prefix = (match[1] ?? '').toLowerCase();
  const quote = match[2] ?? '"';
  let body = text.slice(match[0].length);
  if (body.endsWith(quote)) body = body.slice(0, body.length - quote.length);
  if (prefix.includes('r')) return body;
  return body.replace(/\\(\r\n|\n|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|.)/gs, (all, escape: string) => {
    switch (escape[0]) {
      case '\n':
      case '\r':
        return '';
      case '\\':
        return '\\';
      case "'":
        return "'";
      case '"':
        return '"';
      case 'n':
        return '\n';
      case 't':
        return '\t';
      case 'r':
        return '\r';
      case 'x':
      case 'u':
        return escape.length > 1 ? String.fromCharCode(Number.parseInt(escape.slice(1), 16)) : all;
      default:
        return all;
    }
  });
}
