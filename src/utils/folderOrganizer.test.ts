import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  ALL_FOLDER_FILTER,
  UNFILED_FOLDER_FILTER,
  buildFolderOptions,
  clearFolderOnItems,
  collectFolders,
  countUnfiledItems,
  filterByFolder,
  moveItemToFolder,
  normalizeFolderName,
  readRememberedCharacterFolder,
  renameFolderOnItems,
  resolveAvailableFolderSelection,
  writeRememberedCharacterFolder,
} from './folderOrganizer';

type TestItem = { id: string; name: string; folder?: string };

const sampleItems: TestItem[] = [
  { id: '1', name: 'Raider', folder: 'Bandits' },
  { id: '2', name: 'Archer', folder: 'bandits' },
  { id: '3', name: 'Warden', folder: 'Bosses' },
  { id: '4', name: 'Scout' },
];

describe('folderOrganizer', () => {
  it('normalizes whitespace and rejects empty or reserved folder names', () => {
    expect(normalizeFolderName('   Undead   Horde  ')).toBe('Undead Horde');
    expect(normalizeFolderName('   ')).toBeUndefined();
    expect(normalizeFolderName(undefined)).toBeUndefined();
    expect(normalizeFolderName(ALL_FOLDER_FILTER)).toBeUndefined();
    expect(normalizeFolderName(UNFILED_FOLDER_FILTER)).toBeUndefined();
  });

  it('collects and sorts folders with counts and empty placeholders', () => {
    const folders = collectFolders(sampleItems, (i) => i.folder, ['Beasts', 'Bandits']);
    expect(folders).toEqual([
      { name: 'Bandits', count: 1 },
      { name: 'bandits', count: 1 },
      { name: 'Beasts', count: 0 },
      { name: 'Bosses', count: 1 },
    ]);
    expect(countUnfiledItems(sampleItems, (i) => i.folder)).toBe(1);
  });

  it('filters items by All, Unfiled, or folder name (case-insensitive)', () => {
    expect(filterByFolder(sampleItems, ALL_FOLDER_FILTER, (i) => i.folder)).toHaveLength(4);
    expect(filterByFolder(sampleItems, UNFILED_FOLDER_FILTER, (i) => i.folder).map((i) => i.id)).toEqual(['4']);
    expect(filterByFolder(sampleItems, 'Bandits', (i) => i.folder).map((i) => i.id)).toEqual(['1', '2']);
  });

  it('renames and clears folders across items and reports changed items', () => {
    const renamed = renameFolderOnItems(
      sampleItems,
      'Bandits',
      'Outlaws',
      (i) => i.folder,
      (i, folder) => ({ ...i, folder })
    );
    expect(renamed.resolvedName).toBe('Outlaws');
    expect(renamed.changedItems.map((i) => i.id)).toEqual(['1', '2']);
    expect(renamed.nextItems.filter((i) => i.folder === 'Outlaws')).toHaveLength(2);

    const cleared = clearFolderOnItems(
      renamed.nextItems,
      'Outlaws',
      (i) => i.folder,
      (i, folder) => ({ ...i, folder })
    );
    expect(cleared.changedItems.map((i) => i.id)).toEqual(['1', '2']);
    expect(countUnfiledItems(cleared.nextItems, (i) => i.folder)).toBe(3);
  });

  it('resolves remembered folder selections back to All if missing', () => {
    expect(resolveAvailableFolderSelection('Bosses', sampleItems, (i) => i.folder)).toBe('Bosses');
    expect(resolveAvailableFolderSelection('Missing', sampleItems, (i) => i.folder)).toBe(ALL_FOLDER_FILTER);
    expect(resolveAvailableFolderSelection(UNFILED_FOLDER_FILTER, sampleItems, (i) => i.folder)).toBe(UNFILED_FOLDER_FILTER);
  });

  describe('remembered character list folder persistence', () => {
    const store = new Map<string, string>();
    beforeEach(() => {
      store.clear();
      vi.stubGlobal('window', {
        localStorage: {
          getItem: (key: string) => store.get(key) ?? null,
          setItem: (key: string, val: string) => {
            store.set(key, val);
          },
          removeItem: (key: string) => {
            store.delete(key);
          },
        },
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('stores and restores remembered character folder per user', () => {
      expect(readRememberedCharacterFolder('user-1')).toBeNull();
      writeRememberedCharacterFolder('user-1', 'One-Shots');
      expect(readRememberedCharacterFolder('user-1')).toBe('One-Shots');
      expect(readRememberedCharacterFolder('user-2')).toBeNull();
      writeRememberedCharacterFolder('user-1', UNFILED_FOLDER_FILTER);
      expect(readRememberedCharacterFolder('user-1')).toBe(UNFILED_FOLDER_FILTER);
    });
  });

  it('builds deduplicated folder options and moves an entry cleanly', () => {
    const folders = collectFolders(sampleItems, (i) => i.folder);
    expect(buildFolderOptions(folders, 'bandits')).toEqual(['Bandits', 'bandits', 'Bosses']);
    expect(buildFolderOptions(folders, '  New Tier  ')).toEqual(['New Tier', 'Bandits', 'bandits', 'Bosses']);

    const moved = moveItemToFolder(
      sampleItems,
      '4',
      'Bosses',
      (i) => i.id,
      (i) => i.folder,
      (i, folder) => ({ ...i, folder })
    );
    expect(moved.changedItem).toEqual({ id: '4', name: 'Scout', folder: 'Bosses' });
    expect(moved.nextItems.find((i) => i.id === '4')?.folder).toBe('Bosses');

    const unfiled = moveItemToFolder(
      moved.nextItems,
      '4',
      undefined,
      (i) => i.id,
      (i) => i.folder,
      (i, folder) => ({ ...i, folder })
    );
    expect(unfiled.changedItem?.folder).toBeUndefined();
  });
});
