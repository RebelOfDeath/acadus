import type { HTMLAttributes } from 'preact';

/** The few `@vscode-elements` tags the kit uses, with the attributes it sets. */
type ElementAttributes = HTMLAttributes<HTMLElement> & Record<string, unknown>;

declare module 'preact' {
  namespace JSX {
    interface IntrinsicElements {
      'vscode-button': ElementAttributes;
      'vscode-textfield': ElementAttributes;
      'vscode-checkbox': ElementAttributes;
      'vscode-single-select': ElementAttributes;
      'vscode-option': ElementAttributes;
      'vscode-progress-ring': ElementAttributes;
    }
  }
}
