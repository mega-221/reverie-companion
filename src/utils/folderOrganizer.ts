export const ALL_FOLDER_FILTER = '__all__' as const;
export const UNFILED_FOLDER_FILTER = '__unfiled__' as const;

export type FolderFilter =
  | typeof ALL_FOLDER_FILTER
  | typeof UNFILED_FOLDER_FILTER
  | (string & {});

export type FolderSummary = {
  name: string;
  count: number;
};

const RESERVED_FOLDER_KEYS = new Set<string>([
  ALL_FOLDER_FILTER,
  UNFILED_FOLDER_FILTER,
]);

const CHAR_FOLDER_STORAGE_PREFIX = 'reverie_char_folder_v1_';

export function normalizeFolderName(value?: string | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.trim().replace(/\s+/g, ' ');
  if (!cleaned || RESERVED_FOLDER_KEYS.has(cleaned)) return undefined;
  return cleaned;
}

export function collectFolders<T>(
  items: readonly T[],
  getFolder: (item: T) => string | undefined,
  extraEmptyFolders: readonly string[] = []
): FolderSummary[] {
  const counts = new Map<string, number>();

  for (const rawFolder of extraEmptyFolders) {
    const normalized = normalizeFolderName(rawFolder);
    if (normalized && !counts.has(normalized)) {
      counts.set(normalized, 0);
    }
  }

  for (const item of items) {
    const folder = normalizeFolderName(getFolder(item));
    if (!folder) continue;
    counts.set(folder, (counts.get(folder) ?? 0) + 1);
  }

  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export function countUnfiledItems<T>(
  items: readonly T[],
  getFolder: (item: T) => string | undefined
): number {
  let count = 0;
  for (const item of items) {
    if (!normalizeFolderName(getFolder(item))) {
      count += 1;
    }
  }
  return count;
}

export function filterByFolder<T>(
  items: readonly T[],
  selectedFolder: FolderFilter,
  getFolder: (item: T) => string | undefined
): T[] {
  if (selectedFolder === ALL_FOLDER_FILTER) {
    return items.slice();
  }
  if (selectedFolder === UNFILED_FOLDER_FILTER) {
    return items.filter((item) => !normalizeFolderName(getFolder(item)));
  }
  const target = normalizeFolderName(selectedFolder)?.toLowerCase();
  if (!target) return items.slice();
  return items.filter((item) => normalizeFolderName(getFolder(item))?.toLowerCase() === target);
}

export function renameFolderOnItems<T>(
  items: readonly T[],
  oldFolder: string,
  newFolder: string,
  getFolder: (item: T) => string | undefined,
  withFolder: (item: T, folder: string | undefined) => T
): { nextItems: T[]; changedItems: T[]; resolvedName: string | undefined } {
  const normalizedOld = normalizeFolderName(oldFolder)?.toLowerCase();
  const resolvedName = normalizeFolderName(newFolder);
  if (!normalizedOld || !resolvedName) {
    return { nextItems: items.slice(), changedItems: [], resolvedName: undefined };
  }

  const changedItems: T[] = [];
  const nextItems = items.map((item) => {
    const current = normalizeFolderName(getFolder(item));
    if (current?.toLowerCase() !== normalizedOld) return item;
    if (current === resolvedName) return item;
    const updated = withFolder(item, resolvedName);
    changedItems.push(updated);
    return updated;
  });

  return { nextItems, changedItems, resolvedName };
}

export function clearFolderOnItems<T>(
  items: readonly T[],
  targetFolder: string,
  getFolder: (item: T) => string | undefined,
  withFolder: (item: T, folder: string | undefined) => T
): { nextItems: T[]; changedItems: T[] } {
  const normalizedTarget = normalizeFolderName(targetFolder)?.toLowerCase();
  if (!normalizedTarget) {
    return { nextItems: items.slice(), changedItems: [] };
  }

  const changedItems: T[] = [];
  const nextItems = items.map((item) => {
    const current = normalizeFolderName(getFolder(item));
    if (current?.toLowerCase() !== normalizedTarget) return item;
    const updated = withFolder(item, undefined);
    changedItems.push(updated);
    return updated;
  });

  return { nextItems, changedItems };
}

export function resolveAvailableFolderSelection<T>(
  desired: FolderFilter | null | undefined,
  items: readonly T[],
  getFolder: (item: T) => string | undefined,
  extraEmptyFolders: readonly string[] = []
): FolderFilter {
  if (!desired || desired === ALL_FOLDER_FILTER) return ALL_FOLDER_FILTER;
  if (desired === UNFILED_FOLDER_FILTER) {
    const unfiledCount = countUnfiledItems(items, getFolder);
    return unfiledCount > 0 ? UNFILED_FOLDER_FILTER : ALL_FOLDER_FILTER;
  }

  const normalizedDesired = normalizeFolderName(desired)?.toLowerCase();
  if (!normalizedDesired) return ALL_FOLDER_FILTER;

  const folders = collectFolders(items, getFolder, extraEmptyFolders);
  const match = folders.find((f) => f.name.toLowerCase() === normalizedDesired);
  return match ? match.name : ALL_FOLDER_FILTER;
}

export function readRememberedCharacterFolder(userId: string): FolderFilter | null {
  if (typeof window === 'undefined' || !userId) return null;
  try {
    const raw = window.localStorage.getItem(`${CHAR_FOLDER_STORAGE_PREFIX}${userId}`);
    if (!raw) return null;
    if (raw === ALL_FOLDER_FILTER || raw === UNFILED_FOLDER_FILTER) return raw;
    return normalizeFolderName(raw) ?? null;
  } catch {
    return null;
  }
}

export function writeRememberedCharacterFolder(userId: string, folder: FolderFilter): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    const key = `${CHAR_FOLDER_STORAGE_PREFIX}${userId}`;
    if (folder === ALL_FOLDER_FILTER) {
      window.localStorage.setItem(key, ALL_FOLDER_FILTER);
      return;
    }
    if (folder === UNFILED_FOLDER_FILTER) {
      window.localStorage.setItem(key, UNFILED_FOLDER_FILTER);
      return;
    }
    const normalized = normalizeFolderName(folder);
    if (normalized) {
      window.localStorage.setItem(key, normalized);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore storage failures
  }
}

export function buildFolderOptions(
  folders: readonly FolderSummary[],
  current?: string
): string[] {
  const normalizedCurrent = normalizeFolderName(current);
  const names = folders.map((f) => f.name);
  if (
    normalizedCurrent &&
    !names.some((n) => n.toLowerCase() === normalizedCurrent.toLowerCase())
  ) {
    return [normalizedCurrent, ...names];
  }
  return names;
}

export function moveItemToFolder<T>(
  items: readonly T[],
  itemId: string,
  targetFolder: string | undefined,
  getId: (item: T) => string,
  getFolder: (item: T) => string | undefined,
  withFolder: (item: T, folder: string | undefined) => T
): { nextItems: T[]; changedItem: T | null } {
  const normalizedTarget = normalizeFolderName(targetFolder);
  let changedItem: T | null = null;
  const nextItems = items.map((item) => {
    if (getId(item) !== itemId) return item;
    if (normalizeFolderName(getFolder(item)) === normalizedTarget) return item;
    changedItem = withFolder(item, normalizedTarget);
    return changedItem;
  });
  return { nextItems, changedItem };
}
