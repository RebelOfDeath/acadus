// Typings for the @vscode-elements web components used in JSX. Only what the webviews of this package use.
import 'preact';

type ElementProps = preact.JSX.HTMLAttributes<HTMLElement> & {
  [attribute: string]: unknown;
};

declare module 'preact' {
  namespace JSX {
    interface IntrinsicElements {
      'vscode-button': ElementProps;
      'vscode-checkbox': ElementProps;
      'vscode-textfield': ElementProps;
      'vscode-textarea': ElementProps;
      'vscode-single-select': ElementProps;
      'vscode-option': ElementProps;
      'vscode-badge': ElementProps;
      'vscode-divider': ElementProps;
      'vscode-label': ElementProps;
      'vscode-form-helper': ElementProps;
      'vscode-progress-ring': ElementProps;
    }
  }
}
