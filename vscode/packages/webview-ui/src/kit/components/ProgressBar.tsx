/**
 * A segmented bar: finished, failed and running parts of a total. The numbers are in the accessible name, since
 * the colours alone do not say anything to a screen reader.
 */
export function ProgressBar(props: {
  total: number;
  passed: number;
  failed?: number;
  running?: number;
  label: string;
}) {
  const total = Math.max(props.total, 0);
  const share = (n: number | undefined) =>
    total === 0 || !n ? 0 : Math.min(100, (n / total) * 100);
  return (
    <div
      class="acadus-progress"
      role="progressbar"
      aria-label={props.label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={Math.min(total, props.passed + (props.failed ?? 0))}
    >
      <span
        class="acadus-progress__part acadus-progress__part--passed"
        style={{ width: `${share(props.passed)}%` }}
      />
      <span
        class="acadus-progress__part acadus-progress__part--failed"
        style={{ width: `${share(props.failed)}%` }}
      />
      <span
        class="acadus-progress__part acadus-progress__part--running"
        style={{ width: `${share(props.running)}%` }}
      />
    </div>
  );
}
