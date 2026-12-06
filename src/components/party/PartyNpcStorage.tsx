import { useEffect, useMemo, useState } from 'react';
import type { CustomNpc, PartyNpcVitalsSyncPayload } from '../../types';
import { useCompendium } from '../../CompendiumContext';
import { getBasicCombatAbilities } from '../../utils/combatMath';
import { applyVitalTrackerDelta, buildNpcVitalsPayload } from '../../utils/vitalMath';
import CompactVitalMeter from './CompactVitalMeter';
import { useConfirm } from '../sheet/ConfirmDialog';
import {
  PARTY_NPCS_COLUMN_SQL,
  createPartyNpc,
  ensureNpcTrackers,
  getNumberedNpcInstanceName,
  loadNpcs,
  loadPartyNpcs,
  subscribeAccountNpcTemplates,
  syncDeletePartyNpcFromCloud,
  syncLoadNpcsFromCloud,
  syncLoadPartyNpcsFromCloud,
  syncUpsertPartyNpcToCloud,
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
import {
  FolderAssignControl,
  FolderBar,
  FolderMoveControl,
  getFolderDragProps,
} from '../common/FolderBar';

export default function PartyNpcStorage({
  partyId,
  userId,
  syncSignal = 0,
  onBroadcastNpcVitals,
  onBroadcastNpcsChanged,
}: {
  partyId: string;
  userId: string;
  syncSignal?: number;
  onBroadcastNpcVitals: (payload: PartyNpcVitalsSyncPayload) => void;
  onBroadcastNpcsChanged?: () => void;
}) {
  const { getAbilities } = useCompendium();
  const { askConfirm, confirmDialog } = useConfirm();
  const [partyNpcs, setPartyNpcs] = useState<CustomNpc[]>(() => loadPartyNpcs(partyId));
  const [personalNpcs, setPersonalNpcs] = useState<CustomNpc[]>(() => loadNpcs(userId));
  const [selectedId, setSelectedId] = useState<string | null>(() => loadPartyNpcs(partyId)[0]?.id ?? null);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<FolderFilter>(ALL_FOLDER_FILTER);
  const [emptyFolders, setEmptyFolders] = useState<string[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [tvgMode, setTvgMode] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [missingPartyColumn, setMissingPartyColumn] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [showBasicAbilities, setShowBasicAbilities] = useState(false);

  const basicAbilities = useMemo(() => getBasicCombatAbilities(getAbilities), [getAbilities]);

  useEffect(() => {
    let cancelled = false;
    const localParty = loadPartyNpcs(partyId);
    setPartyNpcs(localParty);
    setSelectedFolder(ALL_FOLDER_FILTER);
    setEmptyFolders([]);
    setSelectedId((prev) =>
      prev && localParty.some((n) => n.id === prev) ? prev : (localParty[0]?.id ?? null)
    );

    syncLoadPartyNpcsFromCloud(userId, partyId).then((res) => {
      if (cancelled) return;
      setPartyNpcs(res.npcs);
      setSelectedId((prev) =>
        prev && res.npcs.some((n) => n.id === prev) ? prev : (res.npcs[0]?.id ?? null)
      );
      setMissingPartyColumn(Boolean(res.missingPartyColumn));
      setSyncNotice(res.error || null);
    });

    syncLoadNpcsFromCloud(userId).then((res) => {
      if (!cancelled) setPersonalNpcs(res.npcs);
    });

    const unsubTemplates = subscribeAccountNpcTemplates(userId, (npcs) => {
      if (!cancelled) setPersonalNpcs(npcs);
    });

    return () => {
      cancelled = true;
      unsubTemplates();
    };
  }, [partyId, userId, syncSignal]);

  const selectedNpc = useMemo(
    () => partyNpcs.find((n) => n.id === selectedId) ?? null,
    [partyNpcs, selectedId]
  );

  const folders = useMemo(
    () => collectFolders(partyNpcs, (n) => n.folder, emptyFolders),
    [partyNpcs, emptyFolders]
  );
  const unfiledCount = useMemo(
    () => countUnfiledItems(partyNpcs, (n) => n.folder),
    [partyNpcs]
  );
  const activeFolderFilter = useMemo(
    () => resolveAvailableFolderSelection(selectedFolder, partyNpcs, (n) => n.folder, emptyFolders),
    [selectedFolder, partyNpcs, emptyFolders]
  );

  const filteredNpcs = useMemo(() => {
    const folderFiltered = filterByFolder(partyNpcs, activeFolderFilter, (n) => n.folder);
    const q = searchTerm.trim().toLowerCase();
    if (!q) return folderFiltered;
    return folderFiltered.filter(
      (n) =>
        n.name.toLowerCase().includes(q) ||
        n.role.toLowerCase().includes(q) ||
        n.className.toLowerCase().includes(q) ||
        (n.folder || '').toLowerCase().includes(q)
    );
  }, [partyNpcs, activeFolderFilter, searchTerm]);

  const emitNpcVitals = (npc: CustomNpc) => {
    const ensured = ensureNpcTrackers(npc);
    onBroadcastNpcVitals(buildNpcVitalsPayload(partyId, ensured));
  };

  const persistNpc = (nextNpc: CustomNpc, notifyStructureChange = false) => {
    const updated = ensureNpcTrackers({
      ...nextNpc,
      partyId,
      updatedAt: new Date().toISOString(),
    });
    setPartyNpcs((prev) => {
      const exists = prev.some((n) => n.id === updated.id);
      return exists ? prev.map((n) => (n.id === updated.id ? updated : n)) : [updated, ...prev];
    });
    emitNpcVitals(updated);
    void syncUpsertPartyNpcToCloud(userId, partyId, updated).then((res) => {
      setMissingPartyColumn(Boolean(res.missingPartyColumn));
      if (res.error) setSyncNotice(res.error);
      else setSyncNotice(null);
      if (notifyStructureChange) {
        onBroadcastNpcsChanged?.();
      }
    });
  };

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
      partyNpcs,
      oldName,
      newName,
      (n) => n.folder,
      (n, folder) => ensureNpcTrackers({ ...n, partyId, folder, updatedAt: now })
    );
    if (!resolvedName) return;

    setEmptyFolders((prev) =>
      prev
        .map((f) => (f.toLowerCase() === oldName.toLowerCase() ? resolvedName : f))
        .filter((f, idx, arr) => arr.findIndex((x) => x.toLowerCase() === f.toLowerCase()) === idx)
    );
    if (changedItems.length > 0) {
      setPartyNpcs(nextItems);
      for (const changed of changedItems) {
        await syncUpsertPartyNpcToCloud(userId, partyId, changed);
      }
      onBroadcastNpcsChanged?.();
    }
  };

  const handleDeleteFolder = async (folderName: string) => {
    const now = new Date().toISOString();
    const { nextItems, changedItems } = clearFolderOnItems(
      partyNpcs,
      folderName,
      (n) => n.folder,
      (n, folder) => ensureNpcTrackers({ ...n, partyId, folder, updatedAt: now })
    );
    setEmptyFolders((prev) => prev.filter((f) => f.toLowerCase() !== folderName.toLowerCase()));
    setSelectedFolder(ALL_FOLDER_FILTER);
    if (changedItems.length > 0) {
      setPartyNpcs(nextItems);
      for (const changed of changedItems) {
        await syncUpsertPartyNpcToCloud(userId, partyId, changed);
      }
      onBroadcastNpcsChanged?.();
    }
  };

  const handleMovePartyNpcToFolder = (npcId: string, nextFolder: string | undefined) => {
    const now = new Date().toISOString();
    const { changedItem } = moveItemToFolder(
      partyNpcs,
      npcId,
      nextFolder,
      (n) => n.id,
      (n) => n.folder,
      (n, folder) => ensureNpcTrackers({ ...n, partyId, folder, updatedAt: now })
    );
    if (!changedItem) return;
    persistNpc(changedItem, true);
  };

  const handleCreateNpc = () => {
    const created = createPartyNpc(partyId, {
      name: 'New Party NPC',
      folder: normalizeFolderName(activeFolderFilter),
    });
    setPartyNpcs((prev) => [created, ...prev]);
    setSelectedId(created.id);
    emitNpcVitals(created);
    void syncUpsertPartyNpcToCloud(userId, partyId, created).then((res) => {
      setMissingPartyColumn(Boolean(res.missingPartyColumn));
      if (res.error) setSyncNotice(res.error);
      else setSyncNotice(null);
      onBroadcastNpcsChanged?.();
    });
  };

  const handleImportFromLibrary = (source: CustomNpc) => {
    const instancedName = getNumberedNpcInstanceName(
      source.name,
      partyNpcs.map((n) => n.name)
    );
    const cloned = createPartyNpc(partyId, {
      ...source,
      id: undefined,
      name: instancedName,
      partyId,
      templateId: source.id,
      folder: source.defaultInstanceFolder,
    });
    setPartyNpcs((prev) => [cloned, ...prev]);
    setSelectedId(cloned.id);
    setImportOpen(false);
    emitNpcVitals(cloned);
    void syncUpsertPartyNpcToCloud(userId, partyId, cloned).then((res) => {
      setMissingPartyColumn(Boolean(res.missingPartyColumn));
      if (res.error) setSyncNotice(res.error);
      else setSyncNotice(null);
      onBroadcastNpcsChanged?.();
    });
  };

  const handleDuplicate = (npc: CustomNpc) => {
    const copy = createPartyNpc(partyId, {
      ...npc,
      id: undefined,
      name: `${npc.name} (Copy)`,
      partyId,
    });
    setPartyNpcs((prev) => [copy, ...prev]);
    setSelectedId(copy.id);
    emitNpcVitals(copy);
    void syncUpsertPartyNpcToCloud(userId, partyId, copy).then((res) => {
      setMissingPartyColumn(Boolean(res.missingPartyColumn));
      if (res.error) setSyncNotice(res.error);
      else setSyncNotice(null);
      onBroadcastNpcsChanged?.();
    });
  };

  const handleDelete = async (npc: CustomNpc) => {
    const ok = await askConfirm({
      title: 'Delete Party NPC',
      message: `Remove "${npc.name}" from this party's NPC Storage?`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;

    setPartyNpcs((prev) => {
      const next = prev.filter((n) => n.id !== npc.id);
      if (selectedId === npc.id) setSelectedId(next[0]?.id ?? null);
      return next;
    });
    const res = await syncDeletePartyNpcFromCloud(userId, partyId, npc.id);
    setMissingPartyColumn(Boolean(res.missingPartyColumn));
    if (res.error) setSyncNotice(res.error);
    onBroadcastNpcsChanged?.();
  };

  const adjustNpcVital = (
    npc: CustomNpc,
    key: 'vigor' | 'tvg' | 'strain' | 'dp' | 'ap',
    delta: number
  ) => {
    const ensured = ensureNpcTrackers(npc);
    const t = ensured.trackers!;
    const nextTrackers = applyVitalTrackerDelta(
      {
        vigor: t.vigor,
        tvg: t.tvg,
        strain: t.strain,
        dp: t.dp,
        ap: t.ap,
      },
      {
        vigorMax: ensured.stats.vigorMax,
        strainMax: Math.max(1, ensured.stats.strainMax),
        dpMax: ensured.stats.dpMax,
        endurance: ensured.attributes?.grt ?? 0,
      },
      key,
      delta
    );

    persistNpc({
      ...ensured,
      trackers: {
        vigor: nextTrackers.vigor,
        tvg: nextTrackers.tvg,
        strain: nextTrackers.strain,
        dp: nextTrackers.dp,
        ap: nextTrackers.ap,
      },
    });
  };

  const resetNpcVitals = (npc: CustomNpc) => {
    const ensured = ensureNpcTrackers(npc);
    persistNpc({
      ...ensured,
      trackers: {
        vigor: ensured.stats.vigorMax,
        tvg: 0,
        strain: 0,
        dp: ensured.stats.dpMax,
        ap: ensured.stats.apMax,
      },
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {confirmDialog}

      <div className="sheet-panel p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="font-spectral font-bold text-lg" style={{ color: 'var(--rev-text-bright)' }}>
              Party NPC Storage
            </h3>
            <span
              className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded border"
              style={{
                borderColor: 'var(--rev-accent-border)',
                backgroundColor: 'var(--rev-accent-soft)',
                color: 'var(--rev-accent-text)',
              }}
            >
              Leader Only
            </span>
          </div>
          <p className="text-xs mt-0.5" style={{ color: 'var(--rev-text-muted)' }}>
            Store party-specific NPCs and creatures privately. Link them to Owlbear Rodeo tokens or stage them in Combat Tracker with live synced vitals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setImportOpen((prev) => !prev)}
            className="h-9 rev-btn-secondary px-3 text-xs font-bold"
          >
            Import from My NPCs
          </button>
          <button
            type="button"
            onClick={handleCreateNpc}
            className="h-9 rev-btn-primary px-3.5 text-xs font-bold"
          >
            + New Party NPC
          </button>
        </div>
      </div>

      {syncNotice && (
        <div className="sheet-panel-red p-3 text-xs flex flex-col gap-2" style={{ color: 'var(--rev-accent-text)' }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{syncNotice}</span>
            {missingPartyColumn && (
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(PARTY_NPCS_COLUMN_SQL);
                  setCopiedSql(true);
                  window.setTimeout(() => setCopiedSql(false), 1800);
                }}
                className="rev-btn-secondary px-2.5 py-1 text-[11px] font-bold shrink-0"
              >
                {copiedSql ? 'Copied SQL' : 'Copy SQL Fix'}
              </button>
            )}
          </div>
          {missingPartyColumn && (
            <pre className="p-2 rounded bg-black/40 border border-white/10 text-[11px] font-mono overflow-x-auto text-gray-200">
              {PARTY_NPCS_COLUMN_SQL}
            </pre>
          )}
        </div>
      )}

      {importOpen && (
        <div className="sheet-panel p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-sm" style={{ color: 'var(--rev-text)' }}>
              Import from Personal NPC Library ({personalNpcs.length})
            </h4>
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="rev-btn-secondary px-2 py-1 text-xs font-bold"
            >
              Close
            </button>
          </div>
          {personalNpcs.length === 0 ? (
            <p className="text-xs italic" style={{ color: 'var(--rev-text-muted)' }}>
              No personal NPCs found in your NPC Creator library yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1">
              {personalNpcs.map((npc) => (
                <button
                  key={npc.id}
                  type="button"
                  onClick={() => handleImportFromLibrary(npc)}
                  className="rev-card p-2.5 text-left flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-xs truncate" style={{ color: 'var(--rev-text-bright)' }}>
                      {npc.name}
                    </div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--rev-text-muted)' }}>
                      {npc.role || 'NPC'} · T{npc.tier} · VG {npc.stats.vigorMax}
                    </div>
                  </div>
                  <span className="text-[11px] font-bold shrink-0" style={{ color: 'var(--rev-accent-text)' }}>
                    + Add
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: NPC List */}
        <div className="sheet-panel p-4 flex flex-col gap-3 lg:col-span-5 min-w-0">
          <FolderBar
            folders={folders}
            totalCount={partyNpcs.length}
            unfiledCount={unfiledCount}
            selectedFolder={activeFolderFilter}
            onSelectFolder={setSelectedFolder}
            onCreateFolder={handleCreateFolder}
            onRenameFolder={handleRenameFolder}
            onDeleteFolder={handleDeleteFolder}
            onDropItemToFolder={handleMovePartyNpcToFolder}
            compact
          />

          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search party NPCs..."
            className="rev-input px-3 py-2 text-xs"
          />

          {filteredNpcs.length === 0 ? (
            <div className="rev-inset p-6 text-center text-xs" style={{ color: 'var(--rev-text-muted)' }}>
              {partyNpcs.length === 0
                ? 'No NPCs in this party storage yet. Create one or import from your NPC library.'
                : 'No NPCs match your current folder or search.'}
            </div>
          ) : (
            <div className="flex flex-col gap-2 max-h-[34rem] overflow-y-auto pr-0.5">
              {filteredNpcs.map((rawNpc) => {
                const npc = ensureNpcTrackers(rawNpc);
                const t = npc.trackers!;
                const isSelected = npc.id === selectedId;
                return (
                  <div
                    key={npc.id}
                    role="button"
                    tabIndex={0}
                    {...getFolderDragProps(npc.id)}
                    onClick={() => setSelectedId(npc.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedId(npc.id);
                      }
                    }}
                    className={`cursor-pointer text-left p-3 rounded-lg border transition-colors flex flex-col gap-2 ${
                      isSelected ? 'ring-1' : ''
                    }`}
                    style={{
                      backgroundColor: isSelected ? 'var(--rev-accent-soft)' : 'var(--rev-surface-inset)',
                      borderColor: isSelected ? 'var(--rev-accent-border)' : 'var(--rev-border)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <div className="font-bold text-sm truncate" style={{ color: 'var(--rev-text-bright)' }}>
                            {npc.name}
                          </div>
                          {activeFolderFilter === ALL_FOLDER_FILTER && npc.folder && (
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-black/30 border border-gray-700 shrink-0" style={{ color: 'var(--rev-text-muted)' }}>
                              {npc.folder}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] truncate" style={{ color: 'var(--rev-text-muted)' }}>
                          {[npc.role || 'NPC', `Tier ${npc.tier}`, `EVA ${npc.stats.eva}`].join(' · ')}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <FolderMoveControl
                          value={npc.folder}
                          folders={folders}
                          onCreateFolder={handleCreateFolder}
                          onChange={(folder) => handleMovePartyNpcToFolder(npc.id, folder)}
                        />
                        <span className="text-[10px] font-bold uppercase tracking-wider shrink-0" style={{ color: 'var(--rev-accent-text)' }}>
                          CR {npc.classRank}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-1 border-t rev-divider-subtle">
                      <CompactVitalMeter
                        kind="vigor"
                        label="VG"
                        current={t.vigor}
                        max={npc.stats.vigorMax}
                        temporaryVigor={t.tvg}
                      />
                      <CompactVitalMeter
                        kind="strain"
                        label="SN"
                        current={t.strain}
                        max={Math.max(1, npc.stats.strainMax)}
                      />
                      <CompactVitalMeter
                        kind="dp"
                        label="DP"
                        current={t.dp}
                        max={Math.max(1, npc.stats.dpMax)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Selected NPC Inspector & Live Vitals */}
        <div className="sheet-panel p-4 flex flex-col gap-4 lg:col-span-7 min-w-0">
          {!selectedNpc ? (
            <div className="py-12 text-center text-sm italic" style={{ color: 'var(--rev-text-muted)' }}>
              Select an NPC to edit stats or adjust live vitals.
            </div>
          ) : (
            (() => {
              const npc = ensureNpcTrackers(selectedNpc);
              const t = npc.trackers!;
              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b rev-divider pb-3">
                    <div className="min-w-0">
                      <h4 className="font-cinzel font-bold text-lg truncate" style={{ color: 'var(--rev-text-bright)' }}>
                        {npc.name}
                      </h4>
                      <div className="text-xs" style={{ color: 'var(--rev-text-muted)' }}>
                        {npc.role || 'Creature'} · Tier {npc.tier}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => resetNpcVitals(npc)}
                        className="rev-btn-secondary px-2.5 py-1.5 text-xs font-bold"
                      >
                        Reset Vitals
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDuplicate(npc)}
                        className="rev-btn-secondary px-2.5 py-1.5 text-xs font-bold"
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(npc)}
                        className="rev-btn-danger px-2.5 py-1.5 text-xs font-bold"
                      >
                        Delete
                      </button>
                    </div>
                  </div>

                  {/* Live Vitals Adjuster */}
                  <div className="rev-inset p-3 flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--rev-text-muted)' }}>
                        Live Vitals (Syncs with Owlbear Rodeo)
                      </span>
                      <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--rev-text-secondary)' }}>
                        <input
                          type="checkbox"
                          checked={tvgMode}
                          onChange={(e) => setTvgMode(e.target.checked)}
                          className="h-3.5 w-3.5 rounded"
                          style={{ accentColor: '#76a5af' }}
                        />
                        Adjust TVG
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {[
                        {
                          kind: 'vigor' as const,
                          adjustKey: (tvgMode ? 'tvg' : 'vigor') as 'vigor' | 'tvg',
                          label: tvgMode ? 'Temporary Vigor' : 'Vigor',
                          current: t.vigor,
                          max: npc.stats.vigorMax,
                          tvg: t.tvg,
                        },
                        {
                          kind: 'strain' as const,
                          adjustKey: 'strain' as const,
                          label: 'Strain',
                          current: t.strain,
                          max: Math.max(1, npc.stats.strainMax),
                          tvg: 0,
                        },
                        {
                          kind: 'dp' as const,
                          adjustKey: 'dp' as const,
                          label: 'Destiny',
                          current: t.dp,
                          max: Math.max(1, npc.stats.dpMax),
                          tvg: 0,
                        },
                        ...(npc.stats.apMax > 0 || t.ap > 0
                          ? [
                              {
                                kind: 'ap' as const,
                                adjustKey: 'ap' as const,
                                label: 'Armour',
                                current: t.ap,
                                max: Math.max(1, npc.stats.apMax),
                                tvg: 0,
                              },
                            ]
                          : []),
                      ].map((row) => (
                        <div key={row.kind} className="rev-surface border rounded-lg p-2.5 flex flex-col gap-2">
                          <CompactVitalMeter
                            kind={row.kind}
                            label={row.label}
                            current={row.current}
                            max={row.max}
                            temporaryVigor={row.tvg}
                          />
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => adjustNpcVital(npc, row.adjustKey, -1)}
                              className="rev-btn-secondary px-2.5 py-0.5 text-xs font-bold"
                            >
                              −1
                            </button>
                            <button
                              type="button"
                              onClick={() => adjustNpcVital(npc, row.adjustKey, 1)}
                              className="rev-btn-secondary px-2.5 py-0.5 text-xs font-bold"
                            >
                              +1
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Core Details Form */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <label className="flex flex-col gap-1 font-bold" style={{ color: 'var(--rev-text-muted)' }}>
                      Name
                      <input
                        type="text"
                        value={npc.name}
                        onChange={(e) => persistNpc({ ...npc, name: e.target.value }, true)}
                        className="rev-input px-2.5 py-2 font-normal text-sm"
                      />
                    </label>
                    <label className="flex flex-col gap-1 font-bold" style={{ color: 'var(--rev-text-muted)' }}>
                      Role / Archetype
                      <input
                        type="text"
                        value={npc.role}
                        onChange={(e) => persistNpc({ ...npc, role: e.target.value }, true)}
                        className="rev-input px-2.5 py-2 font-normal text-sm"
                      />
                    </label>
                    <div className="sm:col-span-2">
                      <FolderAssignControl
                        label="Folder"
                        value={npc.folder}
                        folders={folders}
                        onCreateFolder={handleCreateFolder}
                        onChange={(folder) => handleMovePartyNpcToFolder(npc.id, folder)}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                    {[
                      { label: 'Tier', value: npc.tier, min: 0, key: 'tier' as const },
                      { label: 'Vigor Max', value: npc.stats.vigorMax, min: 1, key: 'vigorMax' as const },
                      { label: 'Strain Max', value: npc.stats.strainMax, min: 0, key: 'strainMax' as const },
                      { label: 'Destiny Max', value: npc.stats.dpMax, min: 0, key: 'dpMax' as const },
                      { label: 'Armour Max', value: npc.stats.apMax, min: 0, key: 'apMax' as const },
                      { label: 'Evasion', value: npc.stats.eva, min: 0, key: 'eva' as const },
                      { label: 'Accuracy', value: npc.stats.acc, min: -10, key: 'acc' as const },
                      { label: 'Movement', value: npc.stats.mov, min: 0, key: 'mov' as const },
                    ].map((field) => (
                      <label
                        key={field.key}
                        className="flex flex-col gap-1 font-bold"
                        style={{ color: 'var(--rev-text-muted)' }}
                      >
                        {field.label}
                        <input
                          type="number"
                          min={field.min}
                          value={field.value}
                          onChange={(e) => {
                            const val = Math.max(field.min, Number(e.target.value) || 0);
                            if (field.key === 'tier') {
                              persistNpc({ ...npc, tier: val }, true);
                            } else {
                              persistNpc({
                                ...npc,
                                stats: { ...npc.stats, [field.key]: val },
                              });
                            }
                          }}
                          className="rev-input px-2.5 py-1.5 font-normal text-sm tabular-nums"
                        />
                      </label>
                    ))}
                  </div>

                  <label className="flex flex-col gap-1 text-xs font-bold" style={{ color: 'var(--rev-text-muted)' }}>
                    Leader Notes
                    <textarea
                      rows={3}
                      value={npc.notes}
                      onChange={(e) => persistNpc({ ...npc, notes: e.target.value })}
                      placeholder="Tactics, lore, secrets, or stat reminders..."
                      className="rev-input p-2.5 font-normal text-xs resize-y"
                    />
                  </label>

                  <div className="rev-inset p-3 flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => setShowBasicAbilities((prev) => !prev)}
                      className="flex items-center justify-between gap-2 text-left text-xs font-bold"
                      style={{ color: 'var(--rev-text-secondary)' }}
                    >
                      <span>Inherited Basic Abilities ({basicAbilities.length})</span>
                      <span className="text-[11px]" style={{ color: 'var(--rev-accent-text)' }}>
                        {showBasicAbilities ? 'Hide' : 'Show'}
                      </span>
                    </button>
                    {showBasicAbilities && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 border-t rev-divider-subtle">
                        {basicAbilities.map((ab) => (
                          <div key={ab.id} className="rev-surface border rounded px-2 py-1.5 text-[11px]">
                            <div className="font-bold truncate" style={{ color: 'var(--rev-text-bright)' }}>
                              {ab.name}
                              {ab.speed ? ` · ${ab.speed}` : ''}
                            </div>
                            <div className="text-[10px] truncate" style={{ color: 'var(--rev-text-muted)' }}>
                              {[
                                ab.acc ? `${ab.acc} ACC` : null,
                                ab.dmg ? `${ab.dmg} DMG` : null,
                                ab.snCost > 0 ? `${ab.snCost} SN` : null,
                                ab.range || null,
                              ]
                                .filter(Boolean)
                                .join(' · ') || ab.effect}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              );
            })()
          )}
        </div>
      </div>
    </div>
  );
}
