import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import { supabase } from '../supabase';
import type { Character, CustomNpc } from '../types';
import {
  ALL_FOLDER_FILTER,
  UNFILED_FOLDER_FILTER,
  clearFolderOnItems,
  collectFolders,
  countUnfiledItems,
  filterByFolder,
  normalizeFolderName,
  renameFolderOnItems,
  resolveAvailableFolderSelection,
  type FolderFilter,
} from '../utils/folderOrganizer';
import { normalizeNpc } from '../utils/npcStorage';
import { parseConstructEntityId } from '../utils/constructs';
import {
  FolderBar,
  FolderMoveControl,
  getFolderDragProps,
} from '../components/common/FolderBar';
import { ASSIGN_POPOVER_ID } from './constants';
import { buildPartyLinkUrl } from './partyLink';
import { useObrRealtimeSync } from './useObrRealtimeSync';
import ObrAuthPanel from './components/ObrAuthPanel';
import ObrAssignPanel from './components/ObrAssignPanel';
import ObrVitalBarsPreview from './components/ObrVitalBarsPreview';

const PartyDetail = lazy(() => import('../PartyDetail'));
const CharacterSheet = lazy(() => import('../CharacterSheet'));
const NpcEditorForm = lazy(() => import('../components/npcs/NpcEditorForm'));
const RulesBrowser = lazy(() =>
  import('../components/rules/RulesBrowser').then((m) => ({ default: m.RulesBrowser }))
);

type ObrViewTab = 'tokens' | 'party';
type ObrNpcBrowserTab = 'party' | 'account';
type ObrUrlMode = 'main' | 'assign' | 'context-vitals';

function getObrUrlParams(): { mode: ObrUrlMode; tokenId: string | null } {
  const params = new URLSearchParams(window.location.search);
  const rawMode = params.get('mode');
  const mode: ObrUrlMode =
    rawMode === 'assign'
      ? 'assign'
      : rawMode === 'context-vitals'
        ? 'context-vitals'
        : 'main';
  return {
    mode,
    tokenId: params.get('tokenId'),
  };
}

export default function ObrExtensionApp() {
  const { mode, tokenId: queryTokenId } = useMemo(() => getObrUrlParams(), []);

  useEffect(() => {
    document.documentElement.classList.toggle('obr-context-vitals', mode === 'context-vitals');
    return () => {
      document.documentElement.classList.remove('obr-context-vitals');
    };
  }, [mode]);

  const {
    user,
    username,
    setUsername,
    authLoading,
    obrAvailable,
    obrReady,
    sceneReady,
    sceneTokens,
    linkedTokens,
    selectedToken,
    scenePartyId,
    universalPosition,
    setUniversalVitalsPosition,
    linkedParty,
    isPartyLeader,
    partyLinkError,
    connectPartyByLink,
    disconnectParty,
    userParties,
    assignableEntities,
    cachedEditableIds,
    accountNpcTemplates,
    accountNpcSyncError,
    missingNpcTable,
    refreshAccountNpcTemplates,
    vitalsByCharId,
    loadingData,
    dataError,
    assignTokenToEntity,
    createAndAssignPartyNpc,
    addAccountNpcToParty,
    savePartyNpcDetails,
    saveAccountNpcDetails,
    updateTokenLinkOptions,
    updateTokenFromLink,
    unlinkToken,
    adjustEntityVital,
    forceSyncAll,
  } = useObrRealtimeSync();

  const [activeView, setActiveView] = useState<ObrViewTab>('tokens');
  const [npcBrowserTab, setNpcBrowserTab] = useState<ObrNpcBrowserTab>('party');
  const [npcSearch, setNpcSearch] = useState('');
  const [linkedTokensFolderFilter, setLinkedTokensFolderFilter] =
    useState<FolderFilter>(ALL_FOLDER_FILTER);
  const [partyNpcFolderFilter, setPartyNpcFolderFilter] =
    useState<FolderFilter>(ALL_FOLDER_FILTER);
  const [accountNpcFolderFilter, setAccountNpcFolderFilter] =
    useState<FolderFilter>(ALL_FOLDER_FILTER);
  const [partyNpcExtraFolders, setPartyNpcExtraFolders] = useState<string[]>([]);
  const [accountNpcExtraFolders, setAccountNpcExtraFolders] = useState<string[]>([]);
  const [defaultInstanceExtraFolders, setDefaultInstanceExtraFolders] = useState<string[]>([]);
  const [compactPopover, setCompactPopover] = useState(false);
  const [partyLinkInput, setPartyLinkInput] = useState('');
  const [changingParty, setChangingParty] = useState(false);
  const [connectingParty, setConnectingParty] = useState(false);
  const [editingTokenId, setEditingTokenId] = useState<string | null>(null);
  const [syncingNow, setSyncingNow] = useState(false);
  const [updatingTokenId, setUpdatingTokenId] = useState<string | null>(null);
  const [updatedTokenId, setUpdatedTokenId] = useState<string | null>(null);

  const [editingNpcSheet, setEditingNpcSheet] = useState<{
    source: 'party' | 'account';
    npc: CustomNpc;
  } | null>(null);
  const [savingNpcSheet, setSavingNpcSheet] = useState(false);
  const [savedNpcNotice, setSavedNpcNotice] = useState(false);
  const [addedToPartyNpcId, setAddedToPartyNpcId] = useState<string | null>(null);

  const [inspectingChar, setInspectingChar] = useState<{
    id: string;
    character?: Character;
    returnView: ObrViewTab;
  } | null>(null);
  const [rulesView, setRulesView] = useState<{
    chapterId: string | null;
    sectionId: string | null;
  } | null>(null);

  const entityByIdMap = useMemo(
    () => new Map(assignableEntities.map((e) => [e.id, e])),
    [assignableEntities]
  );

  const partyNpcEntries = useMemo(
    () => assignableEntities.filter((e) => e.entityKind === 'npc' && e.npc),
    [assignableEntities]
  );

  const partyNpcList = useMemo(
    () => partyNpcEntries.map((e) => e.npc!),
    [partyNpcEntries]
  );

  const pcCount = useMemo(
    () => assignableEntities.filter((e) => e.entityKind === 'character').length,
    [assignableEntities]
  );
  const npcCount = partyNpcEntries.length;

  const existingPartyNpcNames = useMemo(
    () => partyNpcEntries.map((e) => e.name),
    [partyNpcEntries]
  );

  const partyNpcFolders = useMemo(
    () => collectFolders(partyNpcList, (npc) => npc.folder, partyNpcExtraFolders),
    [partyNpcList, partyNpcExtraFolders]
  );

  const partyNpcUnfiledCount = useMemo(
    () => countUnfiledItems(partyNpcList, (npc) => npc.folder),
    [partyNpcList]
  );

  const effectivePartyNpcFolder = useMemo(
    () =>
      resolveAvailableFolderSelection(
        partyNpcFolderFilter,
        partyNpcList,
        (npc) => npc.folder,
        partyNpcExtraFolders
      ),
    [partyNpcFolderFilter, partyNpcList, partyNpcExtraFolders]
  );

  const accountNpcFolders = useMemo(
    () => collectFolders(accountNpcTemplates, (tpl) => tpl.folder, accountNpcExtraFolders),
    [accountNpcTemplates, accountNpcExtraFolders]
  );

  const accountNpcUnfiledCount = useMemo(
    () => countUnfiledItems(accountNpcTemplates, (tpl) => tpl.folder),
    [accountNpcTemplates]
  );

  const effectiveAccountNpcFolder = useMemo(
    () =>
      resolveAvailableFolderSelection(
        accountNpcFolderFilter,
        accountNpcTemplates,
        (tpl) => tpl.folder,
        accountNpcExtraFolders
      ),
    [accountNpcFolderFilter, accountNpcTemplates, accountNpcExtraFolders]
  );

  const defaultInstanceFolders = useMemo(() => {
    const names = [
      ...accountNpcTemplates.map((tpl) => tpl.defaultInstanceFolder ?? tpl.folder),
      ...partyNpcList.map((npc) => npc.folder),
      ...defaultInstanceExtraFolders,
    ];
    return collectFolders(names, (name) => name);
  }, [accountNpcTemplates, partyNpcList, defaultInstanceExtraFolders]);

  const linkedTokenFolders = useMemo(
    () =>
      collectFolders(linkedTokens, ({ link }) =>
        link.entityKind === 'npc' ? entityByIdMap.get(link.characterId)?.npc?.folder : undefined
      ),
    [linkedTokens, entityByIdMap]
  );

  const effectiveLinkedTokensFolder = useMemo(
    () =>
      resolveAvailableFolderSelection(
        linkedTokensFolderFilter,
        linkedTokens,
        ({ link }) =>
          link.entityKind === 'npc' ? entityByIdMap.get(link.characterId)?.npc?.folder : undefined
      ),
    [linkedTokensFolderFilter, linkedTokens, entityByIdMap]
  );

  const filteredLinkedTokens = useMemo(
    () =>
      filterByFolder(linkedTokens, effectiveLinkedTokensFolder, ({ link }) =>
        link.entityKind === 'npc' ? entityByIdMap.get(link.characterId)?.npc?.folder : undefined
      ),
    [linkedTokens, effectiveLinkedTokensFolder, entityByIdMap]
  );

  const filteredPartyNpcs = useMemo(() => {
    const byFolder = filterByFolder(
      partyNpcEntries,
      effectivePartyNpcFolder,
      (entry) => entry.npc?.folder
    );
    const q = npcSearch.trim().toLowerCase();
    if (!q) return byFolder;
    return byFolder.filter(
      (entry) =>
        entry.name.toLowerCase().includes(q) ||
        entry.subtitle.toLowerCase().includes(q) ||
        (entry.npc?.folder || '').toLowerCase().includes(q)
    );
  }, [partyNpcEntries, effectivePartyNpcFolder, npcSearch]);

  const filteredAccountTemplates = useMemo(() => {
    const byFolder = filterByFolder(
      accountNpcTemplates,
      effectiveAccountNpcFolder,
      (tpl) => tpl.folder
    );
    const q = npcSearch.trim().toLowerCase();
    if (!q) return byFolder;
    return byFolder.filter(
      (tpl) =>
        tpl.name.toLowerCase().includes(q) ||
        (tpl.role || '').toLowerCase().includes(q) ||
        (tpl.className || '').toLowerCase().includes(q) ||
        (tpl.folder || '').toLowerCase().includes(q) ||
        (tpl.defaultInstanceFolder || '').toLowerCase().includes(q)
    );
  }, [accountNpcTemplates, effectiveAccountNpcFolder, npcSearch]);

  async function handleUpdateTokenName(tokenId: string) {
    if (updatingTokenId) return;
    setUpdatingTokenId(tokenId);
    try {
      await updateTokenFromLink(tokenId);
      setUpdatedTokenId(tokenId);
      window.setTimeout(() => {
        setUpdatedTokenId((prev) => (prev === tokenId ? null : prev));
      }, 1400);
    } finally {
      setUpdatingTokenId(null);
    }
  }

  async function handleSaveEditingNpc(nextOverride?: CustomNpc) {
    if (!editingNpcSheet || savingNpcSheet) return;
    const target = normalizeNpc(nextOverride || editingNpcSheet.npc);
    setSavingNpcSheet(true);
    try {
      const saved =
        editingNpcSheet.source === 'party'
          ? await savePartyNpcDetails(target)
          : await saveAccountNpcDetails(target);
      if (saved) {
        setEditingNpcSheet((prev) => (prev ? { ...prev, npc: saved } : null));
        setSavedNpcNotice(true);
        window.setTimeout(() => setSavedNpcNotice(false), 1400);
      }
    } finally {
      setSavingNpcSheet(false);
    }
  }

  function handleUpdateEditingNpc(
    updater: (prev: CustomNpc) => CustomNpc,
    immediateSave = false
  ) {
    setEditingNpcSheet((prev) => {
      if (!prev) return null;
      const nextNpc = updater(prev.npc);
      if (immediateSave) {
        void (prev.source === 'party'
          ? savePartyNpcDetails(nextNpc)
          : saveAccountNpcDetails(nextNpc));
      }
      return { ...prev, npc: nextNpc };
    });
  }

  async function handleAddTemplateToParty(template: CustomNpc) {
    if (!isPartyLeader || savingNpcSheet) return;
    setSavingNpcSheet(true);
    try {
      const created = await addAccountNpcToParty(template);
      if (created) {
        setAddedToPartyNpcId(template.id);
        window.setTimeout(() => {
          setAddedToPartyNpcId((prev) => (prev === template.id ? null : prev));
        }, 1600);
      }
    } finally {
      setSavingNpcSheet(false);
    }
  }

  function handleCreatePartyNpcFolder(name: string) {
    const normalized = normalizeFolderName(name);
    if (!normalized) return;
    setPartyNpcExtraFolders((prev) =>
      prev.some((f) => f.toLowerCase() === normalized.toLowerCase()) ? prev : [...prev, normalized]
    );
  }

  function handleCreateAccountNpcFolder(name: string) {
    const normalized = normalizeFolderName(name);
    if (!normalized) return;
    setAccountNpcExtraFolders((prev) =>
      prev.some((f) => f.toLowerCase() === normalized.toLowerCase()) ? prev : [...prev, normalized]
    );
  }

  function handleCreateDefaultInstanceFolder(name: string) {
    const normalized = normalizeFolderName(name);
    if (!normalized) return;
    setDefaultInstanceExtraFolders((prev) =>
      prev.some((f) => f.toLowerCase() === normalized.toLowerCase()) ? prev : [...prev, normalized]
    );
  }

  async function handleMovePartyNpcToFolder(npcId: string, folder: string | undefined) {
    const target = partyNpcList.find((npc) => npc.id === npcId);
    if (!target) return;
    const normalized = normalizeFolderName(folder);
    if (normalizeFolderName(target.folder) === normalized) return;
    await savePartyNpcDetails({ ...target, folder: normalized });
  }

  async function handleMoveAccountNpcToFolder(npcId: string, folder: string | undefined) {
    const target = accountNpcTemplates.find((tpl) => tpl.id === npcId);
    if (!target) return;
    const normalized = normalizeFolderName(folder);
    if (normalizeFolderName(target.folder) === normalized) return;
    await saveAccountNpcDetails({ ...target, folder: normalized });
  }

  async function handleRenamePartyNpcFolder(oldName: string, newName: string) {
    const { changedItems, resolvedName } = renameFolderOnItems(
      partyNpcList,
      oldName,
      newName,
      (npc) => npc.folder,
      (npc, folder) => ({ ...npc, folder })
    );
    if (resolvedName) {
      setPartyNpcExtraFolders((prev) =>
        prev.map((f) => (f.toLowerCase() === oldName.toLowerCase() ? resolvedName : f))
      );
      setPartyNpcFolderFilter(resolvedName);
    }
    await Promise.all(changedItems.map((npc) => savePartyNpcDetails(npc)));
  }

  async function handleDeletePartyNpcFolder(name: string) {
    const { changedItems } = clearFolderOnItems(
      partyNpcList,
      name,
      (npc) => npc.folder,
      (npc, folder) => ({ ...npc, folder })
    );
    setPartyNpcExtraFolders((prev) =>
      prev.filter((f) => f.toLowerCase() !== name.toLowerCase())
    );
    setPartyNpcFolderFilter(ALL_FOLDER_FILTER);
    await Promise.all(changedItems.map((npc) => savePartyNpcDetails(npc)));
  }

  async function handleRenameAccountNpcFolder(oldName: string, newName: string) {
    const { changedItems, resolvedName } = renameFolderOnItems(
      accountNpcTemplates,
      oldName,
      newName,
      (tpl) => tpl.folder,
      (tpl, folder) => ({ ...tpl, folder })
    );
    if (resolvedName) {
      setAccountNpcExtraFolders((prev) =>
        prev.map((f) => (f.toLowerCase() === oldName.toLowerCase() ? resolvedName : f))
      );
      setAccountNpcFolderFilter(resolvedName);
    }
    await Promise.all(changedItems.map((tpl) => saveAccountNpcDetails(tpl)));
  }

  async function handleDeleteAccountNpcFolder(name: string) {
    const { changedItems } = clearFolderOnItems(
      accountNpcTemplates,
      name,
      (tpl) => tpl.folder,
      (tpl, folder) => ({ ...tpl, folder })
    );
    setAccountNpcExtraFolders((prev) =>
      prev.filter((f) => f.toLowerCase() !== name.toLowerCase())
    );
    setAccountNpcFolderFilter(ALL_FOLDER_FILTER);
    await Promise.all(changedItems.map((tpl) => saveAccountNpcDetails(tpl)));
  }

  useEffect(() => {
    if (mode !== 'main' || !obrAvailable || !obrReady) return;
    const width = compactPopover ? 440 : 960;
    const height = compactPopover ? 680 : 740;
    void OBR.action.setWidth(width).catch(() => {});
    void OBR.action.setHeight(height).catch(() => {});
  }, [compactPopover, mode, obrAvailable, obrReady]);

  async function handleSignOut() {
    await supabase.auth.signOut();
  }

  async function handleRefresh() {
    setSyncingNow(true);
    try {
      await forceSyncAll();
    } finally {
      setSyncingNow(false);
    }
  }

  async function handleConnectPartySubmit(e: React.FormEvent) {
    e.preventDefault();
    if (connectingParty) return;
    setConnectingParty(true);
    try {
      const ok = await connectPartyByLink(partyLinkInput);
      if (ok) {
        setPartyLinkInput('');
        setChangingParty(false);
      }
    } finally {
      setConnectingParty(false);
    }
  }

  async function handleQuickSelectParty(partyId: string) {
    if (connectingParty) return;
    setConnectingParty(true);
    try {
      const ok = await connectPartyByLink(partyId);
      if (ok) {
        setPartyLinkInput('');
        setChangingParty(false);
        setInspectingChar(null);
        setEditingNpcSheet(null);
        setRulesView(null);
      }
    } finally {
      setConnectingParty(false);
    }
  }

  const renderPartyConnectCard = (compact = false) => (
    <section className="sheet-panel p-4 flex flex-col gap-3 max-w-2xl mx-auto w-full">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-widest text-sky-300">
            {linkedParty ? 'Switch Scene Party' : 'Connect Party'}
          </div>
          <h2 className="font-cinzel font-bold text-base text-stone-100 mt-0.5">
            Link This Scene to a Reverie Party
          </h2>
          {!compact && (
            <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
              Paste a Reverie Party Link (or click a party below) to sync party characters, Combat
              Tracker, Party Chat, Calendar
              {userParties.some((p) => p.owner_id === user?.id) ? ', and leader-only NPC Storage' : ''}{' '}
              inside Owlbear Rodeo.
            </p>
          )}
        </div>

        {changingParty && linkedParty && (
          <button
            type="button"
            onClick={() => setChangingParty(false)}
            className="rev-btn-secondary px-2.5 py-1 text-xs font-bold shrink-0"
          >
            Cancel
          </button>
        )}
      </div>

      {partyLinkError && (
        <div
          className="sheet-panel-red p-2.5 text-xs"
          style={{ color: 'var(--rev-accent-text)' }}
        >
          {partyLinkError}
        </div>
      )}

      <form onSubmit={handleConnectPartySubmit} className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={partyLinkInput}
          onChange={(e) => setPartyLinkInput(e.target.value)}
          placeholder="https://.../?tab=parties&party=..."
          className="rev-input px-3 py-2 text-xs flex-1"
          autoFocus
        />
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="submit"
            disabled={!partyLinkInput.trim() || connectingParty}
            className="rev-btn-primary px-4 py-2 text-xs font-bold disabled:opacity-50"
          >
            {connectingParty ? 'Connecting...' : 'Connect Party Link'}
          </button>
          {scenePartyId && (
            <button
              type="button"
              onClick={() => {
                void disconnectParty();
                setChangingParty(false);
              }}
              className="rev-btn-secondary px-3 py-2 text-xs font-bold"
            >
              Clear
            </button>
          )}
        </div>
      </form>

      {userParties.length > 0 && (
        <div className="flex flex-col gap-1.5 pt-2 border-t rev-divider-subtle">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">
            Your Parties
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pr-0.5">
            {userParties.map((p) => {
              const isLeader = p.owner_id === user?.id;
              const isCurrent = p.id === scenePartyId;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={connectingParty}
                  onClick={() => void handleQuickSelectParty(p.id)}
                  className={`text-left px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 transition-colors ${
                    isCurrent
                      ? 'border-sky-300/60 bg-sky-950/35 text-white'
                      : 'border-zinc-700/70 bg-zinc-900/60 text-zinc-200 hover:border-zinc-500'
                  }`}
                >
                  <span className="font-semibold truncate">{p.name}</span>
                  <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 shrink-0">
                    {isLeader ? 'Leader' : 'Member'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );

  if (authLoading) {
    return (
      <div className="min-h-screen rev-canvas flex items-center justify-center p-3 text-xs text-zinc-400">
        Connecting to Reverie Companion...
      </div>
    );
  }

  if (!user) {
    if (mode === 'context-vitals') {
      return (
        <div className="min-h-screen rev-canvas p-2.5 flex items-center justify-center text-center text-xs text-zinc-300">
          Open the Reverie extension panel and sign in to view or edit token vitals.
        </div>
      );
    }
    return (
      <div className="min-h-screen rev-canvas">
        <ObrAuthPanel />
      </div>
    );
  }

  const needsPartyGate = !scenePartyId || (!loadingData && !linkedParty);

  // Right-click context menu embedded vitals panel for individual linked tokens
  if (mode === 'context-vitals') {
    const contextToken = queryTokenId
      ? sceneTokens.find((t) => t.id === queryTokenId) ?? null
      : selectedToken;
    const link = contextToken?.link ?? null;

    if (!obrReady || !sceneReady || (!contextToken && sceneTokens.length === 0)) {
      return <div className="w-full h-screen overflow-hidden rev-canvas" />;
    }

    if (needsPartyGate) {
      return (
        <div className="w-full h-screen overflow-hidden rev-canvas px-3 py-2 flex items-center justify-center text-center text-xs text-zinc-300">
          Open the Reverie extension panel to connect this scene to your party.
        </div>
      );
    }

    if (!contextToken || !link) {
      return (
        <div className="w-full h-screen overflow-hidden rev-canvas px-3 py-2 flex items-center justify-center text-center text-xs text-zinc-400">
          Select a single linked token to edit vitals.
        </div>
      );
    }

    const isNpcLink = link.entityKind === 'npc';
    const isConstructLink = link.entityKind === 'construct';
    const entry = entityByIdMap.get(link.characterId);
    const snapshot = vitalsByCharId.get(link.characterId);
    const canViewDetails = !isNpcLink || isPartyLeader;
    const canEdit =
      Boolean(entry ? entry.canEdit : cachedEditableIds.has(link.characterId)) &&
      (!isNpcLink || isPartyLeader);

    return (
      <div className="w-full h-screen overflow-hidden rev-canvas px-3 py-2 flex flex-col justify-center gap-2 font-sans text-stone-100">
        <div className="flex items-center justify-between gap-2 border-b rev-divider pb-1.5">
          <span className="font-cinzel font-bold text-xs text-stone-100 truncate min-w-0">
            {snapshot?.name || link.characterName}
          </span>
          <span
            className={`text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0 ${
              isNpcLink
                ? 'bg-amber-950/70 text-amber-300 border border-amber-500/30'
                : isConstructLink
                  ? 'bg-cyan-950/70 text-cyan-300 border border-cyan-500/30'
                  : 'bg-zinc-800 text-zinc-300'
            }`}
          >
            {isNpcLink ? 'NPC' : isConstructLink ? 'Construct' : 'PC'}
          </span>
        </div>

        {!canViewDetails ? (
          <div className="text-xs text-zinc-400 py-1">
            Party NPC vitals are only visible to the party leader.
          </div>
        ) : snapshot ? (
          <ObrVitalBarsPreview
            compact
            hideDp
            snapshot={snapshot}
            showAp={link.showAp || isConstructLink || snapshot.apMax > 0 || snapshot.ap > 0}
            canEdit={canEdit}
            onAdjust={(key, delta) =>
              void adjustEntityVital(link.characterId, link.entityKind, key, delta)
            }
          />
        ) : loadingData ? (
          <div className="h-20" />
        ) : (
          <div className="text-xs text-zinc-400 py-1">
            {isNpcLink
              ? 'NPC not found in party NPC Storage.'
              : isConstructLink
                ? 'Equipped construct not found in this party.'
                : 'Character not found in this party.'}
          </div>
        )}
      </div>
    );
  }

  // Context-menu popover mode: assign party sheet/NPC to a specific token ID
  if (mode === 'assign' && queryTokenId) {
    const targetToken = sceneTokens.find((t) => t.id === queryTokenId);

    return (
      <div className="min-h-screen rev-canvas p-3">
        {needsPartyGate ? (
          <div className="flex flex-col gap-2">
            {renderPartyConnectCard(true)}
            <button
              type="button"
              onClick={() => OBR.popover.close(ASSIGN_POPOVER_ID)}
              className="rev-btn-secondary py-1.5 px-3 text-xs font-bold self-end"
            >
              Close
            </button>
          </div>
        ) : !targetToken ? (
          <div className="sheet-panel p-4 text-xs text-zinc-300 flex flex-col gap-3">
            <span>Waiting for Owlbear scene token data...</span>
            <button
              type="button"
              onClick={() => OBR.popover.close(ASSIGN_POPOVER_ID)}
              className="rev-btn-secondary py-1.5 px-3 text-xs font-bold self-end"
            >
              Close
            </button>
          </div>
        ) : (
          <div className="sheet-panel p-3.5">
            <ObrAssignPanel
              key={targetToken.id}
              tokenName={targetToken.name}
              defaultName={targetToken.name}
              existingLink={targetToken.link}
              universalPosition={universalPosition}
              assignableEntities={assignableEntities}
              accountNpcTemplates={accountNpcTemplates}
              accountNpcSyncError={accountNpcSyncError}
              missingNpcTable={missingNpcTable}
              onRefreshTemplates={refreshAccountNpcTemplates}
              existingPartyNpcNames={existingPartyNpcNames}
              isPartyLeader={isPartyLeader}
              loadingData={loadingData}
              onAssign={async (entry, options) => {
                await assignTokenToEntity(targetToken.id, entry, options);
                await OBR.popover.close(ASSIGN_POPOVER_ID);
              }}
              onCreateAndAssignNpc={async (template, overrides, linkOptions) => {
                await createAndAssignPartyNpc(targetToken.id, template, overrides, linkOptions);
                await OBR.popover.close(ASSIGN_POPOVER_ID);
              }}
              onUpdateToken={
                targetToken.link
                  ? async () => {
                      await handleUpdateTokenName(targetToken.id);
                    }
                  : undefined
              }
              onUnlink={
                targetToken.link
                  ? async () => {
                      await unlinkToken(targetToken.id);
                      await OBR.popover.close(ASSIGN_POPOVER_ID);
                    }
                  : undefined
              }
              onCancel={() => OBR.popover.close(ASSIGN_POPOVER_ID)}
            />
          </div>
        )}
      </div>
    );
  }

  const editingToken = editingTokenId
    ? sceneTokens.find((t) => t.id === editingTokenId) ?? null
    : null;

  const displayUsername = username || user.email?.split('@')[0] || 'Adventurer';

  return (
    <div className="min-h-screen rev-canvas flex flex-col font-sans text-stone-100">
      {/* Sticky Navigation Header */}
      <header className="rev-header-bar px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 sticky top-0 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="font-spectral font-bold text-sm uppercase tracking-[0.2em] text-stone-100 truncate">
                Reverie
              </h1>
              {linkedParty && (
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-900/80 border border-zinc-700/80 text-[10px] font-semibold text-sky-200 max-w-[180px] truncate">
                  {linkedParty.name}
                </span>
              )}
            </div>
            <div className="text-[10px] text-zinc-400 truncate">
              {displayUsername} ({user.email})
            </div>
          </div>

          {/* Primary VTT View Tabs */}
          <nav
            aria-label="VTT workspace tabs"
            className="flex items-center gap-1 bg-zinc-950/60 border border-zinc-800 rounded-lg p-0.5"
          >
            <button
              type="button"
              onClick={() => {
                setInspectingChar(null);
                setEditingNpcSheet(null);
                setRulesView(null);
                setActiveView('tokens');
              }}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                activeView === 'tokens' && !inspectingChar && !editingNpcSheet && !rulesView
                  ? 'rev-btn-primary shadow-sm'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              VTT Tokens ({linkedTokens.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setInspectingChar(null);
                setEditingNpcSheet(null);
                setRulesView(null);
                setActiveView('party');
              }}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                activeView === 'party' && !inspectingChar && !editingNpcSheet && !rulesView
                  ? 'rev-btn-primary shadow-sm'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              Party Workspace
            </button>
          </nav>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {obrAvailable && (
            <button
              type="button"
              onClick={() => setCompactPopover((prev) => !prev)}
              className="rev-btn-secondary px-2 py-1 text-[11px] font-bold"
              title={compactPopover ? 'Expand extension window' : 'Compact extension window'}
            >
              {compactPopover ? 'Expand' : 'Compact'}
            </button>
          )}
          <button
            type="button"
            onClick={handleRefresh}
            disabled={syncingNow || loadingData}
            className="rev-btn-secondary px-2 py-1 text-[11px] font-bold disabled:opacity-50"
            title="Refresh party roster and sync canvas bars"
          >
            {syncingNow || loadingData ? 'Syncing...' : 'Sync'}
          </button>
          <button
            type="button"
            onClick={handleSignOut}
            className="rev-btn-secondary px-2 py-1 text-[11px] font-bold"
          >
            Sign Out
          </button>
        </div>
      </header>

      <main className="p-3 sm:p-4 flex flex-col gap-3 flex-1 w-full max-w-7xl mx-auto">
        {!obrAvailable &&
          activeView === 'tokens' &&
          !inspectingChar &&
          !editingNpcSheet &&
          !rulesView && (
            <div className="sheet-panel p-3 text-xs text-zinc-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <span className="font-bold text-sky-200">Standalone Extension Preview:</span>{' '}
                <span className="text-zinc-400">Add custom extension manifest</span>{' '}
                <code className="px-1.5 py-0.5 rounded bg-zinc-900 text-sky-200">
                  {`${window.location.origin}/obr-manifest.json`}
                </code>
              </div>
            </div>
          )}

        {obrAvailable && (!obrReady || !sceneReady) && activeView === 'tokens' && (
          <div className="sheet-panel p-3 text-xs text-zinc-300">
            {!obrReady
              ? 'Initializing Owlbear Rodeo bridge...'
              : 'Open a scene in Owlbear Rodeo to link tokens and render inside-token vitals.'}
          </div>
        )}

        {dataError && (
          <div
            className="sheet-panel-red p-2.5 text-xs"
            style={{ color: 'var(--rev-accent-text)' }}
          >
            {dataError}
          </div>
        )}

        {/* Inline Rules View (triggered from an embedded Character Sheet) */}
        {rulesView && (
          <section className="flex flex-col gap-3">
            <div className="sheet-panel px-3 py-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setRulesView(null)}
                className="rev-btn-secondary px-2.5 py-1 text-xs font-bold"
              >
                ← Back
              </button>
              <span className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                Reverie Rules Reference
              </span>
            </div>
            <Suspense
              fallback={
                <div className="sheet-panel p-8 text-center text-xs text-zinc-400">
                  Loading rulebook...
                </div>
              }
            >
              <RulesBrowser
                initialChapterId={rulesView.chapterId}
                initialSectionId={rulesView.sectionId}
                onLocationChange={(chapterId, sectionId) =>
                  setRulesView({ chapterId, sectionId })
                }
              />
            </Suspense>
          </section>
        )}

        {/* Inline Character Sheet View (opened from Party Workspace or VTT Tokens) */}
        {!rulesView && inspectingChar && (
          <section className="flex flex-col gap-2">
            <div className="sheet-panel px-3 py-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const backTo = inspectingChar.returnView;
                  setInspectingChar(null);
                  setActiveView(backTo);
                  void forceSyncAll();
                }}
                className="rev-btn-secondary px-2.5 py-1 text-xs font-bold"
              >
                ← Back to {inspectingChar.returnView === 'party' ? 'Party Workspace' : 'VTT Tokens'}
              </button>
              <a
                href={`/?character=${encodeURIComponent(inspectingChar.id)}${linkedParty ? `&party=${encodeURIComponent(linkedParty.id)}` : ''}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-bold text-sky-300 hover:underline"
              >
                Open in Browser Tab ↗
              </a>
            </div>
            <Suspense
              fallback={
                <div className="sheet-panel p-10 text-center text-xs text-zinc-400">
                  Loading character sheet...
                </div>
              }
            >
              <CharacterSheet
                id={inspectingChar.id}
                currentUserId={user.id}
                currentUserEmail={user.email || ''}
                currentUsername={displayUsername}
                onUsernameUpdated={setUsername}
                partyId={linkedParty?.id}
                readOnly={false}
                initialCharacter={inspectingChar.character}
                onBack={() => {
                  const backTo = inspectingChar.returnView;
                  setInspectingChar(null);
                  setActiveView(backTo);
                  void forceSyncAll();
                }}
                onNavigateToRules={(chapterId, sectionId) => {
                  setRulesView({ chapterId, sectionId });
                }}
              />
            </Suspense>
          </section>
        )}

        {/* Inline Full NPC Sheet Editor (opened directly inside VTT Tokens) */}
        {!rulesView && !inspectingChar && editingNpcSheet && activeView === 'tokens' && (
          <section className="flex flex-col gap-2">
            <div className="sheet-panel px-3 py-2 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingNpcSheet(null);
                  void forceSyncAll();
                }}
                className="rev-btn-secondary px-2.5 py-1 text-xs font-bold"
              >
                ← Back to VTT Tokens
              </button>
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                {editingNpcSheet.source === 'party'
                  ? 'Editing Party NPC'
                  : 'Editing Personal Account NPC'}
              </span>
            </div>
            <Suspense
              fallback={
                <div className="sheet-panel p-10 text-center text-xs text-zinc-400">
                  Loading NPC sheet...
                </div>
              }
            >
              <NpcEditorForm
                key={editingNpcSheet.npc.id}
                npc={editingNpcSheet.npc}
                onUpdate={handleUpdateEditingNpc}
                onSave={(draft) => void handleSaveEditingNpc(draft)}
                savedNotice={savedNpcNotice}
                saving={savingNpcSheet}
                folders={
                  editingNpcSheet.source === 'party' ? partyNpcFolders : accountNpcFolders
                }
                onCreateFolder={
                  editingNpcSheet.source === 'party'
                    ? handleCreatePartyNpcFolder
                    : handleCreateAccountNpcFolder
                }
                showDefaultInstanceFolder={editingNpcSheet.source === 'account'}
                defaultInstanceFolders={defaultInstanceFolders}
                onCreateDefaultInstanceFolder={handleCreateDefaultInstanceFolder}
                headerEyebrow={
                  editingNpcSheet.source === 'party' ? 'Party NPC Sheet' : 'Account NPC Template'
                }
                saveLabel={
                  editingNpcSheet.source === 'party' ? 'Save Party NPC' : 'Save Account NPC'
                }
                extraHeaderActions={
                  editingNpcSheet.source === 'account' && isPartyLeader ? (
                    <button
                      type="button"
                      disabled={savingNpcSheet}
                      onClick={() => void handleAddTemplateToParty(editingNpcSheet.npc)}
                      className="rev-btn-secondary px-3 py-2 text-xs font-bold disabled:opacity-50"
                    >
                      {addedToPartyNpcId === editingNpcSheet.npc.id
                        ? 'Added to Party NPCs'
                        : '+ Add to Party NPCs'}
                    </button>
                  ) : null
                }
              />
            </Suspense>
          </section>
        )}

        {/* Connected Party Detail Workspace (kept mounted when a party is linked for instant combat/chat/NPC sync) */}
        {!needsPartyGate && linkedParty && (
          <div
            className={
              !rulesView && !inspectingChar && !editingNpcSheet && activeView === 'party'
                ? 'block'
                : 'hidden'
            }
          >
            <Suspense
              fallback={
                <div className="sheet-panel p-10 text-center text-xs text-zinc-400">
                  Loading party workspace...
                </div>
              }
            >
              <PartyDetail
                partyId={linkedParty.id}
                userId={user.id}
                userUsername={displayUsername}
                active={!rulesView && !inspectingChar && !editingNpcSheet && activeView === 'party'}
                onBack={() => setActiveView('tokens')}
                onInspectCharacter={(char) => {
                  setInspectingChar({
                    id: char.id,
                    character: char,
                    returnView: 'party',
                  });
                }}
              />
            </Suspense>
          </div>
        )}

        {/* Party Link Gate if no party linked */}
        {!rulesView &&
          !inspectingChar &&
          !editingNpcSheet &&
          (needsPartyGate || changingParty) &&
          renderPartyConnectCard(false)}

        {/* VTT Tokens View */}
        {!rulesView &&
          !inspectingChar &&
          !editingNpcSheet &&
          activeView === 'tokens' &&
          !needsPartyGate &&
          !changingParty && (
            <div className="flex flex-col gap-3">
              {linkedParty && (
                <section className="sheet-panel p-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">
                        Connected Party
                      </span>
                      <span
                        className={`text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded font-bold ${
                          isPartyLeader
                            ? 'bg-amber-950/70 text-amber-300 border border-amber-500/30'
                            : 'bg-zinc-800 text-zinc-300'
                        }`}
                      >
                        {isPartyLeader ? 'Leader · NPC Storage Active' : 'Member'}
                      </span>
                    </div>
                    <div className="font-cinzel font-bold text-sm text-stone-100 truncate mt-0.5">
                      {linkedParty.name}
                    </div>
                    <div className="text-[10px] text-zinc-400 mt-0.5">
                      {pcCount} Party {pcCount === 1 ? 'Character' : 'Characters'}
                      {isPartyLeader ? ` · ${npcCount} Stored ${npcCount === 1 ? 'NPC' : 'NPCs'}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <div
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-zinc-700/80 bg-zinc-950/60"
                      title="Default vitals bar placement on all tokens unless overridden on a specific token"
                    >
                      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                        Bars Position
                      </span>
                      <div className="inline-flex rounded border border-zinc-700 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => void setUniversalVitalsPosition('bottom')}
                          className={`px-2 py-0.5 text-[10px] font-bold ${
                            universalPosition === 'bottom'
                              ? 'bg-sky-900/60 text-sky-200'
                              : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          Bottom
                        </button>
                        <button
                          type="button"
                          onClick={() => void setUniversalVitalsPosition('top')}
                          className={`px-2 py-0.5 text-[10px] font-bold border-l border-zinc-700 ${
                            universalPosition === 'top'
                              ? 'bg-sky-900/60 text-sky-200'
                              : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          Top
                        </button>
                      </div>
                    </div>

                    <a
                      href={buildPartyLinkUrl(window.location.origin, linkedParty.id)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rev-btn-secondary px-2 py-1 text-[11px] font-bold"
                    >
                      Browser Tab ↗
                    </a>
                    <button
                      type="button"
                      onClick={() => setChangingParty(true)}
                      className="rev-btn-secondary px-2 py-1 text-[11px] font-bold"
                    >
                      Change Party
                    </button>
                  </div>
                </section>
              )}

              {/* Inline Assign Card when configuring a linked token */}
              {editingToken && (
                <section className="sheet-panel p-3 border-sky-300/40 max-w-xl w-full">
                  <ObrAssignPanel
                    key={editingToken.id}
                    tokenName={editingToken.name}
                    defaultName={editingToken.name}
                    existingLink={editingToken.link}
                    universalPosition={universalPosition}
                    assignableEntities={assignableEntities}
                    accountNpcTemplates={accountNpcTemplates}
                    accountNpcSyncError={accountNpcSyncError}
                    missingNpcTable={missingNpcTable}
                    onRefreshTemplates={refreshAccountNpcTemplates}
                    existingPartyNpcNames={existingPartyNpcNames}
                    isPartyLeader={isPartyLeader}
                    loadingData={loadingData}
                    onAssign={async (entry, options) => {
                      await assignTokenToEntity(editingToken.id, entry, options);
                      setEditingTokenId(null);
                    }}
                    onCreateAndAssignNpc={async (template, overrides, linkOptions) => {
                      await createAndAssignPartyNpc(editingToken.id, template, overrides, linkOptions);
                      setEditingTokenId(null);
                    }}
                    onUpdateToken={
                      editingToken.link
                        ? async () => {
                            await handleUpdateTokenName(editingToken.id);
                          }
                        : undefined
                    }
                    onUnlink={
                      editingToken.link
                        ? async () => {
                            await unlinkToken(editingToken.id);
                            setEditingTokenId(null);
                          }
                        : undefined
                    }
                    onCancel={() => setEditingTokenId(null)}
                  />
                </section>
              )}

              {/* Direct Quick-Assign when an unlinked token is selected on the map */}
              {!editingToken && selectedToken && !selectedToken.link && (
                <section className="sheet-panel p-3.5 border-sky-300/40 max-w-xl w-full">
                  <ObrAssignPanel
                    key={selectedToken.id}
                    tokenName={selectedToken.name}
                    defaultName={selectedToken.name}
                    existingLink={null}
                    universalPosition={universalPosition}
                    assignableEntities={assignableEntities}
                    accountNpcTemplates={accountNpcTemplates}
                    accountNpcSyncError={accountNpcSyncError}
                    missingNpcTable={missingNpcTable}
                    onRefreshTemplates={refreshAccountNpcTemplates}
                    existingPartyNpcNames={existingPartyNpcNames}
                    isPartyLeader={isPartyLeader}
                    loadingData={loadingData}
                    onAssign={async (entry, options) => {
                      await assignTokenToEntity(selectedToken.id, entry, options);
                    }}
                    onCreateAndAssignNpc={async (template, overrides, linkOptions) => {
                      await createAndAssignPartyNpc(
                        selectedToken.id,
                        template,
                        overrides,
                        linkOptions
                      );
                    }}
                  />
                </section>
              )}

              {!editingToken && selectedToken && selectedToken.link && (
                <section className="sheet-panel p-3 flex items-center justify-between gap-2 border-sky-300/40">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-widest text-sky-300">
                      Selected Token
                    </div>
                    <div className="text-xs font-bold text-stone-100 truncate">
                      {selectedToken.name}
                    </div>
                    <div className="text-[10px] text-zinc-400 truncate">
                      Linked to {selectedToken.link.characterName}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleUpdateTokenName(selectedToken.id)}
                      disabled={updatingTokenId === selectedToken.id}
                      className="rev-btn-secondary px-2.5 py-1.5 text-[11px] font-bold disabled:opacity-50"
                      title="Set token name and label in scene to match linked sheet/NPC"
                    >
                      {updatingTokenId === selectedToken.id
                        ? 'Updating...'
                        : updatedTokenId === selectedToken.id
                          ? 'Updated'
                          : 'Update Token'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingTokenId(selectedToken.id)}
                      className="rev-btn-primary px-2.5 py-1.5 text-[11px] font-bold shrink-0"
                    >
                      Configure
                    </button>
                  </div>
                </section>
              )}

              {/* Linked Scene Tokens + Live Vitals Breakdown */}
              <section className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between px-0.5 gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-cinzel font-bold text-xs uppercase tracking-wider text-zinc-300">
                      Linked Tokens ({filteredLinkedTokens.length}
                      {effectiveLinkedTokensFolder !== ALL_FOLDER_FILTER
                        ? `/${linkedTokens.length}`
                        : ''}
                      )
                    </h2>
                    {linkedTokenFolders.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setLinkedTokensFolderFilter(ALL_FOLDER_FILTER)}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors ${
                            effectiveLinkedTokensFolder === ALL_FOLDER_FILTER
                              ? 'border-sky-300/60 bg-sky-950/50 text-sky-200'
                              : 'border-zinc-700/80 bg-zinc-900/60 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          All
                        </button>
                        {linkedTokenFolders.map((folder) => {
                          const active =
                            effectiveLinkedTokensFolder.toLowerCase() ===
                            folder.name.toLowerCase();
                          return (
                            <button
                              key={folder.name}
                              type="button"
                              onClick={() => setLinkedTokensFolderFilter(folder.name)}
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
                          onClick={() => setLinkedTokensFolderFilter(UNFILED_FOLDER_FILTER)}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors ${
                            effectiveLinkedTokensFolder === UNFILED_FOLDER_FILTER
                              ? 'border-sky-300/60 bg-sky-950/50 text-sky-200'
                              : 'border-zinc-700/80 bg-zinc-900/60 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          Unfiled
                        </button>
                      </div>
                    )}
                  </div>
                  {sceneReady && sceneTokens.length > 0 && (
                    <span className="text-[10px] text-zinc-500">
                      Right-click any linked token on map to edit vitals or assign sheets
                    </span>
                  )}
                </div>

                {linkedTokens.length === 0 ? (
                  <div className="sheet-panel p-5 text-center flex flex-col gap-2">
                    <p className="text-xs text-zinc-300">
                      No tokens are linked to this party in the current scene yet.
                    </p>
                    <p className="text-[11px] text-zinc-400 leading-relaxed">
                      Select a token on the map or right-click a token and choose{' '}
                      <strong className="text-stone-200">Reverie: Assign Sheet</strong> to link a
                      party character
                      {isPartyLeader ? ' or Party NPC' : ''}.
                    </p>
                  </div>
                ) : filteredLinkedTokens.length === 0 ? (
                  <div className="sheet-panel p-4 text-center text-xs text-zinc-400">
                    No linked tokens match the selected folder filter.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {filteredLinkedTokens.map(({ tokenId, tokenName, link }) => {
                      const isNpcLink = link.entityKind === 'npc';
                      const isConstructLink = link.entityKind === 'construct';
                      const ownerCharId = isConstructLink
                        ? link.ownerCharacterId || parseConstructEntityId(link.characterId)?.ownerCharId
                        : link.characterId;
                      const entry = entityByIdMap.get(link.characterId);
                      const snapshot = vitalsByCharId.get(link.characterId);
                      const canViewDetails = !isNpcLink || isPartyLeader;
                      const canEdit = Boolean(entry?.canEdit) && (!isNpcLink || isPartyLeader);
                      const posMode = link.positionMode ?? 'default';

                      return (
                        <div key={tokenId} className="sheet-panel p-3 flex flex-col gap-2.5">
                          <div className="flex items-start justify-between gap-2 border-b rev-divider pb-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-cinzel font-bold text-sm text-stone-100 truncate">
                                  {snapshot?.name || link.characterName}
                                </span>
                                {isNpcLink && (
                                  <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-950/70 text-amber-300 border border-amber-500/30 shrink-0">
                                    Party NPC
                                  </span>
                                )}
                                {isConstructLink && (
                                  <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-cyan-950/70 text-cyan-300 border border-cyan-500/30 shrink-0">
                                    Construct
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-zinc-400 truncate">
                                Token: {tokenName}
                                {entry?.subtitle ? ` · ${entry.subtitle}` : ''}
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                              {canViewDetails && (
                                <button
                                  type="button"
                                  onClick={() => void handleUpdateTokenName(tokenId)}
                                  disabled={updatingTokenId === tokenId}
                                  className="rev-btn-secondary px-1.5 py-1 text-[10px] font-bold disabled:opacity-50"
                                  title="Set token name and label in scene to match linked sheet/NPC"
                                >
                                  {updatingTokenId === tokenId
                                    ? 'Updating...'
                                    : updatedTokenId === tokenId
                                      ? 'Updated'
                                      : 'Update Token'}
                                </button>
                              )}
                              {!isNpcLink ? (
                                ownerCharId ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setInspectingChar({
                                        id: ownerCharId,
                                        character: entry?.character,
                                        returnView: 'tokens',
                                      })
                                    }
                                    className="rev-btn-secondary px-1.5 py-1 text-[10px] font-bold"
                                    title={isConstructLink ? 'Open owner character sheet' : 'Open character sheet inside VTT'}
                                  >
                                    Sheet
                                  </button>
                                ) : null
                              ) : (
                                canViewDetails &&
                                entry?.npc && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEditingNpcSheet({
                                        source: 'party',
                                        npc: normalizeNpc(entry.npc!),
                                      })
                                    }
                                    className="rev-btn-secondary px-1.5 py-1 text-[10px] font-bold"
                                    title="Edit full NPC sheet"
                                  >
                                    NPC Sheet
                                  </button>
                                )
                              )}
                              {canViewDetails && (
                                <button
                                  type="button"
                                  onClick={() => setEditingTokenId(tokenId)}
                                  className="rev-btn-secondary px-1.5 py-1 text-[10px] font-bold"
                                >
                                  Configure
                                </button>
                              )}
                            </div>
                          </div>

                          {!canViewDetails ? (
                            <div className="text-[11px] text-zinc-400">
                              Party NPC details are only visible to the party leader.
                            </div>
                          ) : snapshot ? (
                            <ObrVitalBarsPreview
                              snapshot={snapshot}
                              showAp={link.showAp || isConstructLink}
                              canEdit={canEdit}
                              onAdjust={(key, delta) =>
                                adjustEntityVital(link.characterId, link.entityKind, key, delta)
                              }
                            />
                          ) : (
                            <div className="text-[11px] text-zinc-400">
                              {isNpcLink
                                ? 'NPC not found in this party’s NPC Storage.'
                                : isConstructLink
                                  ? 'Construct is unequipped or unavailable in this party.'
                                  : 'Character not found in this linked party.'}
                            </div>
                          )}

                          {canViewDetails && (
                            <div className="flex items-center justify-between gap-2 pt-1.5 border-t rev-divider-subtle text-[10px] text-zinc-400 flex-wrap">
                              <div className="flex items-center gap-2.5 flex-wrap">
                                <label className="inline-flex items-center gap-1 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={link.showVitals}
                                    onChange={(e) =>
                                      updateTokenLinkOptions(tokenId, { showVitals: e.target.checked })
                                    }
                                    className="h-3 w-3 rounded accent-sky-300"
                                  />
                                  Inside Bars
                                </label>
                                <label className="inline-flex items-center gap-1 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={link.showAp}
                                    onChange={(e) =>
                                      updateTokenLinkOptions(tokenId, { showAp: e.target.checked })
                                    }
                                    className="h-3 w-3 rounded accent-sky-300"
                                  />
                                  AP
                                </label>
                                {link.showVitals && (
                                  <div
                                    className="inline-flex rounded border border-zinc-700 overflow-hidden"
                                    title="Position override for this token"
                                  >
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateTokenLinkOptions(tokenId, { positionMode: 'default' })
                                      }
                                      className={`px-1.5 py-0.5 text-[9px] font-bold ${
                                        posMode === 'default'
                                          ? 'bg-sky-900/60 text-sky-200'
                                          : 'bg-zinc-900 text-zinc-400'
                                      }`}
                                    >
                                      Universal
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateTokenLinkOptions(tokenId, {
                                          positionMode: 'override',
                                          position: 'bottom',
                                        })
                                      }
                                      className={`px-1.5 py-0.5 text-[9px] font-bold border-l border-zinc-700 ${
                                        posMode === 'override' && link.position === 'bottom'
                                          ? 'bg-sky-900/60 text-sky-200'
                                          : 'bg-zinc-900 text-zinc-400'
                                      }`}
                                    >
                                      Bottom
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateTokenLinkOptions(tokenId, {
                                          positionMode: 'override',
                                          position: 'top',
                                        })
                                      }
                                      className={`px-1.5 py-0.5 text-[9px] font-bold border-l border-zinc-700 ${
                                        posMode === 'override' && link.position === 'top'
                                          ? 'bg-sky-900/60 text-sky-200'
                                          : 'bg-zinc-900 text-zinc-400'
                                      }`}
                                    >
                                      Top
                                    </button>
                                  </div>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() => unlinkToken(tokenId)}
                                className="text-red-400 hover:text-red-300 font-bold"
                              >
                                Unlink
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Leader NPC & Account Template Library (direct NPC Creator editing + Add to Party NPCs) */}
              {isPartyLeader && (
                <section className="sheet-panel p-3.5 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b rev-divider pb-2">
                    <div className="flex items-center gap-2">
                      <h2 className="font-cinzel font-bold text-xs uppercase tracking-wider text-zinc-200">
                        NPCs &amp; Account Templates
                      </h2>
                      <div className="inline-flex rounded-lg border border-zinc-700/80 bg-zinc-950/60 p-0.5 gap-0.5">
                        <button
                          type="button"
                          onClick={() => setNpcBrowserTab('party')}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors ${
                            npcBrowserTab === 'party'
                              ? 'rev-btn-primary'
                              : 'text-zinc-300 hover:text-white'
                          }`}
                        >
                          Party NPCs ({partyNpcEntries.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setNpcBrowserTab('account')}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors ${
                            npcBrowserTab === 'account'
                              ? 'rev-btn-primary'
                              : 'text-zinc-300 hover:text-white'
                          }`}
                        >
                          Account NPCs ({accountNpcTemplates.length})
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="search"
                        value={npcSearch}
                        onChange={(e) => setNpcSearch(e.target.value)}
                        placeholder="Filter NPCs..."
                        className="rev-input px-2.5 py-1 text-xs w-40 sm:w-52"
                      />
                      {npcBrowserTab === 'account' && (
                        <button
                          type="button"
                          onClick={() => void refreshAccountNpcTemplates()}
                          className="rev-btn-secondary px-2 py-1 text-[10px] font-bold"
                        >
                          Refresh
                        </button>
                      )}
                    </div>
                  </div>

                  <FolderBar
                    compact
                    folders={npcBrowserTab === 'party' ? partyNpcFolders : accountNpcFolders}
                    totalCount={
                      npcBrowserTab === 'party' ? partyNpcList.length : accountNpcTemplates.length
                    }
                    unfiledCount={
                      npcBrowserTab === 'party' ? partyNpcUnfiledCount : accountNpcUnfiledCount
                    }
                    selectedFolder={
                      npcBrowserTab === 'party'
                        ? effectivePartyNpcFolder
                        : effectiveAccountNpcFolder
                    }
                    onSelectFolder={
                      npcBrowserTab === 'party'
                        ? setPartyNpcFolderFilter
                        : setAccountNpcFolderFilter
                    }
                    onCreateFolder={
                      npcBrowserTab === 'party'
                        ? handleCreatePartyNpcFolder
                        : handleCreateAccountNpcFolder
                    }
                    onRenameFolder={
                      npcBrowserTab === 'party'
                        ? handleRenamePartyNpcFolder
                        : handleRenameAccountNpcFolder
                    }
                    onDeleteFolder={
                      npcBrowserTab === 'party'
                        ? handleDeletePartyNpcFolder
                        : handleDeleteAccountNpcFolder
                    }
                    onDropItemToFolder={
                      npcBrowserTab === 'party'
                        ? handleMovePartyNpcToFolder
                        : handleMoveAccountNpcToFolder
                    }
                  />

                  {npcBrowserTab === 'party' ? (
                    filteredPartyNpcs.length === 0 ? (
                      <div className="rev-inset p-4 text-center text-xs text-zinc-400">
                        {partyNpcEntries.length === 0
                          ? 'No Party NPCs stored in this party yet. Add templates from Account NPCs or link a token to create one.'
                          : 'No Party NPCs match your filter.'}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {filteredPartyNpcs.map((entry) => {
                          const npc = entry.npc!;
                          return (
                            <div
                              key={npc.id}
                              {...getFolderDragProps(npc.id)}
                              className="rev-inset px-3 py-2 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-bold text-xs text-stone-100 truncate">
                                    {npc.name}
                                  </span>
                                  {npc.folder && (
                                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 shrink-0">
                                      {npc.folder}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-zinc-400 truncate tabular-nums">
                                  {npc.role || npc.className || 'Party NPC'} · T{npc.tier ?? 1} · VG{' '}
                                  {npc.stats.vigorMax} / SN {npc.stats.strainMax}
                                  {npc.stats.apMax > 0 ? ` / AP ${npc.stats.apMax}` : ''}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <FolderMoveControl
                                  value={npc.folder}
                                  folders={partyNpcFolders}
                                  onChange={(nextFolder) =>
                                    void handleMovePartyNpcToFolder(npc.id, nextFolder)
                                  }
                                  onCreateFolder={handleCreatePartyNpcFolder}
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingNpcSheet({
                                      source: 'party',
                                      npc: normalizeNpc(npc),
                                    })
                                  }
                                  className="rev-btn-secondary px-2.5 py-1 text-[10px] font-bold shrink-0"
                                >
                                  Edit NPC
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )
                  ) : filteredAccountTemplates.length === 0 ? (
                    <div className="rev-inset p-4 text-center text-xs text-zinc-400">
                      {accountNpcTemplates.length === 0
                        ? 'No personal NPCs in your NPC Creator yet.'
                        : 'No Account NPCs match your filter.'}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {filteredAccountTemplates.map((tpl) => {
                        const normalized = normalizeNpc(tpl);
                        const wasAdded = addedToPartyNpcId === tpl.id;
                        return (
                          <div
                            key={tpl.id}
                            {...getFolderDragProps(tpl.id)}
                            className="rev-inset px-3 py-2 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-xs text-stone-100 truncate">
                                  {normalized.name}
                                </span>
                                {normalized.folder && (
                                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 shrink-0">
                                    {normalized.folder}
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-zinc-400 truncate tabular-nums">
                                {normalized.role || normalized.className || 'Template'} · T
                                {normalized.tier ?? 1} · VG {normalized.stats.vigorMax} / SN{' '}
                                {normalized.stats.strainMax}
                                {normalized.stats.apMax > 0
                                  ? ` / AP ${normalized.stats.apMax}`
                                  : ''}
                                {normalized.defaultInstanceFolder
                                  ? ` · → ${normalized.defaultInstanceFolder}`
                                  : ''}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <FolderMoveControl
                                value={normalized.folder}
                                folders={accountNpcFolders}
                                onChange={(nextFolder) =>
                                  void handleMoveAccountNpcToFolder(tpl.id, nextFolder)
                                }
                                onCreateFolder={handleCreateAccountNpcFolder}
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingNpcSheet({
                                    source: 'account',
                                    npc: normalized,
                                  })
                                }
                                className="rev-btn-secondary px-2 py-1 text-[10px] font-bold"
                              >
                                Edit NPC
                              </button>
                              <button
                                type="button"
                                disabled={savingNpcSheet}
                                onClick={() => void handleAddTemplateToParty(normalized)}
                                className="rev-btn-primary px-2 py-1 text-[10px] font-bold disabled:opacity-50"
                              >
                                {wasAdded ? 'Added!' : 'Add to Party NPCs'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
      </main>
    </div>
  );
}
