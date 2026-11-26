import type { HTMLAttributes } from 'preact';

declare module 'preact' {
  namespace JSX {
    interface IntrinsicElements {
      'vscode-textarea': HTMLAttributes<HTMLElement> & Record<string, unknown>;
    }
  }
}
