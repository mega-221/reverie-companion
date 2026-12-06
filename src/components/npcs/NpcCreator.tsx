import { useEffect, useMemo, useRef, useState } from 'react';
import type { CustomNpc } from '../../types';
import { useConfirm } from '../sheet/ConfirmDialog';
import NpcEditorForm from './NpcEditorForm';
import {
  NPC_TABLE_SQL,
  createBlankNpc,
  deleteNpc,
  duplicateNpc,
  loadNpcs,
  markNpcsPendingUpload,
  normalizeNpc,
  parseNpcImportJson,
  saveNpcs,
  syncBatchUpsertNpcsToCloud,
  syncDeleteNpcFromCloud,
  syncLoadNpcsFromCloud,
  syncUpsertNpcToCloud,
  upsertNpc,
  type NpcCloudSyncStatus,
} from '../../utils/npcStorage';
import {
  ALL_FOLDER_FILTER,
  clearFolderOnItems,
  collectFolders,
  countUnfiledItems,
  filterByFolder,
  moveItemToFolder,
  normalizeFolderName,
  renameFolderOnItems,
  resolveAvailableFolderSelection,
  type FolderFilter,
} from '../../utils/folderOrganizer';
import { FolderBar, FolderMoveControl, getFolderDragProps } from '../common/FolderBar';

export default function NpcCreator({ userId }: { userId: string }) {
  const { askConfirm, confirmDialog } = useConfirm();

  const [npcs, setNpcs] = useState<CustomNpc[]>(() => loadNpcs(userId));
  const [selectedId, setSelectedId] = useState<string | null>(() => loadNpcs(userId)[0]?.id ?? null);
  const [draft, setDraft] = useState<CustomNpc | null>(() => loadNpcs(userId)[0] ?? null);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<FolderFilter>(ALL_FOLDER_FILTER);
  const [emptyFolders, setEmptyFolders] = useState<string[]>([]);
  const [savedNotice, setSavedNotice] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<NpcCloudSyncStatus>('synced');
  const [missingNpcTable, setMissingNpcTable] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const loaded = loadNpcs(userId);
    setNpcs(loaded);
    setSelectedId(loaded[0]?.id ?? null);
    setDraft(loaded[0] ?? null);
    setSelectedFolder(ALL_FOLDER_FILTER);
    setEmptyFolders([]);
    setImportError(null);
    setImportNotice(null);

    syncLoadNpcsFromCloud(userId).then((res) => {
      if (cancelled) return;
      setSyncStatus(res.status);
      setMissingNpcTable(Boolean(res.missingNpcTable));
      setSyncError(res.status === 'synced' ? null : res.error || null);
      if (res.status === 'synced' || res.npcs.length > 0 || loaded.length === 0) {
        setNpcs(res.npcs);
        setSelectedId((prev) => {
          if (prev && res.npcs.some((n) => n.id === prev)) return prev;
          return res.npcs[0]?.id ?? null;
        });
        setDraft((prev) => {
          if (prev && res.npcs.some((n) => n.id === prev.id)) {
            return prev;
          }
          return res.npcs[0] ?? null;
        });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [userId]);

  const selectNpc = (npc: CustomNpc) => {
    setSelectedId(npc.id);
    setDraft(normalizeNpc(npc));
  };

  const syncNpcInBackground = async (npc: CustomNpc) => {
    const res = await syncUpsertNpcToCloud(userId, npc);
    setSyncStatus(res.status);
    setMissingNpcTable(Boolean(res.missingNpcTable));
    setSyncError(res.status === 'synced' ? null : res.error || null);
  };

  const handleCreateNew = () => {
    const activeFolder = normalizeFolderName(selectedFolder);
    const fresh = normalizeNpc({
      ...createBlankNpc(),
      folder: activeFolder,
    });
    const nextList = upsertNpc(userId, fresh);
    setNpcs(nextList);
    selectNpc(fresh);
    void syncNpcInBackground(fresh);
  };

  const handleSaveDraft = (nextDraft?: CustomNpc) => {
    const target = nextDraft || draft;
    if (!target) return;
    const savedTarget = normalizeNpc({ ...target, updatedAt: new Date().toISOString() });
    const nextList = upsertNpc(userId, savedTarget);
    setNpcs(nextList);
    setSelectedId(savedTarget.id);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1400);
    void syncNpcInBackground(savedTarget);
  };

  const updateDraft = (updater: (prev: CustomNpc) => CustomNpc, immediateSave = false) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      if (immediateSave) {
        const savedNext = normalizeNpc({ ...next, updatedAt: new Date().toISOString() });
        const nextList = upsertNpc(userId, savedNext);
        setNpcs(nextList);
        void syncNpcInBackground(savedNext);
      }
      return next;
    });
  };

  const handleDeleteNpc = async (id: string, name: string) => {
    const ok = await askConfirm({
      title: 'Delete Creature',
      message: `Delete "${name}" from your NPC library?`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    const nextList = deleteNpc(userId, id);
    setNpcs(nextList);
    if (selectedId === id) {
      const nextSel = nextList[0] ?? null;
      setSelectedId(nextSel?.id ?? null);
      setDraft(nextSel ? normalizeNpc(nextSel) : null);
    }
    const res = await syncDeleteNpcFromCloud(userId, id);
    setSyncStatus(res.status);
    setMissingNpcTable(Boolean(res.missingNpcTable));
    setSyncError(res.status === 'synced' ? null : res.error || null);
  };

  const handleDuplicate = (id: string) => {
    const { list, copy } = duplicateNpc(userId, id);
    setNpcs(list);
    if (copy) {
      selectNpc(copy);
      void syncNpcInBackground(copy);
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(npcs, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `reverie-npcs-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError(null);
    setImportNotice(null);
    try {
      const text = await file.text();
      const imported = parseNpcImportJson(text);
      const merged = [...imported, ...npcs];
      const saveResult = saveNpcs(userId, merged);
      if (!saveResult.ok) {
        throw new Error(saveResult.error || 'Could not save imported NPCs.');
      }
      markNpcsPendingUpload(userId, imported.map((n) => n.id));
      setNpcs(merged);
      if (imported[0]) selectNpc(imported[0]);
      setImportNotice(`Imported ${imported.length} creature${imported.length === 1 ? '' : 's'}.`);

      const cloudRes = await syncBatchUpsertNpcsToCloud(userId, imported);
      setSyncStatus(cloudRes.status);
      setMissingNpcTable(Boolean(cloudRes.missingNpcTable));
      setSyncError(cloudRes.status === 'synced' ? null : cloudRes.error || null);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import NPC JSON file.');
    }
  };

  const folders = useMemo(
    () => collectFolders(npcs, (n) => n.folder, emptyFolders),
    [npcs, emptyFolders]
  );
  const defaultInstanceFolders = useMemo(
    () =>
      collectFolders(
        npcs,
        (n) => n.defaultInstanceFolder,
        [...emptyFolders, ...folders.map((f) => f.name)]
      ),
    [npcs, emptyFolders, folders]
  );
  const unfiledCount = useMemo(
    () => countUnfiledItems(npcs, (n) => n.folder),
    [npcs]
  );
  const activeFolderFilter = useMemo(
    () => resolveAvailableFolderSelection(selectedFolder, npcs, (n) => n.folder, emptyFolders),
    [selectedFolder, npcs, emptyFolders]
  );

  const handleCreateFolder = (name: string) => {
    const normalized = normalizeFolderName(name);
    if (!normalized) return;
    setEmptyFolders((prev) =>
      prev.some((f) => f.toLowerCase() === normalized.toLowerCase()) ? prev : [...prev, normalized]
    );
  };

  const handleRenameFolder = async (oldName: string, newName: string) => {
    const now = new Date().toISOString();
    const { nextItems, changedItems, resolvedName } = renameFolderOnItems(
      npcs,
      oldName,
      newName,
      (n) => n.folder,
      (n, folder) => normalizeNpc({ ...n, folder, updatedAt: now })
    );
    if (!resolvedName) return;

    setEmptyFolders((prev) =>
      prev
        .map((f) => (f.toLowerCase() === oldName.toLowerCase() ? resolvedName : f))
        .filter((f, idx, arr) => arr.findIndex((x) => x.toLowerCase() === f.toLowerCase()) === idx)
    );
    if (changedItems.length > 0) {
      setNpcs(nextItems);
      saveNpcs(userId, nextItems);
      markNpcsPendingUpload(userId, changedItems.map((n) => n.id));
      if (draft && normalizeFolderName(draft.folder)?.toLowerCase() === oldName.toLowerCase()) {
        setDraft((prev) => (prev ? normalizeNpc({ ...prev, folder: resolvedName, updatedAt: now }) : prev));
      }
      const res = await syncBatchUpsertNpcsToCloud(userId, changedItems);
      setSyncStatus(res.status);
      setMissingNpcTable(Boolean(res.missingNpcTable));
      setSyncError(res.status === 'synced' ? null : res.error || null);
    }
  };

  const handleDeleteFolder = async (folderName: string) => {
    const now = new Date().toISOString();
    const { nextItems, changedItems } = clearFolderOnItems(
      npcs,
      folderName,
      (n) => n.folder,
      (n, folder) => normalizeNpc({ ...n, folder, updatedAt: now })
    );
    setEmptyFolders((prev) => prev.filter((f) => f.toLowerCase() !== folderName.toLowerCase()));
    setSelectedFolder(ALL_FOLDER_FILTER);
    if (changedItems.length > 0) {
      setNpcs(nextItems);
      saveNpcs(userId, nextItems);
      markNpcsPendingUpload(userId, changedItems.map((n) => n.id));
      if (draft && normalizeFolderName(draft.folder)?.toLowerCase() === folderName.toLowerCase()) {
        setDraft((prev) => (prev ? normalizeNpc({ ...prev, folder: undefined, updatedAt: now }) : prev));
      }
      const res = await syncBatchUpsertNpcsToCloud(userId, changedItems);
      setSyncStatus(res.status);
      setMissingNpcTable(Boolean(res.missingNpcTable));
      setSyncError(res.status === 'synced' ? null : res.error || null);
    }
  };

  const handleMoveNpcToFolder = (npcId: string, nextFolder: string | undefined) => {
    const now = new Date().toISOString();
    const sourceList = npcs.map((n) => (draft && n.id === draft.id ? draft : n));
    const { nextItems, changedItem } = moveItemToFolder(
      sourceList,
      npcId,
      nextFolder,
      (n) => n.id,
      (n) => n.folder,
      (n, folder) => normalizeNpc({ ...n, folder, updatedAt: now })
    );
    if (!changedItem) return;

    setNpcs(nextItems);
    saveNpcs(userId, nextItems);
    markNpcsPendingUpload(userId, [changedItem.id]);
    if (draft?.id === changedItem.id) {
      setDraft(changedItem);
    }
    void syncNpcInBackground(changedItem);
  };

  const filteredNpcs = useMemo(() => {
    const folderFiltered = filterByFolder(npcs, activeFolderFilter, (n) => n.folder);
    const q = searchTerm.trim().toLowerCase();
    if (!q) return folderFiltered;
    return folderFiltered.filter(
      (n) =>
        n.name.toLowerCase().includes(q) ||
        n.role.toLowerCase().includes(q) ||
        n.className.toLowerCase().includes(q) ||
        (n.folder || '').toLowerCase().includes(q)
    );
  }, [npcs, activeFolderFilter, searchTerm]);

  return (
    <div className="w-full">
      {confirmDialog}
      <input
        ref={importInputRef}
        type="file"
        accept="application/json"
        className="hidden"
        onChange={handleImportJson}
      />

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 border-b rev-divider pb-4 gap-4">
        <div>
          <h2 className="text-2xl sm:text-3xl font-spectral font-bold" style={{ color: 'var(--rev-text)' }}>
            NPC &amp; Creature Creator
          </h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--rev-text-muted)' }}>
            Build custom enemies, allies, and monsters for your party combat encounters.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="h-9 sm:h-10 inline-flex items-center justify-center rev-btn-secondary px-3 text-xs font-bold whitespace-nowrap"
          >
            Import JSON
          </button>
          {npcs.length > 0 && (
            <button
              type="button"
              onClick={handleExportJson}
              className="h-9 sm:h-10 inline-flex items-center justify-center rev-btn-secondary px-3 text-xs font-bold whitespace-nowrap"
            >
              Export JSON
            </button>
          )}
          <button
            type="button"
            onClick={handleCreateNew}
            className="h-9 sm:h-10 inline-flex items-center justify-center rev-btn-primary px-4 font-bold text-xs sm:text-sm shadow-sm whitespace-nowrap"
          >
            + New Creature
          </button>
        </div>
      </div>

      {importError && (
        <div
          className="sheet-panel-red text-sm p-3 mb-4 flex items-center justify-between gap-3"
          role="alert"
          style={{ color: 'var(--rev-accent-text)' }}
        >
          <span>Import failed: {importError}</span>
          <button type="button" onClick={() => setImportError(null)} className="text-xs font-bold underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {importNotice && (
        <div
          className="sheet-panel p-3 mb-4 text-sm flex items-center justify-between gap-3"
          role="status"
          style={{ color: 'var(--rev-text-secondary)' }}
        >
          <span>{importNotice}</span>
          <button type="button" onClick={() => setImportNotice(null)} className="text-xs font-bold underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {(syncStatus === 'error' || missingNpcTable) && syncError && (
        <div
          className="sheet-panel-red text-xs p-3 mb-4 flex flex-col gap-2"
          role="alert"
          style={{ color: 'var(--rev-accent-text)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{syncError}</span>
            <div className="flex items-center gap-2 shrink-0">
              {missingNpcTable && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(NPC_TABLE_SQL);
                    setCopiedSql(true);
                    window.setTimeout(() => setCopiedSql(false), 1800);
                  }}
                  className="px-2.5 py-1 rev-btn-secondary text-xs font-bold"
                >
                  {copiedSql ? 'Copied SQL' : 'Copy SQL Fix'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  syncLoadNpcsFromCloud(userId).then((res) => {
                    setSyncStatus(res.status);
                    setMissingNpcTable(Boolean(res.missingNpcTable));
                    setSyncError(res.status === 'synced' ? null : res.error || null);
                    setNpcs(res.npcs);
                  });
                }}
                className="px-2.5 py-1 rev-btn-primary text-xs font-bold"
              >
                Retry Sync
              </button>
            </div>
          </div>
          {missingNpcTable && (
            <pre className="p-2 rounded bg-black/40 border border-white/10 text-[11px] font-mono overflow-x-auto text-gray-200">
              {NPC_TABLE_SQL}
            </pre>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Library Column */}
        <div className="lg:col-span-4 sheet-panel p-4 flex flex-col gap-3 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--rev-text-muted)' }}>
              Bestiary ({npcs.length})
            </span>
          </div>

          <FolderBar
            folders={folders}
            totalCount={npcs.length}
            unfiledCount={unfiledCount}
            selectedFolder={activeFolderFilter}
            onSelectFolder={setSelectedFolder}
            onCreateFolder={handleCreateFolder}
            onRenameFolder={handleRenameFolder}
            onDeleteFolder={handleDeleteFolder}
            onDropItemToFolder={handleMoveNpcToFolder}
            compact
          />

          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filter NPCs by name or role..."
            className="rev-input px-3 py-2 text-xs"
          />

          {filteredNpcs.length === 0 ? (
            <div className="rev-inset p-6 text-center text-xs italic" style={{ color: 'var(--rev-text-muted)' }}>
              {npcs.length === 0
                ? 'No custom creatures yet. Click "+ New Creature" to create one.'
                : 'No creatures match your current folder or filter.'}
            </div>
          ) : (
            <div className="flex flex-col gap-2 max-h-[68vh] overflow-y-auto pr-1 custom-scrollbar">
              {filteredNpcs.map((npc) => {
                const isSelected = draft?.id === npc.id;
                return (
                  <div
                    key={npc.id}
                    {...getFolderDragProps(npc.id)}
                    onClick={() => selectNpc(npc)}
                    className="rev-card p-3 cursor-pointer flex items-center justify-between gap-2 transition-colors"
                    style={{
                      borderColor: isSelected ? 'var(--rev-accent-border)' : undefined,
                      backgroundColor: isSelected ? 'var(--rev-accent-soft)' : undefined,
                    }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <div className="font-spectral font-bold text-base truncate" style={{ color: 'var(--rev-text-bright)' }}>
                          {npc.name}
                        </div>
                        {activeFolderFilter === ALL_FOLDER_FILTER && npc.folder && (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded bg-black/30 border border-gray-700 shrink-0"
                            style={{ color: 'var(--rev-text-muted)' }}
                          >
                            {npc.folder}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] truncate tabular-nums" style={{ color: 'var(--rev-text-muted)' }}>
                        {[
                          npc.role,
                          `Rank ${npc.classRank}`,
                          `VG ${npc.stats.vigorMax}`,
                          `EVA ${npc.stats.eva}`,
                          npc.stats.apMax > 0 ? `AP ${npc.stats.apMax}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <FolderMoveControl
                        value={npc.folder}
                        folders={folders}
                        onCreateFolder={handleCreateFolder}
                        onChange={(folder) => handleMoveNpcToFolder(npc.id, folder)}
                      />
                      <button
                        type="button"
                        onClick={() => handleDuplicate(npc.id)}
                        title="Duplicate creature"
                        aria-label="Duplicate creature"
                        className="rev-icon-btn rev-icon-btn-edit text-xs"
                      >
                        ⧉
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteNpc(npc.id, npc.name)}
                        title="Delete creature"
                        aria-label="Delete creature"
                        className="rev-icon-btn rev-icon-btn-danger text-lg"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Creature Editor */}
        <div className="lg:col-span-8 min-w-0">
          {!draft ? (
            <div className="sheet-panel p-12 text-center flex flex-col items-center gap-3">
              <p className="text-sm italic" style={{ color: 'var(--rev-text-muted)' }}>
                Select a creature from your bestiary or create a new one.
              </p>
              <button
                type="button"
                onClick={handleCreateNew}
                className="rev-btn-primary px-5 py-2.5 text-sm font-bold"
              >
                + Create First Creature
              </button>
            </div>
          ) : (
            <NpcEditorForm
              key={draft.id}
              npc={draft}
              onUpdate={updateDraft}
              onSave={handleSaveDraft}
              folders={folders}
              onCreateFolder={handleCreateFolder}
              onMoveToFolder={(folder) => handleMoveNpcToFolder(draft.id, folder)}
              showDefaultInstanceFolder
              defaultInstanceFolders={defaultInstanceFolders}
              onCreateDefaultInstanceFolder={handleCreateFolder}
              savedNotice={savedNotice}
            />
          )}
        </div>
      </div>
    </div>
  );
}
