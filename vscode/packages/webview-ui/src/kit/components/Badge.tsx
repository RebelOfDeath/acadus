import { FRESHNESS_LOOK, type FreshnessState } from '../../protocol';
import { cx } from '../classNames';
import { Icon } from './Icon';

/**
 * The freshness of an artifact as an icon and a text. The text is always there, so the state is not carried by
 * colour alone (high-contrast themes and colour-blind users). `label` replaces the default text.
 */
export function FreshnessBadge(props: {
  state: FreshnessState;
  label?: string;
  iconOnly?: boolean;
}) {
  const look = FRESHNESS_LOOK[props.state];
  const text = props.label ?? look.label;
  return (
    <span class={cx('acadus-badge', `acadus-badge--${props.state}`)} title={text}>
      <Icon name={look.icon} tone={look.tone} label={props.iconOnly ? text : undefined} />
      {props.iconOnly ? null : <span class="acadus-badge__label">{text}</span>}
    </span>
  );
}

/** A small round number, like the badge on a view. */
export function CountBadge(props: { count: number; label?: string }) {
  return (
    <span class="acadus-count" aria-label={props.label}>
      {props.count}
    </span>
  );
}
