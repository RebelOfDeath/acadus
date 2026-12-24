import { parseRational, type Rational } from './rational';

/**
 * The language of text rules: comparisons (`< <= > >= == !=`), `a ~ b within t`, numbers, artifact ids,
 * `+ - * /`, parentheses, `min(...)`, `max(...)`, and `and`, `or`, `not`. It has no variables, loops or user
 * functions. The specification is `docs/agents/manuscript/text-rules.md`. Kotlin: `engine/rules/RuleParser.kt`.
 */
export type CompareOp = '<' | '<=' | '>' | '>=' | '==' | '!=';
export type ArithmeticOp = '+' | '-' | '*' | '/';

export type RuleNode =
  | { kind: 'number'; start: number; value: Rational }
  | { kind: 'name'; start: number; id: string }
  | { kind: 'negate'; start: number; operand: RuleNode }
  | { kind: 'arithmetic'; start: number; op: ArithmeticOp; left: RuleNode; right: RuleNode }
  | { kind: 'extreme'; start: number; fn: 'min' | 'max'; args: RuleNode[] }
  | { kind: 'compare'; start: number; op: CompareOp; left: RuleNode; right: RuleNode }
  | { kind: 'near'; start: number; left: RuleNode; right: RuleNode; tolerance: RuleNode }
  | { kind: 'not'; start: number; operand: RuleNode }
  | { kind: 'logic'; start: number; op: 'and' | 'or'; left: RuleNode; right: RuleNode };

export interface ParsedRule {
  readonly node: RuleNode;
  /** The rule with regular spacing, as in `a < min(b, c)`, so that spacing does not make two rules of one. */
  readonly canonical: string;
  /** The artifact ids the rule names, each once, in order of appearance. */
  readonly ids: readonly string[];
}

/** A rule that cannot be read. `position` is the 0-based offset into the rule's text. */
export class RuleSyntaxError extends Error {
  override readonly name = 'RuleSyntaxError';
  constructor(
    message: string,
    readonly position: number,
  ) {
    super(message);
  }
}

interface Token {
  readonly type: 'number' | 'word' | 'symbol' | 'end';
  readonly text: string;
  readonly at: number;
}

/** A longer rule, or one nested deeper, is refused. */
const MAX_LENGTH = 2000;
const MAX_DEPTH = 100;

const RESERVED = new Set(['and', 'or', 'not', 'within']);
const NUMBER = /(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/y;
const WORD = /[A-Za-z0-9_]+/y;
const SYMBOL = /<=|>=|==|!=|[<>+\-*/(),~]/y;

function matchAt(pattern: RegExp, text: string, at: number): string {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0] ?? '';
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < text.length) {
    const char = text.charAt(at);
    if (char === ' ' || char === '\t' || char === '\r') {
      at++;
      continue;
    }
    const symbol = matchAt(SYMBOL, text, at);
    if (symbol !== '') {
      tokens.push({ type: 'symbol', text: symbol, at });
      at += symbol.length;
      continue;
    }
    // An artifact id may start with a digit (`3d_accuracy`), so the longer of the two readings wins.
    const number = matchAt(NUMBER, text, at);
    const word = matchAt(WORD, text, at);
    if (word.length > number.length) {
      tokens.push({ type: 'word', text: word, at });
      at += word.length;
      continue;
    }
    if (number !== '') {
      tokens.push({ type: 'number', text: number, at });
      at += number.length;
      continue;
    }
    if (char === '=') throw new RuleSyntaxError('Use == to compare two values.', at);
    if (char === '%') {
      throw new RuleSyntaxError(
        'Write a percentage as the number in the result file, without the % sign.',
        at,
      );
    }
    throw new RuleSyntaxError(
      `Unexpected '${String.fromCodePoint(text.codePointAt(at) ?? 0)}'.`,
      at,
    );
  }
  tokens.push({ type: 'end', text: '', at: text.length });
  return tokens;
}

const COMPARE_OPS: ReadonlySet<string> = new Set(['<', '<=', '>', '>=', '==', '!=']);

function isTruth(node: RuleNode): boolean {
  return (
    node.kind === 'compare' || node.kind === 'near' || node.kind === 'not' || node.kind === 'logic'
  );
}

function asNumber(node: RuleNode): RuleNode {
  if (isTruth(node)) {
    throw new RuleSyntaxError('Expected a number here, found a comparison.', node.start);
  }
  return node;
}

function asTruth(node: RuleNode): RuleNode {
  if (!isTruth(node)) {
    throw new RuleSyntaxError('Expected a comparison here, such as a < b.', node.start);
  }
  return node;
}

class Parser {
  private index = 0;
  private depth = 0;

  constructor(private readonly tokens: readonly Token[]) {}

  rule(): RuleNode {
    const node = this.or();
    const rest = this.peek();
    if (rest.type !== 'end') throw this.unexpected(rest);
    return asTruth(node);
  }

  private peek(): Token {
    return this.tokens[this.index] as Token;
  }

  private take(): Token {
    const token = this.peek();
    if (token.type !== 'end') this.index++;
    return token;
  }

  private isWord(text: string): boolean {
    const token = this.peek();
    return token.type === 'word' && token.text === text;
  }

  private isSymbol(text: string): boolean {
    const token = this.peek();
    return token.type === 'symbol' && token.text === text;
  }

  private unexpected(token: Token): RuleSyntaxError {
    return token.type === 'end'
      ? new RuleSyntaxError('The rule ends too early.', token.at)
      : new RuleSyntaxError(`Unexpected '${token.text}'.`, token.at);
  }

  private nested<T>(read: () => T): T {
    if (++this.depth > MAX_DEPTH) {
      throw new RuleSyntaxError('The rule is nested too deeply.', this.peek().at);
    }
    const result = read();
    this.depth--;
    return result;
  }

  private or(): RuleNode {
    let left = this.and();
    while (this.isWord('or')) {
      asTruth(left);
      this.take();
      left = { kind: 'logic', op: 'or', start: left.start, left, right: asTruth(this.and()) };
    }
    return left;
  }

  private and(): RuleNode {
    let left = this.not();
    while (this.isWord('and')) {
      asTruth(left);
      this.take();
      left = { kind: 'logic', op: 'and', start: left.start, left, right: asTruth(this.not()) };
    }
    return left;
  }

  private not(): RuleNode {
    if (!this.isWord('not')) return this.comparison();
    const start = this.take().at;
    return { kind: 'not', start, operand: asTruth(this.nested(() => this.not())) };
  }

  private comparison(): RuleNode {
    const left = this.sum();
    const operator = this.peek();
    if (operator.type !== 'symbol') return left;
    let node: RuleNode;
    if (operator.text === '~') {
      asNumber(left);
      this.take();
      const right = asNumber(this.sum());
      if (!this.isWord('within')) {
        throw new RuleSyntaxError(
          'Expected within and a tolerance, such as a ~ b within 0.02.',
          this.peek().at,
        );
      }
      this.take();
      node = { kind: 'near', start: left.start, left, right, tolerance: asNumber(this.sum()) };
    } else if (COMPARE_OPS.has(operator.text)) {
      asNumber(left);
      this.take();
      const right = asNumber(this.sum());
      node = { kind: 'compare', op: operator.text as CompareOp, start: left.start, left, right };
    } else return left;
    const next = this.peek();
    if (next.type === 'symbol' && (next.text === '~' || COMPARE_OPS.has(next.text))) {
      throw new RuleSyntaxError('Join two comparisons with and: a < b and b < c.', next.at);
    }
    return node;
  }

  private sum(): RuleNode {
    let left = this.product();
    while (this.isSymbol('+') || this.isSymbol('-')) {
      asNumber(left);
      const op = this.take().text as ArithmeticOp;
      const right = asNumber(this.product());
      left = { kind: 'arithmetic', op, start: left.start, left, right };
    }
    return left;
  }

  private product(): RuleNode {
    let left = this.unary();
    while (this.isSymbol('*') || this.isSymbol('/')) {
      asNumber(left);
      const op = this.take().text as ArithmeticOp;
      const right = asNumber(this.unary());
      left = { kind: 'arithmetic', op, start: left.start, left, right };
    }
    return left;
  }

  private unary(): RuleNode {
    if (!this.isSymbol('-')) return this.primary();
    const start = this.take().at;
    return { kind: 'negate', start, operand: asNumber(this.nested(() => this.unary())) };
  }

  private primary(): RuleNode {
    const token = this.take();
    if (token.type === 'number') {
      const value = parseRational(token.text);
      if (!value) throw new RuleSyntaxError('The number is too long.', token.at);
      return { kind: 'number', start: token.at, value };
    }
    if (token.type === 'word' && !RESERVED.has(token.text)) {
      if ((token.text === 'min' || token.text === 'max') && this.isSymbol('(')) {
        this.take();
        const args = [this.argument()];
        while (this.isSymbol(',')) {
          this.take();
          args.push(this.argument());
        }
        this.close();
        return { kind: 'extreme', fn: token.text, start: token.at, args };
      }
      return { kind: 'name', start: token.at, id: token.text };
    }
    if (token.type === 'symbol' && token.text === '(') {
      const inner = this.nested(() => this.or());
      this.close();
      return { ...inner, start: token.at };
    }
    throw this.unexpected(token);
  }

  private argument(): RuleNode {
    return asNumber(this.nested(() => this.sum()));
  }

  private close(): void {
    const token = this.take();
    if (token.type !== 'symbol' || token.text !== ')') throw this.unexpected(token);
  }
}

function collectIds(node: RuleNode, ids: Set<string>): void {
  switch (node.kind) {
    case 'number':
      return;
    case 'name':
      ids.add(node.id);
      return;
    case 'negate':
    case 'not':
      collectIds(node.operand, ids);
      return;
    case 'extreme':
      for (const arg of node.args) collectIds(arg, ids);
      return;
    case 'near':
      collectIds(node.left, ids);
      collectIds(node.right, ids);
      collectIds(node.tolerance, ids);
      return;
    case 'arithmetic':
    case 'compare':
    case 'logic':
      collectIds(node.left, ids);
      collectIds(node.right, ids);
  }
}

/** Reads the text of a rule. Throws {@link RuleSyntaxError} with the place of the first error. */
export function parseRule(text: string): ParsedRule {
  if (text.length > MAX_LENGTH) throw new RuleSyntaxError('The rule is too long.', MAX_LENGTH);
  const tokens = tokenize(text);
  if (tokens.length === 1) throw new RuleSyntaxError('The rule is empty.', 0);
  const node = new Parser(tokens).rule();
  const ids = new Set<string>();
  collectIds(node, ids);
  if (ids.size === 0) {
    throw new RuleSyntaxError('The rule names no value. Use the id of a tracked value.', 0);
  }
  return {
    node,
    canonical: spaced(tokens.slice(0, -1).map((token) => token.text)),
    ids: [...ids],
  };
}

function spaced(tokens: readonly string[]): string {
  let text = '';
  tokens.forEach((token, i) => {
    const before = tokens[i - 1];
    const tight =
      before === undefined ||
      before === '(' ||
      token === ')' ||
      token === ',' ||
      (token === '(' && (before === 'min' || before === 'max'));
    text += tight ? token : ` ${token}`;
  });
  return text;
}
