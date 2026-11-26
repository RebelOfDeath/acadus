import type { ComponentChildren } from 'preact';

/** Value of the element that raised an event (the web components expose `value` and `checked` as properties). */
export function valueOf(event: Event): string {
  const value = (event.currentTarget as unknown as { value?: unknown }).value;
  return typeof value === 'string' ? value : '';
}

export function checkedOf(event: Event): boolean {
  return (event.currentTarget as unknown as { checked?: unknown }).checked === true;
}

interface FieldFrameProps {
  id: string;
  label: string;
  helper?: ComponentChildren;
  error?: string | undefined;
  children: ComponentChildren;
}

function FieldFrame({ id, label, helper, error, children }: FieldFrameProps) {
  return (
    <div class="field">
      <label class="field-label" for={id}>
        {label}
      </label>
      {children}
      {error ? (
        <p class="field-error" role="alert" id={`${id}-error`}>
          {error}
        </p>
      ) : (
        helper && (
          <p class="field-helper" id={`${id}-help`}>
            {helper}
          </p>
        )
      )}
    </div>
  );
}

export interface TextFieldProps {
  id: string;
  label: string;
  value: string;
  onValue: (value: string) => void;
  helper?: ComponentChildren;
  error?: string | undefined;
  placeholder?: string;
  type?: 'text' | 'password';
  autofocus?: boolean;
}

export function TextField({
  id,
  label,
  value,
  onValue,
  helper,
  error,
  placeholder,
  type,
  autofocus,
}: TextFieldProps) {
  return (
    <FieldFrame id={id} label={label} helper={helper} error={error}>
      <vscode-textfield
        id={id}
        value={value}
        placeholder={placeholder}
        type={type ?? 'text'}
        autofocus={autofocus}
        aria-label={label}
        invalid={error ? true : undefined}
        onInput={(event: Event) => onValue(valueOf(event))}
      />
    </FieldFrame>
  );
}

export interface TextAreaFieldProps {
  id: string;
  label: string;
  value: string;
  onValue: (value: string) => void;
  rows?: number;
  helper?: ComponentChildren;
  error?: string | undefined;
}

export function TextAreaField({
  id,
  label,
  value,
  onValue,
  rows,
  helper,
  error,
}: TextAreaFieldProps) {
  return (
    <FieldFrame id={id} label={label} helper={helper} error={error}>
      <vscode-textarea
        id={id}
        value={value}
        rows={rows ?? 4}
        resize="vertical"
        aria-label={label}
        invalid={error ? true : undefined}
        onInput={(event: Event) => onValue(valueOf(event))}
      />
    </FieldFrame>
  );
}

export interface SelectFieldProps {
  id: string;
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onValue: (value: string) => void;
  helper?: ComponentChildren;
}

export function SelectField({ id, label, value, options, onValue, helper }: SelectFieldProps) {
  return (
    <FieldFrame id={id} label={label} helper={helper}>
      <vscode-single-select
        id={id}
        value={value}
        aria-label={label}
        onChange={(event: Event) => onValue(valueOf(event))}
      >
        {options.map((option) => (
          <vscode-option
            key={option.value}
            value={option.value}
            selected={option.value === value ? true : undefined}
          >
            {option.label}
          </vscode-option>
        ))}
      </vscode-single-select>
    </FieldFrame>
  );
}

export interface CheckboxFieldProps {
  id: string;
  label: string;
  checked: boolean;
  onChecked: (checked: boolean) => void;
  helper?: ComponentChildren;
}

export function CheckboxField({ id, label, checked, onChecked, helper }: CheckboxFieldProps) {
  return (
    <div class="field checkbox-field">
      <vscode-checkbox
        id={id}
        label={label}
        checked={checked}
        onChange={(event: Event) => onChecked(checkedOf(event))}
      />
      {helper && (
        <p class="field-helper" id={`${id}-help`}>
          {helper}
        </p>
      )}
    </div>
  );
}

export interface FormShellProps {
  title: string;
  subtitle?: ComponentChildren;
  children: ComponentChildren;
  /** Buttons of the footer, right aligned. */
  actions?: ComponentChildren;
  /** A narrower or wider content column. */
  width?: 'narrow' | 'normal' | 'wide';
}

/** The frame of every form: heading, content column, sticky footer with the buttons. */
export function FormShell({ title, subtitle, children, actions, width }: FormShellProps) {
  return (
    <div class={`form-shell ${width ?? 'normal'}`}>
      <div class="form-scroll">
        <div class="form-column">
          <header class="form-header">
            <h1>{title}</h1>
            {subtitle && <p class="form-subtitle">{subtitle}</p>}
          </header>
          {children}
        </div>
      </div>
      {actions && (
        <footer class="form-footer">
          <div class="form-footer-inner">{actions}</div>
        </footer>
      )}
    </div>
  );
}

/** A group of related controls under a small heading. */
export function Section({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <section class="form-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}
