import { type Operation, serviceKey } from '../contracts';
import type { AcadusKbResult } from '../kb/AcadusKbCli';
import { dollars } from '../kb/format';
import {
  type JsonObject,
  asObject,
  doubleOrNull,
  intOrNull,
  objectsOf,
  stringOrNull,
} from '../kb/jsonAccess';

/** A refusal with a message for the person or the agent. Kotlin: `DiscussResultException`. */
export class DiscussResultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DiscussResultError';
  }
}

/** What the caller knows about a result it just recorded, in case acadus-kb cannot be asked again. Kotlin: `ResultFacts`. */
export interface ResultFacts {
  readonly resultId: string;
  readonly outcome?: string;
  readonly statement?: string;
  readonly tests?: string;
}

/** The session a result is discussed in, and what became of the seed. Kotlin: `DiscussResultInfo`. */
export interface DiscussResultInfo {
  readonly success: boolean;
  readonly message: string;
  readonly resultId: string;
  readonly sessionId?: string | undefined;
  /** The knowledge base tab route of the session, `x/ideation/session/<id>`. */
  readonly route?: string | undefined;
  /** True when acadus-kb stored the seed with the session at no cost (its `session new` takes `--seed`). */
  readonly seeded: boolean;
  /** True when the seed was sent as the first turn, which called a model. */
  readonly seedSent: boolean;
  /** acadus-kb's estimate for sending the seed as a turn, in US dollars, when it gave one. */
  readonly estimatedCostUsd?: number | undefined;
  /** The text that seeds the session: what a first turn would say. */
  readonly seedText: string;
}

/**
 * The "new questions" edge of the loop: a session in the knowledge base seeded with a result.
 *
 * Starting a session calls no model and costs nothing. An acadus-kb that cannot seed a session (read from
 * `ideation session new --help`) gets the seed as the first turn with `ideation say`, which calls a model
 * and files suggestions. Callers ask the person first and show `estimate`, from `say --plan`, which calls
 * nothing. Kotlin: `DiscussResultService`.
 */
export interface DiscussResultService {
  /** Why a result cannot be discussed, or `undefined`. Needs a knowledge base that has ideation and can start sessions. */
  problem(): Promise<string | undefined>;
  /** The seed for `facts`: acadus-kb's own record of the result when it answers, the caller's facts otherwise. */
  seedText(facts: ResultFacts, operation?: Operation): Promise<string>;
  /**
   * Starts the session. With seeding support the seed is stored with it. Otherwise the session is empty and
   * `seedSent` is false; call `sendSeed` after the person confirms.
   */
  start(facts: ResultFacts, operation?: Operation): Promise<DiscussResultInfo>;
  /** What sending the seed would cost, from `ideation say --plan`; `undefined` when acadus-kb gave no estimate. */
  estimate(session: string, seed: string, operation?: Operation): Promise<number | undefined>;
  /** Sends `seed` as the first turn of `session`. Calls a model; the caller has the person's yes. */
  sendSeed(session: string, seed: string, operation?: Operation): Promise<AcadusKbResult>;
}

export const DiscussResultServiceKey = serviceKey<DiscussResultService>('acadus.discussResult');

/** The route of a session in the knowledge base tab. */
export function sessionRoute(session: string): string {
  return `x/ideation/session/${session}`;
}

/** What a tool result says after recording a result, so an agent can continue the loop. */
export function discussResultHint(resultId: string): string {
  return `To discuss this result in a new ideation session, call acadus_discuss_result with resultId ${resultId}.`;
}

/** `about $0.06`, or the words for an estimate acadus-kb did not give. */
export function costText(usd: number | undefined): string {
  return usd === undefined ? 'an amount acadus-kb could not estimate' : `about ${dollars(usd)}`;
}

/** The question put to the person before a turn is sent: it says the turn calls a model and what it may cost. */
export function discussConfirmationText(resultId: string, estimateUsd: number | undefined): string {
  return (
    `Send result ${resultId} as the first turn of the session?\n\n` +
    `A turn calls a model and files suggestions in the knowledge base, so it costs money: ${costText(estimateUsd)} by acadus-kb's estimate. ` +
    'The session is visible to every reader of the knowledge base. Nothing is sent if you say no, and the empty session stays.'
  );
}

const MAX_CONFIGURATIONS = 12;

/** `BigDecimal(value).round(MathContext(4)).stripTrailingZeros().toPlainString()`. */
export function fourSignificantDigits(value: number): string | undefined {
  if (!Number.isFinite(value)) return undefined;
  const negative = value < 0;
  let text = Math.abs(value).toPrecision(4);
  if (text.includes('e')) {
    const [mantissa = '0', exponent = '0'] = text.split('e');
    const digits = mantissa.replace('.', '');
    const pointAt =
      (mantissa.indexOf('.') < 0 ? mantissa.length : mantissa.indexOf('.')) + Number(exponent);
    text =
      pointAt <= 0
        ? `0.${'0'.repeat(-pointAt)}${digits}`
        : pointAt >= digits.length
          ? digits + '0'.repeat(pointAt - digits.length)
          : `${digits.slice(0, pointAt)}.${digits.slice(pointAt)}`;
  }
  if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
  return negative && text !== '0' ? `-${text}` : text;
}

/**
 * The text that opens a session about a result. It starts with a letter, since `ideation say` reads a leading
 * `-` as an option. Built from acadus-kb's own record of the result (`ideation result show`) when it answers,
 * else from the facts the caller has. Kotlin: `ResultSeed.build`.
 */
export function buildResultSeed(facts: ResultFacts, details: JsonObject | undefined): string {
  const text = (o: JsonObject | undefined, key: string): string => stringOrNull(o?.[key]) ?? '';
  const idea = asObject(details?.['idea']);
  const outcome = text(details, 'outcome') || (facts.outcome ?? '');
  const statement = text(details, 'statement') || (facts.statement ?? '');
  const tests = text(details, 'tests') || (facts.tests ?? '');
  const version = /@([0-9]+)$/.exec(tests)?.[1];
  const title = text(idea, 'title');
  const tested = text(idea, 'statement_tested');
  let out = `Result ${facts.resultId}`;
  if (tests !== '') out += ` tested ${tests.slice(tests.lastIndexOf('/') + 1)}`;
  if (title !== '') out += ` ("${title}"${version !== undefined ? `, version ${version}` : ''})`;
  out += '.\n';
  if (tested !== '') out += `The idea as tested: ${tested}\n`;
  if (outcome !== '') out += `Outcome: ${outcome}.\n`;
  if (statement !== '') out += `What it showed: ${statement}\n`;
  const experiment = asObject(details?.['experiment']);
  if (experiment && details) {
    const aggregate = asObject(experiment['aggregate']);
    const configurations = objectsOf(aggregate?.['configurations']);
    const runs = Array.isArray(details['runs']) ? details['runs'].length : undefined;
    out += `Experiment ${text(experiment, 'id')}: aggregate over ${runs ?? 'its'} runs in ${configurations.length} configurations.\n`;
    for (const c of configurations.slice(0, MAX_CONFIGURATIONS)) {
      const metrics = Object.entries(asObject(c['metrics']) ?? {})
        .map(([name, m]) => {
          const o = asObject(m);
          const mean = doubleOrNull(o?.['mean']);
          const n = intOrNull(o?.['n']);
          const shown = mean === undefined ? undefined : fourSignificantDigits(mean);
          return `${name} mean ${shown ?? '?'}${n !== undefined ? ` (n=${n})` : ''}`;
        })
        .join('; ');
      out += `- ${text(c, 'key')}: ${metrics}\n`;
    }
    if (configurations.length > MAX_CONFIGURATIONS) {
      out += `- and ${configurations.length - MAX_CONFIGURATIONS} more configurations.\n`;
    }
  }
  out +=
    'What new questions does this result raise, and does it change how the idea should be stated?';
  return out;
}
