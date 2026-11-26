import { describe, expect, it } from 'vitest';
import { StatusModel } from '../../../src/status/statusModel';

describe('StatusModel', () => {
  it('is hidden without a tracked folder', () => {
    expect(new StatusModel().view()).toEqual({
      visible: false,
      text: '',
      tooltip: '',
      severity: 'none',
    });
  });

  it('shows the project as up to date', () => {
    const model = new StatusModel();
    model.addFolder('/a', 'a');
    expect(model.view()).toEqual({
      visible: true,
      text: '$(pass) Acadus',
      tooltip: 'Acadus\nup to date',
      severity: 'none',
    });
  });

  it('shows the stale count as a warning and goes back when nothing is stale', () => {
    const model = new StatusModel();
    model.addFolder('/a', 'a');
    model.setStale('/a', 3);
    expect(model.view()).toMatchObject({ text: '$(warning) Acadus: 3 stale', severity: 'warning' });
    model.setStale('/a', 0);
    expect(model.view().text).toBe('$(pass) Acadus');
    model.setStale('/a', -4);
    expect(model.view().text).toBe('$(pass) Acadus');
  });

  it('shows running runs ahead of stale artifacts, with plural forms', () => {
    const model = new StatusModel();
    model.addFolder('/a', 'a');
    model.setStale('/a', 2);
    model.runStarted('/a', 'r1');
    expect(model.view().text).toBe('$(sync~spin) Acadus: 1 run');
    model.runStarted('/a', 'r2');
    model.runStarted('/a', 'r2');
    expect(model.view()).toMatchObject({ text: '$(sync~spin) Acadus: 2 runs', severity: 'none' });
    model.runFinished('/a', 'r1');
    model.runFinished('/a', 'r2');
    model.runFinished('/a', 'unknown');
    expect(model.view().text).toBe('$(warning) Acadus: 2 stale');
  });

  it('sums several folders and lists each in the tooltip', () => {
    const model = new StatusModel();
    model.addFolder('/a', 'alpha');
    model.addFolder('/b', 'beta');
    model.setStale('/a', 1);
    model.setStale('/b', 2);
    model.runStarted('/b', 'r');
    expect(model.view().text).toBe('$(sync~spin) Acadus: 1 run');
    expect(model.view().tooltip).toBe('Acadus\nalpha: 1 stale\nbeta: 1 run running, 2 stale');
    model.removeFolder('/b');
    expect(model.view().tooltip).toBe('Acadus\n1 stale');
  });

  it('ignores events for a folder it does not know', () => {
    const model = new StatusModel();
    model.setStale('/x', 5);
    model.runStarted('/x', 'r');
    expect(model.view().visible).toBe(false);
  });
});
