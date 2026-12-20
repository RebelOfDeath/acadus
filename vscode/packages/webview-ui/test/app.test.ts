import { beforeEach, describe, expect, it } from 'vitest';
import { mountApp } from '../src/app';

describe('mountApp', () => {
  let root: HTMLElement;

  beforeEach(() => {
    document.body.replaceChildren();
    root = document.createElement('div');
    document.body.append(root);
  });

  it('renders the shell heading', () => {
    mountApp(root);
    expect(root.querySelector('h1')?.textContent).toBe('Acadus');
  });

  it('replaces what was there before, so mounting twice does not duplicate content', () => {
    root.append(document.createElement('span'));
    mountApp(root);
    mountApp(root);
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.querySelector('span')).toBeNull();
  });
});
