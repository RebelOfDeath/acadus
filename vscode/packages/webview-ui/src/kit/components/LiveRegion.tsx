import { useEffect, useState } from 'preact/hooks';

let listener: ((message: string) => void) | undefined;

/**
 * Say something to screen readers without showing it, for results that appear without focus moving (a list
 * that was filtered, a run that finished). Needs a `LiveRegion` on the page, which `bootstrapView` adds.
 */
export function announce(message: string): void {
  listener?.(message);
}

export function LiveRegion() {
  const [text, setText] = useState('');
  useEffect(() => {
    listener = (message) => {
      // Clearing first makes a repeated message read again.
      setText('');
      setTimeout(() => setText(message), 20);
    };
    return () => {
      listener = undefined;
    };
  }, []);
  return (
    <div class="acadus-visually-hidden" role="status" aria-live="polite">
      {text}
    </div>
  );
}
