/**
 * Instants of a run record: `yyyy-MM-ddTHH:mm:ss.SSSZ` in UTC, to the millisecond. Kotlin:
 * `RunRecords.instant`, `parseInstant` and `timeFromRunId`.
 */

/** `at` as `2026-10-31T12:00:00.123Z`, the form every instant of a version 2 record takes. */
export function formatInstant(at: Date | number = Date.now()): string {
  const date = typeof at === 'number' ? new Date(at) : at;
  return date.toISOString();
}

const ISO_INSTANT =
  /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,9}))?)?(Z|[+-]\d\d:\d\d(?::\d\d)?)?$/;

/**
 * An ISO-8601 instant (`Instant.parse`), an offset date time, or a local time without a zone, which is read as UTC.
 * Returns epoch milliseconds, or `null` when the text is none of them.
 */
export function parseInstant(text: string): number | null {
  const match = ISO_INSTANT.exec(text.trim());
  if (match === null) return null;
  const [, year, month, day, hour, minute, second = '0', fraction = '', zone = 'Z'] = match;
  const millis = Number((fraction + '000').slice(0, 3));
  let time = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
    millis,
  );
  const probe = new Date(time);
  // Date.UTC rolls over (month 13, day 40); a calendar that is not valid is not an instant.
  if (
    probe.getUTCFullYear() !== Number(year) ||
    probe.getUTCMonth() !== Number(month) - 1 ||
    probe.getUTCDate() !== Number(day) ||
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    Number(second) > 59
  ) {
    return null;
  }
  if (zone !== 'Z') {
    const sign = zone.startsWith('-') ? -1 : 1;
    const [h = '0', m = '0', s = '0'] = zone.slice(1).split(':');
    time -= sign * ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000;
  }
  return time;
}

const STAMP_MS = /-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})(?:-\d+)?$/;
const STAMP_S = /-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)(?:-\d+)?$/;

/** The UTC time inside a run id, with or without milliseconds (the old Python helper named files without), as an instant. */
export function timeFromRunId(runId: string): string | null {
  const ms = STAMP_MS.exec(runId);
  if (ms !== null) return `${ms[1]}T${ms[2]}:${ms[3]}:${ms[4]}.${ms[5]}Z`;
  const s = STAMP_S.exec(runId);
  if (s !== null) return `${s[1]}T${s[2]}:${s[3]}:${s[4]}.000Z`;
  return null;
}

/** `yyyy-MM-dd'T'HH-mm-ss-SSS` in UTC: the time part of a run id. */
export function runIdStamp(at: Date | number): string {
  return formatInstant(at).replace(/:/g, '-').replace('.', '-').replace(/Z$/, '');
}
