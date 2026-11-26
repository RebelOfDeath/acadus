import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ViewStateStore, pdfKey, type MementoLike } from '../../../src/pdf/ViewStateStore';

class FakeMemento implements MementoLike {
  data: Record<string, unknown> = {};
  updates = 0;
  get<T>(key: string, defaultValue: T): T {
    return (this.data[key] as T | undefined) ?? defaultValue;
  }
  update(key: string, value: unknown): Promise<void> {
    this.data[key] = JSON.parse(JSON.stringify(value));
    this.updates++;
    return Promise.resolve();
  }
}

describe('ViewStateStore (MAN-59 and persisted view state)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('remembers where each PDF was last viewed', () => {
    const s = new ViewStateStore(undefined, Date.now, 'linux');
    expect(s.get('/p/a.pdf')).toBeUndefined();
    s.set('/p/a.pdf', { zoom: 1.5, page: 7, fraction: 0.2, pdf: '/p/a.pdf' });
    expect(s.get('/p/a.pdf')).toEqual({ zoom: 1.5, page: 7, fraction: 0.2, pdf: '/p/a.pdf' });
    expect(s.get('/p/b.pdf')).toBeUndefined();
  });

  it('treats paths that differ only by case as one file on macOS and Windows, not on Linux', () => {
    expect(pdfKey('/P/A.pdf', 'darwin')).toBe(pdfKey('/p/a.pdf', 'darwin'));
    expect(pdfKey('C:\\P\\A.pdf', 'win32')).toBe(pdfKey('c:\\p\\a.pdf', 'win32'));
    expect(pdfKey('/P/A.pdf', 'linux')).not.toBe(pdfKey('/p/a.pdf', 'linux'));
  });

  it('writes to workspace state once after a burst of changes', () => {
    const m = new FakeMemento();
    const s = new ViewStateStore(m, Date.now, 'linux');
    for (let i = 1; i <= 20; i++) s.set('/p/a.pdf', { zoom: 'width', page: i, fraction: 0 });
    expect(m.updates).toBe(0);
    vi.advanceTimersByTime(600);
    expect(m.updates).toBe(1);
  });

  it('survives a restart', async () => {
    const m = new FakeMemento();
    const a = new ViewStateStore(m, Date.now, 'linux');
    a.set('/p/a.pdf', { zoom: 2, page: 4, fraction: 0.5 });
    await a.flush();
    const b = new ViewStateStore(m, Date.now, 'linux');
    expect(b.get('/p/a.pdf')).toMatchObject({ zoom: 2, page: 4, fraction: 0.5 });
  });

  it('ignores damaged entries in workspace state', () => {
    const m = new FakeMemento();
    m.data['acadus.pdf.viewState'] = {
      '/ok.pdf': { zoom: 1, page: 2, fraction: 0, t: 1 },
      '/bad1.pdf': 5,
      '/bad2.pdf': { zoom: 'sideways', page: 1, fraction: 0, t: 1 },
      '/bad3.pdf': { zoom: 1, page: 'x', fraction: 0, t: 1 },
    };
    const s = new ViewStateStore(m, Date.now, 'linux');
    expect(s.get('/ok.pdf')?.page).toBe(2);
    expect(s.get('/bad1.pdf')).toBeUndefined();
    expect(s.get('/bad2.pdf')).toBeUndefined();
    expect(s.get('/bad3.pdf')).toBeUndefined();
  });

  it('keeps at most 100 PDFs, dropping the least recently used', () => {
    let t = 0;
    const s = new ViewStateStore(undefined, () => ++t, 'linux');
    for (let i = 0; i < 101; i++) s.set(`/p/${i}.pdf`, { zoom: 1, page: 1, fraction: 0 });
    expect(s.get('/p/0.pdf')).toBeUndefined();
    expect(s.get('/p/1.pdf')).toBeDefined();
    expect(s.get('/p/100.pdf')).toBeDefined();
  });

  it('does not fail without a memento', async () => {
    const s = new ViewStateStore(undefined, Date.now, 'linux');
    s.set('/p/a.pdf', { zoom: 1, page: 1, fraction: 0 });
    vi.advanceTimersByTime(1000);
    await expect(s.flush()).resolves.toBeUndefined();
  });
});
