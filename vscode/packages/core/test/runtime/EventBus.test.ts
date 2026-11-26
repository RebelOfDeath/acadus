import { describe, expect, it, vi } from 'vitest';
import { EventBusImpl } from '../../src/runtime';
import { RecordingLogger } from '../../src/testing';

describe('EventBusImpl', () => {
  it('delivers synchronously, in subscription order', () => {
    const bus = new EventBusImpl();
    const seen: string[] = [];
    bus.on('graphRebuilt', () => seen.push('first'));
    bus.on('graphRebuilt', () => seen.push('second'));
    bus.emit('graphRebuilt');
    expect(seen).toEqual(['first', 'second']);
  });

  it('passes the payload and keeps events apart', () => {
    const bus = new EventBusImpl();
    const files = vi.fn();
    const manifest = vi.fn();
    bus.on('filesChanged', files);
    bus.on('manifestChanged', manifest);
    bus.emit('filesChanged', { paths: ['a/b.tex'] });
    expect(files).toHaveBeenCalledWith({ paths: ['a/b.tex'] });
    expect(manifest).not.toHaveBeenCalled();
  });

  it('logs a throwing listener and still calls the rest', () => {
    const log = new RecordingLogger();
    const bus = new EventBusImpl(log);
    const after = vi.fn();
    bus.on('runsChanged', () => {
      throw new Error('listener failed');
    });
    bus.on('runsChanged', after);
    expect(() => bus.emit('runsChanged')).not.toThrow();
    expect(after).toHaveBeenCalled();
    expect(log.messages('error')).toEqual(['listener failed']);
  });

  it('gives a listener added during delivery the next event only', () => {
    const bus = new EventBusImpl();
    const late = vi.fn();
    bus.once('graphRebuilt', () => bus.on('graphRebuilt', late));
    bus.emit('graphRebuilt');
    expect(late).not.toHaveBeenCalled();
    bus.emit('graphRebuilt');
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('skips a listener removed during delivery', () => {
    const bus = new EventBusImpl();
    const second = vi.fn();
    const holder: { handle?: { dispose(): void } } = {};
    bus.on('graphRebuilt', () => holder.handle?.dispose());
    holder.handle = bus.on('graphRebuilt', second);
    bus.emit('graphRebuilt');
    expect(second).not.toHaveBeenCalled();
  });

  it('once fires a single time and dispose removes a listener', () => {
    const bus = new EventBusImpl();
    const once = vi.fn();
    const normal = vi.fn();
    bus.once('pdfStateChanged', once);
    bus.on('pdfStateChanged', normal).dispose();
    bus.emit('pdfStateChanged');
    bus.emit('pdfStateChanged');
    expect(once).toHaveBeenCalledTimes(1);
    expect(normal).not.toHaveBeenCalled();
    expect(bus.listenerCount('pdfStateChanged')).toBe(0);
  });

  it('survives re-entrant emits', () => {
    const bus = new EventBusImpl();
    const seen: string[] = [];
    bus.on('graphRebuilt', () => {
      seen.push('graph');
      bus.emit('pdfStateChanged');
    });
    bus.on('pdfStateChanged', () => seen.push('pdf'));
    bus.emit('graphRebuilt');
    expect(seen).toEqual(['graph', 'pdf']);
  });

  it('ignores everything after dispose', () => {
    const bus = new EventBusImpl();
    const listener = vi.fn();
    bus.on('graphRebuilt', listener);
    bus.dispose();
    bus.emit('graphRebuilt');
    bus.on('graphRebuilt', listener);
    bus.emit('graphRebuilt');
    expect(listener).not.toHaveBeenCalled();
  });

  it('delivers many events quickly', () => {
    const bus = new EventBusImpl();
    let count = 0;
    bus.on('filesChanged', () => count++);
    for (let i = 0; i < 100_000; i++) bus.emit('filesChanged', { paths: [] });
    expect(count).toBe(100_000);
  });
});
