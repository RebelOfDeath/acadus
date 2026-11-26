import { cx } from '../classNames';

export type IconTone =
  'passed' | 'failed' | 'error' | 'warning' | 'info' | 'queued' | 'skipped' | 'running';

/**
 * A codicon glyph. Decorative by default (hidden from screen readers); pass `label` when the icon is the only
 * thing that says something, for example a state icon without text next to it.
 */
export function Icon(props: { name: string; tone?: IconTone; spin?: boolean; label?: string }) {
  const { name, tone, spin, label } = props;
  return (
    <span
      class={cx(
        'acadus-icon',
        'codicon',
        `codicon-${name}`,
        tone && `acadus-icon--${tone}`,
        spin && 'codicon-modifier-spin',
      )}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : 'true'}
    />
  );
}
