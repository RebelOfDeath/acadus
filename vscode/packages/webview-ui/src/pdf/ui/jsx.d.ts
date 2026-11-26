import 'preact';

/** The @vscode-elements tags the viewer uses, typed loosely: their properties are set as attributes or properties by Preact. */
type ElementProps = Record<string, unknown> & { children?: unknown; class?: string; ref?: unknown };

declare module 'preact' {
  namespace JSX {
    interface IntrinsicElements {
      'vscode-button': ElementProps;
      'vscode-icon': ElementProps;
      'vscode-option': ElementProps;
      'vscode-single-select': ElementProps;
      'vscode-textfield': ElementProps;
      'vscode-toolbar-button': ElementProps;
    }
  }
}
