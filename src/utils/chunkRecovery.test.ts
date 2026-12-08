import { describe, expect, it, vi } from 'vitest';
import { attemptChunkRecoveryReload, isChunkLoadError } from './chunkRecovery';

describe('isChunkLoadError', () => {
  it('detects dynamic import and HTML MIME fallback module errors', () => {
    expect(
      isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://example.com/assets/PartyDetail-123.js'))
    ).toBe(true);
    expect(
      isChunkLoadError('Expected a JavaScript-or-Wasm module script but the server responded with a MIME type of "text/html".')
    ).toBe(true);
    expect(isChunkLoadError(new Error('ChunkLoadError: Loading chunk 12 failed'))).toBe(true);
  });

  it('returns false for ordinary application errors', () => {
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });
});

describe('attemptChunkRecoveryReload', () => {
  function createMemoryStorage() {
    const data = new Map<string, string>();
    return {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value);
      },
    };
  }

  it('reloads once and skips duplicate reloads within the cooldown window', () => {
    const storage = createMemoryStorage();
    const reload = vi.fn();
    const locationObj = {
      origin: 'https://reverie.example',
      pathname: '/obr.html',
      reload,
    };

    expect(attemptChunkRecoveryReload({ now: 1000, storage, locationObj })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);

    expect(attemptChunkRecoveryReload({ now: 5000, storage, locationObj })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    expect(attemptChunkRecoveryReload({ now: 20000, storage, locationObj })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('always reloads when forced and avoids unguarded loops when storage is unavailable', () => {
    const reload = vi.fn();
    const locationObj = {
      origin: 'https://reverie.example',
      pathname: '/obr.html',
      reload,
    };

    expect(attemptChunkRecoveryReload({ now: 1000, storage: null, locationObj })).toBe(false);
    expect(reload).not.toHaveBeenCalled();

    expect(attemptChunkRecoveryReload({ force: true, now: 1000, storage: null, locationObj })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
