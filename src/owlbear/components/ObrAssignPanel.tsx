import { useEffect, useMemo, useState } from 'react';
import type { CustomNpc } from '../../types';
import {
  ALL_FOLDER_FILTER,
  UNFILED_FOLDER_FILTER,
  collectFolders,
  filterByFolder,
  normalizeFolderName,
  type FolderFilter,
} from '../../utils/folderOrganizer';
import { NPC_TABLE_SQL, getNumberedNpcInstanceName } from '../../utils/npcStorage';
import type {
  AssignableEntityEntry,
  TokenCharacterLink,
  VitalsBarPosition,
  VitalsPositionMode,
} from '../types';

export type NpcQuickOverrides = {
  name?: string;
  role?: string;
  tier?: number;
  vigorMax?: number;
  strainMax?: number;
  apMax?: number;
  eva?: number;
};

type PanelTab = 'assign' | 'create-npc';

export default function ObrAssignPanel({
  tokenName,
  defaultName,
  existingLink,
  universalPosition = 'bottom',
  assignableEntities,
  accountNpcTemplates = [],
  accountNpcSyncError = null,
  missingNpcTable = false,
  onRefreshTemplates,
  existingPartyNpcNames = [],
  isPartyLeader = false,
  loadingData = false,
  onAssign,
  onCreateAndAssignNpc,
  onUpdateToken,
  onUnlink,
  onCancel,
}: {
  tokenName: string;
  defaultName?: string;
  existingLink: TokenCharacterLink | null;
  universalPosition?: VitalsBarPosition;
  assignableEntities: AssignableEntityEntry[];
  accountNpcTemplates?: CustomNpc[];
  accountNpcSyncError?: string | null;
  missingNpcTable?: boolean;
  onRefreshTemplates?: () => Promise<void>;
  existingPartyNpcNames?: string[];
  isPartyLeader?: boolean;
  loadingData?: boolean;
  onAssign: (
    entry: AssignableEntityEntry,
    options: {
      showVitals: boolean;
      showAp: boolean;
      position: VitalsBarPosition;
      positionMode: VitalsPositionMode;
    }
  ) => Promise<void>;
  onCreateAndAssignNpc?: (
    template: Partial<CustomNpc> | null,
    overrides: NpcQuickOverrides,
    linkOptions: {
      showVitals: boolean;
      showAp: boolean;
      position: VitalsBarPosition;
      positionMode: VitalsPositionMode;
    }
  ) => Promise<void>;
  onUpdateToken?: () => Promise<void>;
  onUnlink?: () => Promise<void>;
  onCancel?: () => void;
}) {
  const canCreateNpc = Boolean(isPartyLeader && onCreateAndAssignNpc);
  const [activeTab, setActiveTab] = useState<PanelTab>('assign');
  const [search, setSearch] = useState('');
  const [folderFilter, setFolderFilter] = useState<FolderFilter>(ALL_FOLDER_FILTER);
  const [selectedEntityId, setSelectedEntityId] = useState<string>(
    existingLink?.characterId || assignableEntities[0]?.id || ''
  );
  const [showVitals, setShowVitals] = useState<boolean>(existingLink?.showVitals ?? true);
  const [showAp, setShowAp] = useState<boolean>(existingLink?.showAp ?? false);
  const [positionMode, setPositionMode] = useState<VitalsPositionMode>(
    existingLink?.positionMode ?? 'default'
  );
  const [position, setPosition] = useState<VitalsBarPosition>(
    existingLink?.position ?? universalPosition
  );
  const [saving, setSaving] = useState(false);
  const [refreshingTemplates, setRefreshingTemplates] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  // Create New Party NPC from Template state
  const fallbackNpcName =
    defaultName && defaultName !== 'Unnamed Token'
      ? defaultName
      : tokenName && tokenName !== 'Unnamed Token'
        ? tokenName
        : 'New Party NPC';

  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [npcName, setNpcName] = useState<string>(fallbackNpcName);
  const [nameEditedManually, setNameEditedManually] = useState(false);
  const [npcRole, setNpcRole] = useState<string>('Creature');
  const [npcTier, setNpcTier] = useState<number>(1);
  const [npcVigorMax, setNpcVigorMax] = useState<number>(6);
  const [npcStrainMax, setNpcStrainMax] = useState<number>(6);
  const [npcApMax, setNpcApMax] = useState<number>(0);
  const [npcEva, setNpcEva] = useState<number>(10);

  useEffect(() => {
    const hasCurrent = assignableEntities.some((e) => e.id === selectedEntityId);
    if ((!selectedEntityId || !hasCurrent) && assignableEntities.length > 0) {
      const preferred =
        existingLink?.characterId &&
        assignableEntities.some((e) => e.id === existingLink.characterId)
          ? existingLink.characterId
          : assignableEntities[0].id;
      setSelectedEntityId(preferred);
    }
  }, [selectedEntityId, assignableEntities, existingLink?.characterId]);

  useEffect(() => {
    if (!canCreateNpc && activeTab === 'create-npc') {
      setActiveTab('assign');
    }
  }, [canCreateNpc, activeTab]);

  const selectedTemplate = useMemo(
    () => accountNpcTemplates.find((tpl) => tpl.id === selectedTemplateId) || null,
    [accountNpcTemplates, selectedTemplateId]
  );

  function applyTemplateSelection(templateId: string) {
    setSelectedTemplateId(templateId);
    const tpl = accountNpcTemplates.find((t) => t.id === templateId) || null;
    if (tpl) {
      if (!nameEditedManually) {
        setNpcName(
          getNumberedNpcInstanceName(tpl.name || fallbackNpcName, existingPartyNpcNames)
        );
      }
      setNpcRole(tpl.role || tpl.className || 'Creature');
      setNpcTier(tpl.tier ?? 1);
      setNpcVigorMax(Math.max(1, tpl.stats.vigorMax));
      setNpcStrainMax(Math.max(1, tpl.stats.strainMax));
      setNpcApMax(Math.max(0, tpl.stats.apMax));
      setNpcEva(tpl.stats.eva ?? 10);
    } else {
      if (!nameEditedManually) {
        setNpcName(fallbackNpcName);
      }
      setNpcRole('Creature');
      setNpcTier(1);
      setNpcVigorMax(6);
      setNpcStrainMax(6);
      setNpcApMax(0);
      setNpcEva(10);
    }
  }

  const npcFolderSummaries = useMemo(() => {
    const folderValues: Array<string | undefined> = [];
    for (const entry of assignableEntities) {
      if (entry.entityKind === 'npc') {
        folderValues.push(entry.npc?.folder);
      }
    }
    if (canCreateNpc) {
      for (const tpl of accountNpcTemplates) {
        folderValues.push(tpl.folder);
      }
    }
    return collectFolders(folderValues, (f) => f);
  }, [assignableEntities, accountNpcTemplates, canCreateNpc]);

  const effectiveFolderFilter = useMemo<FolderFilter>(() => {
    if (folderFilter === ALL_FOLDER_FILTER) return ALL_FOLDER_FILTER;
    if (folderFilter === UNFILED_FOLDER_FILTER) {
      return npcFolderSummaries.length > 0 ? UNFILED_FOLDER_FILTER : ALL_FOLDER_FILTER;
    }
    const target = normalizeFolderName(folderFilter)?.toLowerCase();
    const match = target
      ? npcFolderSummaries.find((f) => f.name.toLowerCase() === target)
      : undefined;
    return match ? match.name : ALL_FOLDER_FILTER;
  }, [folderFilter, npcFolderSummaries]);

  const filteredEntities = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return assignableEntities;
    return assignableEntities.filter((entry) => {
      return (
        entry.name.toLowerCase().includes(q) ||
        entry.subtitle.toLowerCase().includes(q) ||
        entry.badge.toLowerCase().includes(q) ||
        (entry.npc?.folder || '').toLowerCase().includes(q)
      );
    });
  }, [assignableEntities, search]);

  const partyCharacters = useMemo(
    () =>
      effectiveFolderFilter === ALL_FOLDER_FILTER
        ? filteredEntities.filter((e) => e.entityKind === 'character')
        : [],
    [filteredEntities, effectiveFolderFilter]
  );

  const equippedConstructs = useMemo(
    () =>
      effectiveFolderFilter === ALL_FOLDER_FILTER
        ? filteredEntities.filter((e) => e.entityKind === 'construct')
        : [],
    [filteredEntities, effectiveFolderFilter]
  );

  const partyNpcs = useMemo(() => {
    const allNpcs = filteredEntities.filter((e) => e.entityKind === 'npc');
    return filterByFolder(allNpcs, effectiveFolderFilter, (e) => e.npc?.folder);
  }, [filteredEntities, effectiveFolderFilter]);

  const filteredAccountTemplates = useMemo(() => {
    const q = search.trim().toLowerCase();
    const bySearch = !q
      ? accountNpcTemplates
      : accountNpcTemplates.filter(
          (tpl) =>
            tpl.name.toLowerCase().includes(q) ||
            (tpl.role || '').toLowerCase().includes(q) ||
            (tpl.className || '').toLowerCase().includes(q) ||
            (tpl.folder || '').toLowerCase().includes(q)
        );
    return filterByFolder(bySearch, effectiveFolderFilter, (tpl) => tpl.folder);
  }, [accountNpcTemplates, search, effectiveFolderFilter]);

  const selectedEntry = useMemo(
    () => assignableEntities.find((e) => e.id === selectedEntityId) || null,
    [assignableEntities, selectedEntityId]
  );

  async function handleRefreshTemplatesClick() {
    if (!onRefreshTemplates || refreshingTemplates) return;
    setRefreshingTemplates(true);
    try {
      await onRefreshTemplates();
    } finally {
      setRefreshingTemplates(false);
    }
  }

  async function assignTemplateImmediately(tpl: CustomNpc) {
    if (!onCreateAndAssignNpc || saving) return;
    setSaving(true);
    try {
      const resolvedName = getNumberedNpcInstanceName(
        tpl.name || fallbackNpcName,
        existingPartyNpcNames
      );
      await onCreateAndAssignNpc(
        tpl,
        {
          name: resolvedName,
          role: tpl.role || tpl.className || 'Creature',
          tier: tpl.tier ?? 1,
          vigorMax: Math.max(1, tpl.stats.vigorMax),
          strainMax: Math.max(1, tpl.stats.strainMax),
          apMax: Math.max(0, tpl.stats.apMax),
          eva: tpl.stats.eva ?? 10,
        },
        {
          showVitals,
          showAp,
          position,
          positionMode,
        }
      );
    } finally {
      setSaving(false);
    }
  }

  async function assignImmediately(entry: AssignableEntityEntry) {
    if (saving) return;
    setSaving(true);
    try {
      await onAssign(entry, {
        showVitals,
        showAp,
        position,
        positionMode,
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;

    if (activeTab === 'create-npc') {
      if (!onCreateAndAssignNpc) return;
      setSaving(true);
      try {
        await onCreateAndAssignNpc(
          selectedTemplate,
          {
            name: npcName.trim() || fallbackNpcName,
            role: npcRole.trim() || 'Creature',
            tier: Math.max(0, npcTier),
            vigorMax: Math.max(1, npcVigorMax),
            strainMax: Math.max(1, npcStrainMax),
            apMax: Math.max(0, npcApMax),
            eva: npcEva,
          },
          {
            showVitals,
            showAp,
            position,
            positionMode,
          }
        );
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!selectedEntry) return;
    await assignImmediately(selectedEntry);
  }

  async function handleUnlink() {
    if (!onUnlink || saving) return;
    setSaving(true);
    try {
      await onUnlink();
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdateTokenClick() {
    if (!onUpdateToken || saving) return;
    setSaving(true);
    try {
      await onUpdateToken();
    } finally {
      setSaving(false);
    }
  }

  const handleSelectEntry = (entry: AssignableEntityEntry) => {
    setSelectedEntityId(entry.id);
    if (!existingLink && entry.entityKind === 'construct') {
      setShowAp(true);
    }
  };

  const renderEntryRow = (entry: AssignableEntityEntry) => {
    const active = entry.id === selectedEntityId;
    const isNpc = entry.entityKind === 'npc';
    const isConstruct = entry.entityKind === 'construct';
    return (
      <div
        key={`${entry.entityKind}-${entry.id}`}
        className={`flex items-center gap-1.5 rounded-lg border transition-colors px-2.5 py-1.5 ${
          active
            ? isNpc
              ? 'border-amber-300/60 bg-amber-950/30 text-white'
              : isConstruct
                ? 'border-cyan-300/60 bg-cyan-950/35 text-white'
                : 'border-sky-300/60 bg-sky-950/35 text-white'
            : 'border-zinc-700/70 bg-zinc-900/60 text-zinc-200 hover:border-zinc-500'
        }`}
      >
        <button
          type="button"
          onClick={() => handleSelectEntry(entry)}
          onDoubleClick={() => void assignImmediately(entry)}
          title="Click to select · Double-click to link immediately"
          className="flex-1 min-w-0 text-left"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-xs truncate">{entry.name}</span>
            <span
              className={`text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0 ${
                isNpc
                  ? 'bg-amber-950/70 text-amber-300 border border-amber-500/30'
                  : isConstruct
                    ? 'bg-cyan-950/70 text-cyan-300 border border-cyan-500/30'
                    : 'bg-zinc-800 text-zinc-300'
              }`}
            >
              {entry.badge}
            </span>
          </div>
          <div className="text-[10px] text-zinc-400 mt-0.5 truncate">{entry.subtitle}</div>
        </button>

        {active && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void assignImmediately(entry)}
            className="rev-btn-primary px-2 py-1 text-[10px] font-bold shrink-0 disabled:opacity-50"
          >
            Link
          </button>
        )}
      </div>
    );
  };

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2 border-b rev-divider pb-2">
        <div className="min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">
            {existingLink ? 'Configure Token Link' : 'Assign Token'}
          </div>
          <div className="font-cinzel font-bold text-sm text-stone-100 truncate">
            {tokenName}
          </div>
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="text-xs px-2 py-1 rounded rev-btn-secondary shrink-0"
          >
            Close
          </button>
        )}
      </div>

      {canCreateNpc && (
        <div className="grid grid-cols-2 rounded-lg border border-zinc-700/80 bg-zinc-950/60 p-0.5 gap-0.5">
          <button
            type="button"
            onClick={() => setActiveTab('assign')}
            className={`px-2 py-1.5 rounded-md text-[11px] font-bold transition-colors ${
              activeTab === 'assign'
                ? 'rev-btn-primary shadow-sm'
                : 'text-zinc-300 hover:text-white'
            }`}
          >
            Assign Existing
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('create-npc')}
            className={`px-2 py-1.5 rounded-md text-[11px] font-bold transition-colors ${
              activeTab === 'create-npc'
                ? 'rev-btn-primary shadow-sm'
                : 'text-zinc-300 hover:text-white'
            }`}
          >
            + New Party NPC
          </button>
        </div>
      )}

      {activeTab === 'assign' ? (
        <>
          <div className="relative">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                isPartyLeader
                  ? 'Search characters, constructs, or NPCs...'
                  : 'Search party characters or constructs...'
              }
              className="rev-input w-full px-2.5 py-1.5 pr-7 text-xs"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] text-zinc-400 hover:text-white px-1"
                title="Clear search"
              >
                ✕
              </button>
            )}
          </div>

          {npcFolderSummaries.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setFolderFilter(ALL_FOLDER_FILTER)}
                className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors ${
                  effectiveFolderFilter === ALL_FOLDER_FILTER
                    ? 'border-sky-300/60 bg-sky-950/50 text-sky-200'
                    : 'border-zinc-700/80 bg-zinc-900/60 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                All
              </button>
              {npcFolderSummaries.map((folder) => {
                const active =
                  effectiveFolderFilter.toLowerCase() === folder.name.toLowerCase();
                return (
                  <button
                    key={folder.name}
                    type="button"
                    onClick={() => setFolderFilter(folder.name)}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors ${
                      active
                        ? 'border-amber-300/60 bg-amber-950/40 text-amber-200'
                        : 'border-zinc-700/80 bg-zinc-900/60 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {folder.name} ({folder.count})
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setFolderFilter(UNFILED_FOLDER_FILTER)}
                className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors ${
                  effectiveFolderFilter === UNFILED_FOLDER_FILTER
                    ? 'border-sky-300/60 bg-sky-950/50 text-sky-200'
                    : 'border-zinc-700/80 bg-zinc-900/60 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Unfiled
              </button>
            </div>
          )}

          <div className="max-h-52 overflow-y-auto flex flex-col gap-2 pr-0.5">
            {loadingData && assignableEntities.length === 0 ? (
              <div className="rev-inset p-3 text-xs text-zinc-400 text-center">
                Loading party roster...
              </div>
            ) : partyCharacters.length === 0 &&
              equippedConstructs.length === 0 &&
              partyNpcs.length === 0 &&
              (!isPartyLeader || filteredAccountTemplates.length === 0) ? (
              <div className="rev-inset p-3 text-xs text-zinc-400 text-center flex flex-col gap-2">
                <span>No matching characters, constructs, or party NPCs found.</span>
                {canCreateNpc && (
                  <button
                    type="button"
                    onClick={() => {
                      if (search.trim()) {
                        setNpcName(search.trim());
                        setNameEditedManually(true);
                      }
                      setActiveTab('create-npc');
                    }}
                    className="rev-btn-secondary px-2.5 py-1 text-[11px] font-bold self-center"
                  >
                    + Create Party NPC{search.trim() ? ` "${search.trim()}"` : ''}
                  </button>
                )}
              </div>
            ) : (
              <>
                {partyCharacters.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    {(equippedConstructs.length > 0 ||
                      (isPartyLeader && (partyNpcs.length > 0 || filteredAccountTemplates.length > 0))) && (
                      <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-400 px-0.5">
                        Party Characters ({partyCharacters.length})
                      </div>
                    )}
                    {partyCharacters.map(renderEntryRow)}
                  </div>
                )}

                {equippedConstructs.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <div className="text-[10px] font-bold uppercase tracking-widest text-cyan-300/90 px-0.5 pt-1">
                      Equipped Constructs ({equippedConstructs.length})
                    </div>
                    {equippedConstructs.map(renderEntryRow)}
                  </div>
                )}

                {isPartyLeader && partyNpcs.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <div className="text-[10px] font-bold uppercase tracking-widest text-amber-300/90 px-0.5 pt-1">
                      Party NPCs ({partyNpcs.length})
                    </div>
                    {partyNpcs.map(renderEntryRow)}
                  </div>
                )}

                {canCreateNpc && filteredAccountTemplates.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between px-0.5 pt-1">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-sky-300/90">
                        Account NPC Templates ({filteredAccountTemplates.length})
                      </span>
                      {onRefreshTemplates && (
                        <button
                          type="button"
                          onClick={() => void handleRefreshTemplatesClick()}
                          disabled={refreshingTemplates}
                          className="text-[10px] font-bold text-zinc-400 hover:text-white disabled:opacity-50"
                        >
                          {refreshingTemplates ? 'Syncing...' : 'Sync'}
                        </button>
                      )}
                    </div>
                    {filteredAccountTemplates.map((tpl) => (
                      <div
                        key={`tpl-${tpl.id}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-zinc-700/70 bg-zinc-900/60 px-2.5 py-1.5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-xs text-stone-100 truncate">
                              {tpl.name}
                            </span>
                            {tpl.folder && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 shrink-0">
                                {tpl.folder}
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-zinc-400 truncate">
                            {tpl.role || tpl.className || 'Template'} · T{tpl.tier ?? 1} · VG{' '}
                            {tpl.stats.vigorMax} / SN {tpl.stats.strainMax}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              applyTemplateSelection(tpl.id);
                              setActiveTab('create-npc');
                            }}
                            className="rev-btn-secondary px-1.5 py-1 text-[10px] font-bold"
                            title="Customize before creating Party NPC"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void assignTemplateImmediately(tpl)}
                            className="rev-btn-primary px-2 py-1 text-[10px] font-bold disabled:opacity-50"
                            title="Create a Party NPC instance from this template and link to token"
                          >
                            + Use
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
          {canCreateNpc && accountNpcSyncError && (
            <div className="sheet-panel-red p-2 text-[10px] flex flex-col gap-1.5" style={{ color: 'var(--rev-accent-text)' }}>
              <div className="flex items-center justify-between gap-2">
                <span>{accountNpcSyncError}</span>
                {missingNpcTable && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(NPC_TABLE_SQL);
                      setCopiedSql(true);
                      window.setTimeout(() => setCopiedSql(false), 1800);
                    }}
                    className="rev-btn-secondary px-2 py-0.5 text-[10px] font-bold shrink-0"
                  >
                    {copiedSql ? 'Copied SQL' : 'Copy SQL'}
                  </button>
                )}
              </div>
            </div>
          )}
          {filteredEntities.length > 0 && (
            <div className="text-[10px] text-zinc-500 px-0.5">
              Tip: Double-click any sheet or NPC to assign it immediately.
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col gap-2 rev-inset p-2.5">
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10px] font-bold uppercase tracking-widest text-amber-300">
                Account NPC Template ({accountNpcTemplates.length})
              </label>
              {onRefreshTemplates && (
                <button
                  type="button"
                  onClick={() => void handleRefreshTemplatesClick()}
                  disabled={refreshingTemplates}
                  className="text-[10px] font-bold text-zinc-400 hover:text-white disabled:opacity-50"
                >
                  {refreshingTemplates ? 'Syncing...' : 'Refresh'}
                </button>
              )}
            </div>
            <select
              value={selectedTemplateId}
              onChange={(e) => applyTemplateSelection(e.target.value)}
              className="rev-input px-2.5 py-1.5 text-xs"
            >
              <option value="">Blank NPC (7 Basic Abilities)</option>
              {accountNpcTemplates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.folder ? `[${tpl.folder}] ` : ''}
                  {tpl.name} · {tpl.role || tpl.className || 'Creature'} (T{tpl.tier ?? 1} · VG{' '}
                  {tpl.stats.vigorMax}/SN {tpl.stats.strainMax})
                </option>
              ))}
            </select>
            {accountNpcSyncError && (
              <div className="sheet-panel-red p-2 text-[10px] flex items-center justify-between gap-2" style={{ color: 'var(--rev-accent-text)' }}>
                <span>{accountNpcSyncError}</span>
                {missingNpcTable && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(NPC_TABLE_SQL);
                      setCopiedSql(true);
                      window.setTimeout(() => setCopiedSql(false), 1800);
                    }}
                    className="rev-btn-secondary px-2 py-0.5 text-[10px] font-bold shrink-0"
                  >
                    {copiedSql ? 'Copied SQL' : 'Copy SQL'}
                  </button>
                )}
              </div>
            )}
            {selectedTemplate && (
              <div className="text-[10px] text-zinc-400">
                Includes {selectedTemplate.abilities.length} template{' '}
                {selectedTemplate.abilities.length === 1 ? 'ability' : 'abilities'} + all 7 Basic
                abilities.
              </div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <div className="col-span-2 flex flex-col gap-0.5">
              <label className="text-[10px] text-zinc-400 font-bold">Instance Name</label>
              <input
                type="text"
                value={npcName}
                onChange={(e) => {
                  setNameEditedManually(true);
                  setNpcName(e.target.value);
                }}
                placeholder="Creature name..."
                className="rev-input px-2 py-1 text-xs"
              />
            </div>
            <div className="flex flex-col gap-0.5">
              <label className="text-[10px] text-zinc-400 font-bold">Tier</label>
              <input
                type="number"
                min={0}
                value={npcTier}
                onChange={(e) => setNpcTier(Math.max(0, Number(e.target.value) || 0))}
                className="rev-input px-2 py-1 text-xs tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            <div className="flex flex-col gap-0.5">
              <label className="text-[10px] text-zinc-400 font-bold">VG Max</label>
              <input
                type="number"
                min={1}
                value={npcVigorMax}
                onChange={(e) => setNpcVigorMax(Math.max(1, Number(e.target.value) || 1))}
                className="rev-input px-1.5 py-1 text-xs tabular-nums"
              />
            </div>
            <div className="flex flex-col gap-0.5">
              <label className="text-[10px] text-zinc-400 font-bold">SN Max</label>
              <input
                type="number"
                min={1}
                value={npcStrainMax}
                onChange={(e) => setNpcStrainMax(Math.max(1, Number(e.target.value) || 1))}
                className="rev-input px-1.5 py-1 text-xs tabular-nums"
              />
            </div>
            <div className="flex flex-col gap-0.5">
              <label className="text-[10px] text-zinc-400 font-bold">AP Max</label>
              <input
                type="number"
                min={0}
                value={npcApMax}
                onChange={(e) => setNpcApMax(Math.max(0, Number(e.target.value) || 0))}
                className="rev-input px-1.5 py-1 text-xs tabular-nums"
              />
            </div>
            <div className="flex flex-col gap-0.5">
              <label className="text-[10px] text-zinc-400 font-bold">EVA</label>
              <input
                type="number"
                value={npcEva}
                onChange={(e) => setNpcEva(Number(e.target.value) || 0)}
                className="rev-input px-1.5 py-1 text-xs tabular-nums"
              />
            </div>
          </div>

          <div className="text-[10px] text-zinc-400">
            Creates an independent NPC instance inside this party&apos;s NPC list and links it to
            this token.
          </div>
        </div>
      )}

      <div className="rev-inset p-2.5 flex flex-col gap-2">
        <label className="flex items-center justify-between text-xs text-zinc-200 cursor-pointer">
          <span>Show Vitals Bars on Token</span>
          <input
            type="checkbox"
            checked={showVitals}
            onChange={(e) => setShowVitals(e.target.checked)}
            className="h-3.5 w-3.5 rounded accent-sky-300"
          />
        </label>

        {showVitals && (
          <>
            <label className="flex items-center justify-between text-xs text-zinc-300 cursor-pointer">
              <span>
                {selectedEntry?.entityKind === 'construct'
                  ? 'Show Action Points (AP) Corner Counter'
                  : 'Show Armour (AP) Corner Counter'}
              </span>
              <input
                type="checkbox"
                checked={showAp}
                onChange={(e) => setShowAp(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-sky-300"
              />
            </label>

            <div className="flex items-center justify-between gap-2 text-xs text-zinc-300">
              <span>Placement</span>
              <div className="inline-flex rounded border border-zinc-700 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setPositionMode('default')}
                  className={`px-2 py-0.5 text-[11px] font-bold ${
                    positionMode === 'default'
                      ? 'bg-sky-900/60 text-sky-200'
                      : 'bg-zinc-900 text-zinc-400'
                  }`}
                >
                  Universal ({universalPosition === 'top' ? 'Top' : 'Bottom'})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPositionMode('override');
                    setPosition('bottom');
                  }}
                  className={`px-2 py-0.5 text-[11px] font-bold border-l border-zinc-700 ${
                    positionMode === 'override' && position === 'bottom'
                      ? 'bg-sky-900/60 text-sky-200'
                      : 'bg-zinc-900 text-zinc-400'
                  }`}
                >
                  Bottom
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPositionMode('override');
                    setPosition('top');
                  }}
                  className={`px-2 py-0.5 text-[11px] font-bold border-l border-zinc-700 ${
                    positionMode === 'override' && position === 'top'
                      ? 'bg-sky-900/60 text-sky-200'
                      : 'bg-zinc-900 text-zinc-400'
                  }`}
                >
                  Top
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={(activeTab === 'assign' && !selectedEntry) || saving}
          className="flex-1 rev-btn-primary py-2 text-xs font-bold disabled:opacity-50"
        >
          {saving
            ? 'Saving...'
            : activeTab === 'create-npc'
              ? 'Create Party NPC & Link Token'
              : existingLink
                ? 'Save Link Settings'
                : 'Assign Sheet'}
        </button>

        {existingLink && onUpdateToken && (
          <button
            type="button"
            onClick={handleUpdateTokenClick}
            disabled={saving}
            className="rev-btn-secondary px-2.5 py-2 text-xs font-bold disabled:opacity-50"
            title="Sync token name & canvas label to linked NPC or character"
          >
            Update Token
          </button>
        )}

        {existingLink && onUnlink && (
          <button
            type="button"
            onClick={handleUnlink}
            disabled={saving}
            className="rev-btn-danger px-3 py-2 text-xs font-bold disabled:opacity-50"
          >
            Unlink
          </button>
        )}
      </div>
    </form>
  );
}
