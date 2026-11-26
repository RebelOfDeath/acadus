import type { RunDisplayState, RunRow } from '@acadus/webview-ui/views/runs/protocol';
import type { RunEntry } from '../ports';

const STARTED_FORMAT = (timeZone: string | undefined) =>
  new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(timeZone ? { timeZone } : {}),
  });

/**
 * `Nov 26, 14:05` in the local time zone, English month names, or the text as it is when it is not a date.
 * Kotlin: `RunsPanel.formatStarted` (`MMM d, HH:mm`). `timeZone` is for tests.
 */
export function formatStarted(timestamp: string | null | undefined, timeZone?: string): string {
  if (!timestamp || timestamp.trim() === '') return '';
  const time = Date.parse(timestamp);
  if (Number.isNaN(time) || !/^\d{4}-\d{2}-\d{2}T/.test(timestamp)) return timestamp;
  const parts = STARTED_FORMAT(timeZone).formatToParts(new Date(time));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('month')} ${get('day')}, ${get('hour')}:${get('minute')}`;
}

/** `1.5 s`, with one decimal and a point whatever the locale (Kotlin: `%.1f s` in the root locale). */
export function formatDuration(durationMs: number | null | undefined): string {
  if (durationMs === null || durationMs === undefined || !Number.isFinite(durationMs)) return '';
  return `${(durationMs / 1000).toFixed(1)} s`;
}

function displayState(entry: RunEntry): { state: RunDisplayState; text: string } {
  switch (entry.state) {
    case 'queued':
      return { state: 'queued', text: 'queued' };
    case 'running':
      return { state: 'running', text: 'running' };
    case 'cancelled':
      return { state: 'cancelled', text: 'cancelled' };
    case 'lost':
      return { state: 'lost', text: 'lost' };
    case 'finished':
      return { state: 'finished', text: 'finished' };
    default:
      if (entry.timedOut) return { state: 'timed-out', text: 'timed out' };
      if (entry.exitCode !== null)
        return { state: 'failed', text: `failed, exit ${entry.exitCode}` };
      return { state: 'failed', text: 'failed' };
  }
}

/** The row of the Runs table for a record. */
export function runRow(entry: RunEntry, timeZone?: string): RunRow {
  const { state, text } = displayState(entry);
  const script = entry.script ?? '';
  const dot = script.lastIndexOf('.');
  return {
    id: entry.runId,
    producer: entry.producerId,
    scriptExtension: dot > script.lastIndexOf('/') && dot >= 0 ? script.slice(dot + 1) : '',
    started: formatStarted(entry.timestamp, timeZone),
    startedSort: entry.timestamp ?? '',
    state,
    stateText: text,
    runner: entry.runner,
    target: entry.target ?? '',
    detail: entry.detail ?? '',
    duration: formatDuration(entry.durationMs),
    durationMs: entry.durationMs,
    active: entry.state === 'queued' || entry.state === 'running',
    viaExp: entry.runner === 'acadus-exp',
    hasLogs: Boolean(entry.stderrFile ?? entry.stdoutFile),
  };
}
