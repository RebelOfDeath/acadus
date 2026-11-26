/**
 * Decode the source text of one Python string literal (prefix, quotes, body) into its value,
 * the way PyStringLiteralExpression.stringValue does for the cases that matter here: raw strings
 * keep backslashes, other strings decode the common escapes, f-string replacement fields stay as
 * written (assumption about PSI, see docs/spikes/python-parse.md).
 */
export function decodeLiteral(text: string): string {
  const m = /^([A-Za-z]{0,2})("""|'''|"|')/.exec(text);
  if (!m) return text;
  const prefix = (m[1] ?? '').toLowerCase();
  const quote = m[2] ?? '"';
  let body = text.slice(m[0].length);
  if (body.endsWith(quote)) body = body.slice(0, body.length - quote.length);
  if (prefix.includes('r')) return body;
  return body.replace(/\\(\r\n|\n|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|.)/gs, (all, e: string) => {
    switch (e[0]) {
      case '\n':
      case '\r':
        return '';
      case '\\': return '\\';
      case "'": return "'";
      case '"': return '"';
      case 'n': return '\n';
      case 't': return '\t';
      case 'r': return '\r';
      case 'x':
      case 'u':
        return e.length > 1 ? String.fromCharCode(parseInt(e.slice(1), 16)) : all;
      default: return all;
    }
  });
}
