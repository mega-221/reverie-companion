const RELOAD_STORAGE_KEY_PREFIX = 'rev-chunk-reload:';
const RELOAD_COOLDOWN_MS = 15_000;

const CHUNK_ERROR_PATTERNS = [
  'failed to fetch dynamically imported module',
  'importing a module script failed',
  'error loading dynamically imported module',
  'failed to load module script',
  'mime type of "text/html"',
  'loading chunk',
  'chunkloaderror',
];

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const message =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? `${error.name} ${error.message}`
        : typeof error === 'object' && 'message' in error
          ? String((error as { message?: unknown }).message ?? '')
          : '';
  const normalized = message.toLowerCase();
  return CHUNK_ERROR_PATTERNS.some((pattern) => normalized.includes(pattern));
}

function getStorageKey(loc: Pick<Location, 'origin' | 'pathname'>): string {
  return `${RELOAD_STORAGE_KEY_PREFIX}${loc.origin}${loc.pathname}`;
}

export function attemptChunkRecoveryReload(options?: {
  force?: boolean;
  now?: number;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  locationObj?: Pick<Location, 'origin' | 'pathname' | 'reload'>;
}): boolean {
  if (typeof window === 'undefined' && !options?.locationObj) {
    return false;
  }

  const locationObj = options?.locationObj ?? window.location;
  const storage =
    options?.storage !== undefined
      ? options.storage
      : (() => {
          try {
            return window.sessionStorage;
          } catch {
            return null;
          }
        })();
  const now = options?.now ?? Date.now();
  const force = options?.force ?? false;
  const key = getStorageKey(locationObj);

  if (!force) {
    if (!storage) {
      return false;
    }
    try {
      const rawLastAttempt = storage.getItem(key);
      const lastAttempt = rawLastAttempt ? Number(rawLastAttempt) : 0;
      if (Number.isFinite(lastAttempt) && lastAttempt > 0 && now - lastAttempt < RELOAD_COOLDOWN_MS) {
        return false;
      }
      storage.setItem(key, String(now));
    } catch {
      return false;
    }
  } else if (storage) {
    try {
      storage.setItem(key, String(now));
    } catch {
      // Ignore storage access errors when user explicitly forces reload.
    }
  }

  locationObj.reload();
  return true;
}

export function installVitePreloadRecovery(): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const handlePreloadError = (event: Event) => {
    event.preventDefault();
    attemptChunkRecoveryReload();
  };

  window.addEventListener('vite:preloadError', handlePreloadError);
  return () => {
    window.removeEventListener('vite:preloadError', handlePreloadError);
  };
}
