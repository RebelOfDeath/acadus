import type { ComponentChildren } from 'preact';
import { cx } from '../classNames';
import { Icon } from './Icon';
import { IconButton } from './IconButton';

export type BannerTone = 'info' | 'warning' | 'error';

const ICONS: Record<BannerTone, string> = { info: 'info', warning: 'warning', error: 'error' };

/**
 * A message that stays in the view until the problem is gone or the user hides it. Errors and warnings use
 * `role="alert"` so a screen reader reads them when they appear; information uses `role="status"`.
 */
export function Banner(props: {
  tone?: BannerTone;
  title?: string;
  children?: ComponentChildren;
  actions?: ComponentChildren;
  /** Adds a close button that calls this. */
  onDismiss?: () => void;
}) {
  const tone = props.tone ?? 'info';
  return (
    <div
      class={cx('acadus-banner', tone !== 'info' && `acadus-banner--${tone}`)}
      role={tone === 'info' ? 'status' : 'alert'}
    >
      <Icon
        name={ICONS[tone]}
        tone={tone === 'error' ? 'error' : tone === 'warning' ? 'warning' : 'info'}
      />
      <div class="acadus-banner__body">
        {props.title ? <div class="acadus-banner__title">{props.title}</div> : null}
        {props.children}
        {props.actions ? <div class="acadus-banner__actions">{props.actions}</div> : null}
      </div>
      {props.onDismiss ? (
        <IconButton icon="close" label="Dismiss" onClick={props.onDismiss} />
      ) : null}
    </div>
  );
}
