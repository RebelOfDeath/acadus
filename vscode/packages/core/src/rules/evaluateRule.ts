import type { ParsedRule, RuleNode } from './parseRule';
import { parseRational, type Rational, rational } from './rational';

/** What a rule's name stands for. `raw` is the extracted text before the display format, `shown` the text in the paper. */
export type RuleValue =
  | { readonly kind: 'value'; readonly raw: string; readonly shown: string }
  | { readonly kind: 'missing' }
  | { readonly kind: 'figure' }
  | { readonly kind: 'unknown' };

export type RuleOutcome =
  | {
      readonly result: 'holds' | 'broken';
      /** Pairs of values that differ but print the same, as sentences. */
      readonly warnings: readonly string[];
    }
  | { readonly result: 'cannot_check'; readonly reasons: readonly string[] };

interface Quantity {
  readonly value: Rational;
  /** The one artifact the number is, for a plain name and for the pick of `min` and `max`. */
  readonly source?: { readonly id: string; readonly shown: string };
}

class CannotCheck extends Error {}

const MAX_QUOTED = 40;

function problemOf(id: string, value: RuleValue): string | undefined {
  switch (value.kind) {
    case 'unknown':
      return `Unknown id '${id}'.`;
    case 'figure':
      return `'${id}' is a figure and has no value.`;
    case 'missing':
      return `'${id}' has no value yet.`;
    case 'value':
      return parseRational(value.raw) === undefined
        ? `The value of '${id}' is not a number: ${value.raw.slice(0, MAX_QUOTED)}.`
        : undefined;
  }
}

/**
 * Tests a rule against the values. Every name must have a number, even in a part of an `or` that would not
 * matter, so that a rule is never reported as holding while part of it could not be read.
 * Kotlin: `engine/rules/RuleEvaluator.kt`.
 */
export function evaluateRule(rule: ParsedRule, lookup: (id: string) => RuleValue): RuleOutcome {
  const numbers = new Map<string, Quantity>();
  const reasons: string[] = [];
  for (const id of rule.ids) {
    const value = lookup(id);
    const problem = problemOf(id, value);
    if (problem !== undefined) reasons.push(problem);
    else if (value.kind === 'value') {
      numbers.set(id, {
        value: parseRational(value.raw) as Rational,
        source: { id, shown: value.shown },
      });
    }
  }
  if (reasons.length > 0) return { result: 'cannot_check', reasons };

  const warnings: string[] = [];
  const number = (node: RuleNode): Quantity => {
    switch (node.kind) {
      case 'number':
        return { value: node.value };
      case 'name':
        return numbers.get(node.id) as Quantity;
      case 'negate':
        return { value: rational.negate(number(node.operand).value) };
      case 'arithmetic': {
        const left = number(node.left).value;
        const right = number(node.right).value;
        switch (node.op) {
          case '+':
            return { value: rational.add(left, right) };
          case '-':
            return { value: rational.subtract(left, right) };
          case '*':
            return { value: rational.multiply(left, right) };
          case '/':
            if (right.num === 0n) throw new CannotCheck('The rule divides by zero.');
            return { value: rational.divide(left, right) };
        }
      }
      // eslint-disable-next-line no-fallthrough -- every operator above returns
      case 'extreme': {
        const wanted = node.fn === 'min' ? -1 : 1;
        return node.args
          .map(number)
          .reduce((best, next) =>
            rational.compare(next.value, best.value) === wanted ? next : best,
          );
      }
      default:
        throw new Error(`Not a number: ${node.kind}`);
    }
  };
  const truth = (node: RuleNode): boolean => {
    switch (node.kind) {
      case 'logic': {
        // Both sides are always tested, so a division by zero or a warning on either side is seen.
        const left = truth(node.left);
        const right = truth(node.right);
        return node.op === 'and' ? left && right : left || right;
      }
      case 'not':
        return !truth(node.operand);
      case 'near': {
        const gap = rational.subtract(number(node.left).value, number(node.right).value);
        return rational.compare(rational.abs(gap), number(node.tolerance).value) <= 0;
      }
      case 'compare': {
        const left = number(node.left);
        const right = number(node.right);
        const order = rational.compare(left.value, right.value);
        if (
          order !== 0 &&
          left.source &&
          right.source &&
          left.source.shown === right.source.shown
        ) {
          const warning = `${left.source.id} and ${right.source.id} differ, but both print as ${left.source.shown}.`;
          if (!warnings.includes(warning)) warnings.push(warning);
        }
        switch (node.op) {
          case '<':
            return order < 0;
          case '<=':
            return order <= 0;
          case '>':
            return order > 0;
          case '>=':
            return order >= 0;
          case '==':
            return order === 0;
          case '!=':
            return order !== 0;
        }
      }
      // eslint-disable-next-line no-fallthrough -- every operator above returns
      default:
        throw new Error(`Not a comparison: ${node.kind}`);
    }
  };
  try {
    return { result: truth(rule.node) ? 'holds' : 'broken', warnings };
  } catch (error) {
    if (error instanceof CannotCheck) return { result: 'cannot_check', reasons: [error.message] };
    throw error;
  }
}
