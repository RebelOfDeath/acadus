import { useEffect, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import '@vscode-elements/elements/dist/vscode-textarea/index.js';
import { Checkbox } from '../kit/components/Checkbox';
import { Select } from '../kit/components/Select';
import { TextField as KitTextField } from '../kit/components/TextField';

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
      <label class="field-label" id={`${id}-label`}>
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
}

export function TextField({
  id,
  label,
  value,
  onValue,
  helper,
  error,
  placeholder,
}: TextFieldProps) {
  return (
    <FieldFrame id={id} label={label} helper={helper} error={error}>
      <KitTextField
        id={id}
        label={label}
        value={value}
        onInput={onValue}
        {...(placeholder !== undefined ? { placeholder } : {})}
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

type AreaElement = HTMLElement & { value: string };

export function TextAreaField({
  id,
  label,
  value,
  onValue,
  rows,
  helper,
  error,
}: TextAreaFieldProps) {
  const ref = useRef<AreaElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (element && element.value !== value) element.value = value;
  }, [value]);
  return (
    <FieldFrame id={id} label={label} helper={helper} error={error}>
      <vscode-textarea
        ref={ref}
        id={id}
        value={value}
        rows={rows ?? 4}
        resize="vertical"
        aria-label={label}
        invalid={error ? true : undefined}
        onInput={(event: Event) => onValue((event.currentTarget as AreaElement).value)}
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
      <div id={id}>
        <Select label={label} value={value} options={options} onChange={onValue} />
      </div>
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
    <div class="field checkbox-field" id={id}>
      <Checkbox label={label} checked={checked} onChange={onChecked} />
      {helper && (
        <p class="field-helper" id={`${id}-help`}>
          {helper}
        </p>
      )}
    </div>
  );
}

/** A checkbox without a visible label, for a table cell. `label` is its accessible name. */
export function CompactCheckbox({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLElement & { checked: boolean }>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const handler = (): void => onChange(element.checked);
    element.addEventListener('vsc-change', handler);
    return () => element.removeEventListener('vsc-change', handler);
  });
  return <vscode-checkbox ref={ref} aria-label={label} checked={checked} />;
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
