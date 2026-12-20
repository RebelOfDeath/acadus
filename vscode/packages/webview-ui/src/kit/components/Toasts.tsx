import { useCallback, useRef, useState } from 'preact/hooks';
import { useHostListener } from '../host';
import { Icon } from './Icon';
import { announce } from './LiveRegion';

interface Toast {
  readonly id: number;
  readonly level: 'info' | 'warning' | 'error';
  readonly message: string;
}

const TOAST_MS = 6000;

/** Shows the `toast` events of the host for a few seconds, and says them to screen readers. */
export function Toasts() {
  const [toast, setToast] = useState<Toast | undefined>();
  const next = useRef(1);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const show = useCallback((level: Toast['level'], message: string) => {
    clearTimeout(timer.current);
    setToast({ id: next.current++, level, message });
    announce(message);
    timer.current = setTimeout(() => setToast(undefined), TOAST_MS);
  }, []);

  useHostListener('toast', (payload) => show(payload.level, payload.message));

  if (!toast) return null;
  return (
    <div class="acadus-toast" role={toast.level === 'error' ? 'alert' : 'status'}>
      <Icon
        name={toast.level === 'error' ? 'error' : toast.level === 'warning' ? 'warning' : 'info'}
      />{' '}
      {toast.message}
    </div>
  );
}
