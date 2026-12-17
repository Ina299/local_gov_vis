import { describe, expect, it, vi } from 'vitest';
import { shareSelection } from './evaluationSelection';

describe('selection preloading and modal requests', () => {
  it('shares pending and completed work only for the same municipality and releases the last reference', async () => {
    const load = vi.fn(async (code: string, signal: AbortSignal) => ({ code, signal }));
    const read = shareSelection((code: string) => code, load);
    const map = new AbortController(), modal = new AbortController(), reopened = new AbortController();
    const pending = read('14100', map.signal);
    expect(read('14100', modal.signal)).toBe(pending);
    const result = await pending;
    modal.abort();
    expect(result.signal.aborted).toBe(false);
    expect(await read('14100', reopened.signal)).toBe(result);
    expect(load).toHaveBeenCalledTimes(1);
    expect((await read('01100', reopened.signal)).code).toBe('01100');
    map.abort();
    expect(result.signal.aborted).toBe(false);
    reopened.abort();
    expect(result.signal.aborted).toBe(true);
    expect(await read('14100', new AbortController().signal)).not.toBe(result);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('cancels stale work and keeps a replacement alive when a superseded reader is released', async () => {
    const read = shareSelection((code: string) => code, async (_code, signal, reload) => ({ signal, reload }));
    const first = new AbortController(), current = new AbortController();
    const old = await read('01', first.signal);
    const fresh = await read('01', current.signal, true);
    first.abort();
    expect(old.signal.aborted).toBe(true);
    expect(fresh.reload).toBe(true);
    expect(fresh.signal.aborted).toBe(false);
    expect(await read('01', current.signal)).toBe(fresh);
    current.abort();
    expect(fresh.signal.aborted).toBe(true);
    expect(() => read('01', first.signal)).toThrow();
  });

  it('evicts a failed preload so opening the modal can recover immediately', async () => {
    let attempts = 0;
    const read = shareSelection((code: string) => code, async (code) => {
      if (++attempts === 1) throw new Error('offline');
      return code;
    });
    const first = new AbortController(), second = new AbortController();
    await expect(read('14100', first.signal)).rejects.toThrow('offline');
    await expect(read('14100', second.signal)).resolves.toBe('14100');
    first.abort();
    await expect(read('14100', second.signal)).resolves.toBe('14100');
    expect(attempts).toBe(2);
    second.abort();
  });
});
