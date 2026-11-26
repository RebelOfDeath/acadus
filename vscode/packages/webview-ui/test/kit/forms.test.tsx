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

  // The two tests below drive the real web components and let the library dispatch its own events. A test that
  // dispatched the event the code listens for would pass whatever that event is called.
  it('Checkbox reports the change the library dispatches when the box is toggled by the keyboard', async () => {
    const onChange = vi.fn();
    view = await mount(<Checkbox label="Hide" checked={false} onChange={onChange} />);
    const box = document.querySelector('vscode-checkbox') as HTMLElement & {
      checked: boolean;
      updateComplete: Promise<boolean>;
    };
    await act(async () => {
      await box.updateComplete;
    });
    await act(() => {
      box.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }),
      );
    });
    expect(box.checked).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(true);
    await act(() => {
      box.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }),
      );
    });
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('Checkbox reports the change of a click on its label, in the shadow tree', async () => {
    const onChange = vi.fn();
    view = await mount(<Checkbox label="Hide" checked={false} onChange={onChange} />);
    const box = document.querySelector('vscode-checkbox') as HTMLElement & {
      updateComplete: Promise<boolean>;
    };
    await act(async () => {
      await box.updateComplete;
    });
    const label = box.shadowRoot?.querySelector('label');
    expect(label).toBeTruthy();
    await act(() => label?.click());
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('Select lists its options and reports the value when the library dispatches its change', async () => {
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
    const select = document.querySelector('vscode-single-select') as HTMLElement & {
      value: string;
      updateComplete: Promise<boolean>;
      _dispatchChangeEvent(): void;
    };
    await act(async () => {
      await select.updateComplete;
    });
    // The test DOM fires no slotchange, so the control is told its options the way the browser would.
    await act(() => {
      select.shadowRoot?.querySelector('slot')?.dispatchEvent(new Event('slotchange'));
    });
    await act(async () => {
      await select.updateComplete;
    });
    select.value = '7';
    expect(select.value).toBe('7');
    // The library's own routine for a change the person made: it dispatches `change` and `input`.
    await act(() => select._dispatchChangeEvent());
    expect(onChange).toHaveBeenCalledWith('7');
  });

  it('listens for no event name that the library does not dispatch', () => {
    const dist = [
      'vscode-checkbox/vscode-checkbox.js',
      'vscode-single-select/vscode-single-select.js',
      'includes/vscode-select/vscode-select-base.js',
    ];
    return Promise.all(
      dist.map(async (file) => {
        const { readFile } = await import('node:fs/promises');
        const { createRequire } = await import('node:module');
        const root = createRequire(import.meta.url).resolve(
          '@vscode-elements/elements/package.json',
        );
        const text = await readFile(root.replace('package.json', `dist/${file}`), 'utf8');
        expect(text, file).not.toContain("'vsc-change'");
      }),
    );
  });

  it('LinkButton is a real button', async () => {
    const onClick = vi.fn();
    view = await mount(<LinkButton onClick={onClick}>Retry</LinkButton>);
    await act(() => (document.querySelector('button') as HTMLElement).click());
    expect(onClick).toHaveBeenCalledOnce();
  });
});
