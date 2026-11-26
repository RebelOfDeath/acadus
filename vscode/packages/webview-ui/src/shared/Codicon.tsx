/** A codicon from @vscode/codicons. Decorative: the label belongs on the element around it. */
export function Codicon({ name, className }: { name: string; className?: string }) {
  return (
    <span class={`codicon codicon-${name}${className ? ` ${className}` : ''}`} aria-hidden="true" />
  );
}
