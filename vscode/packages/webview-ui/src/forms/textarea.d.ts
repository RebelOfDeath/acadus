import type { HTMLAttributes } from 'preact';

/** `vscode-textarea`, which the kit does not have yet, with the attributes the forms set. */
declare module 'preact' {
  namespace JSX {
    interface IntrinsicElements {
      'vscode-textarea': HTMLAttributes<HTMLElement> & Record<string, unknown>;
    }
  }
}
