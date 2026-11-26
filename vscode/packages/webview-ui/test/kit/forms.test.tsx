import { useState } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'preact/test-utils';
import { Button } from '../../src/kit/components/Button';
import { Checkbox } from '../../src/kit/components/Checkbox';
import { LinkButton } from '../../src/kit/components/LinkButton';
import { Select } from '../../src/kit/components/Select';
import { TextField } from '../../src/kit/components/TextField';
import { mount, press, type Mounted } from '../helpers';

let view: Mounted | undefined;
beforeEach(() => document.body.replaceChildren());
afterEach(() => {
  view?.unmount();
  view = undefined;
});

describe('form controls', () => {
  it('registers the editor-styled elements', async () => {
    view = await mount(
      <div>
        <Button>OK</Button>
        <TextField label="a" value="" onInput={() => {}} />
        <Checkbox label="b" checked={false} onChange={() => {}} />
        <Select label="c" value="1" options={[{ value: '1', label: 'One' }]} onChange={() => {}} />
      </div>,
    );
    for (const tag of [
      'vscode-button',
      'vscode-textfield',
      'vscode-checkbox',
      'vscode-single-select',
      'vscode-option',
    ]) {
      expect(customElements.get(tag), tag).toBeDefined();
    }
  });

  it('Button calls onClick and not when disabled', async () => {
    const onClick = vi.fn();
    view = await mount(
      <div>
        <Button onClick={onClick}>Go</Button>
        <Button onClick={onClick} disabled>
          Stop
        </Button>
      </div>,
    );
    const [go, stop] = [...document.querySelectorAll<HTMLElement>('vscode-button')];
    await act(() => go?.click());
    await act(() => stop?.click());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('TextField reports input, submits on Enter and cancels on Escape', async () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    function Demo() {
      const [value, setValue] = useState('');
      return (
        <TextField
          label="Search"
          value={value}
          onInput={setValue}
          onSubmit={onSubmit}
          onCancel={onCancel}
          placeholder="Search title, author, year"
        />
      );
    }
    view = await mount(<Demo />);
    const field = document.querySelector('vscode-textfield') as HTMLElement & { value: string };
    expect(field.getAttribute('aria-label')).toBe('Search');
    expect((field as unknown as { placeholder: string }).placeholder).toBe(
      'Search title, author, year',
    );
    field.value = 'bert';
    await act(() => {
      field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    });
    await press(field, 'Enter');
    expect(onSubmit).toHaveBeenCalledWith('bert');
    await press(field, 'Escape');
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('Checkbox reports changes through the component event', async () => {
    const onChange = vi.fn();
    view = await mount(<Checkbox label="Hide" checked={false} onChange={onChange} />);
    const box = document.querySelector('vscode-checkbox') as HTMLElement & { checked: boolean };
    box.checked = true;
    await act(() => {
      box.dispatchEvent(new CustomEvent('vsc-change', { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('Select lists its options and reports the chosen value', async () => {
    const onChange = vi.fn();
    view = await mount(
      <Select
        label="Library"
        value="0"
        options={[
          { value: '0', label: 'My Library' },
          { value: '7', label: 'Group' },
        ]}
        onChange={onChange}
      />,
    );
    expect(document.querySelectorAll('vscode-option')).toHaveLength(2);
    const select = document.querySelector('vscode-single-select') as HTMLElement;
    // The test DOM does not fire the slot events the control needs to learn its options, so the value is stubbed.
    Object.defineProperty(select, 'value', { configurable: true, value: '7' });
    await act(() => {
      select.dispatchEvent(new CustomEvent('vsc-change', { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith('7');
  });

  it('LinkButton is a real button', async () => {
    const onClick = vi.fn();
    view = await mount(<LinkButton onClick={onClick}>Retry</LinkButton>);
    await act(() => (document.querySelector('button') as HTMLElement).click());
    expect(onClick).toHaveBeenCalledOnce();
  });
});
