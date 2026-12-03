import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import { supabase } from '../supabase';
import type { Character } from '../types';
import PartyDashboard from '../PartyDashboard';
import { ASSIGN_POPOVER_ID } from './constants';
import { buildPartyLinkUrl } from './partyLink';
import { useObrRealtimeSync } from './useObrRealtimeSync';
import ObrAuthPanel from './components/ObrAuthPanel';
import ObrAssignPanel from './components/ObrAssignPanel';
import ObrVitalBarsPreview from './components/ObrVitalBarsPreview';

const PartyDetail = lazy(() => import('../PartyDetail'));
const CharacterSheet = lazy(() => import('../CharacterSheet'));
const RulesBrowser = lazy(() =>
  import('../components/rules/RulesBrowser').then((m) => ({ default: m.RulesBrowser }))
);

type ObrViewTab = 'tokens' | 'party' | 'parties';

function getObrUrlParams() {
  const params = new URLSearchParams(window.location.search);
  return {
    mode: params.get('mode') === 'assign' ? 'assign' : 'main',
    tokenId: params.get('tokenId'),
  };
}

export default function ObrExtensionApp() {
  const { mode, tokenId: queryTokenId } = useMemo(() => getObrUrlParams(), []);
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
    linkedParty,
    isPartyLeader,
    partyLinkError,
    connectPartyByLink,
    disconnectParty,
    userParties,
    assignableEntities,
    vitalsByCharId,
    loadingData,
    dataError,
    assignTokenToEntity,
    updateTokenLinkOptions,
    unlinkToken,
    adjustEntityVital,
    forceSyncAll,
  } = useObrRealtimeSync();

  const [activeView, setActiveView] = useState<ObrViewTab>('tokens');
  const [compactPopover, setCompactPopover] = useState(false);
  const [partyLinkInput, setPartyLinkInput] = useState('');
  const [changingParty, setChangingParty] = useState(false);
  const [connectingParty, setConnectingParty] = useState(false);
  const [editingTokenId, setEditingTokenId] = useState<string | null>(null);
  const [syncingNow, setSyncingNow] = useState(false);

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

  const pcCount = useMemo(
    () => assignableEntities.filter((e) => e.entityKind === 'character').length,
    [assignableEntities]
  );
  const npcCount = useMemo(
    () => assignableEntities.filter((e) => e.entityKind === 'npc').length,
    [assignableEntities]
  );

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

  async function handleQuickSelectParty(partyId: string, openWorkspace = false) {
    if (connectingParty) return;
    setConnectingParty(true);
    try {
      const ok = await connectPartyByLink(partyId);
      if (ok) {
        setPartyLinkInput('');
        setChangingParty(false);
        setInspectingChar(null);
        setRulesView(null);
        if (openWorkspace) {
          setActiveView('party');
        }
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
              Paste a Reverie Party Link (or click a party below) to sync party characters, Combat Tracker, Party Chat, Calendar
              {userParties.some((p) => p.owner_id === user?.id) ? ', and leader-only NPC Storage' : ''} inside Owlbear Rodeo.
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
                  onClick={() => handleQuickSelectParty(p.id)}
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
      <div className="min-h-screen rev-canvas flex items-center justify-center p-4 text-xs text-zinc-400">
        Connecting to Reverie Companion...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen rev-canvas">
        <ObrAuthPanel />
      </div>
    );
  }

  const needsPartyGate = !scenePartyId || (!loadingData && !linkedParty);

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
              tokenName={targetToken.name}
              existingLink={targetToken.link}
              assignableEntities={assignableEntities}
              isPartyLeader={isPartyLeader}
              loadingData={loadingData}
              onAssign={async (entry, options) => {
                await assignTokenToEntity(targetToken.id, entry, options);
                await OBR.popover.close(ASSIGN_POPOVER_ID);
              }}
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
      {/* Sticky VTT Navigation Header */}
      <header className="rev-header-bar px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 sticky top-0 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="font-spectral font-bold text-sm uppercase tracking-[0.2em] text-stone-100 truncate">
                Reverie VTT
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
                setRulesView(null);
                setActiveView('tokens');
              }}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                activeView === 'tokens' && !inspectingChar && !rulesView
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
                setRulesView(null);
                setActiveView('party');
              }}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                activeView === 'party' && !inspectingChar && !rulesView
                  ? 'rev-btn-primary shadow-sm'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              Party Workspace
            </button>
            <button
              type="button"
              onClick={() => {
                setInspectingChar(null);
                setRulesView(null);
                setActiveView('parties');
              }}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                activeView === 'parties' && !inspectingChar && !rulesView
                  ? 'rev-btn-primary shadow-sm'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              All Parties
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
        {!obrAvailable && activeView === 'tokens' && !inspectingChar && !rulesView && (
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
          <div className="sheet-panel-red p-2.5 text-xs" style={{ color: 'var(--rev-accent-text)' }}>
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

        {/* All Parties Dashboard View (browse/create parties, accept invites, connect to scene) */}
        {!rulesView && !inspectingChar && activeView === 'parties' && (
          <PartyDashboard
            userId={user.id}
            userEmail={user.email || ''}
            onSelectParty={(partyId) => {
              void handleQuickSelectParty(partyId, true);
            }}
          />
        )}

        {/* Connected Party Detail Workspace (kept mounted when a party is linked for instant combat/chat/NPC sync) */}
        {!needsPartyGate && linkedParty && (
          <div
            className={
              !rulesView && !inspectingChar && activeView === 'party' ? 'block' : 'hidden'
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
                onBack={() => setActiveView('parties')}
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

        {/* Party Link Gate if no party linked while on Party Workspace or VTT Tokens */}
        {!rulesView &&
          !inspectingChar &&
          activeView !== 'parties' &&
          (needsPartyGate || changingParty) &&
          renderPartyConnectCard(false)}

        {/* VTT Tokens View */}
        {!rulesView &&
          !inspectingChar &&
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
                    <button
                      type="button"
                      onClick={() => setActiveView('party')}
                      className="rev-btn-primary px-2.5 py-1 text-[11px] font-bold"
                    >
                      Open Party &amp; Combat Tracker
                    </button>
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

              {/* Inline Assign Card when configuring a token */}
              {editingToken && (
                <section className="sheet-panel p-3 border-sky-300/40 max-w-xl w-full">
                  <ObrAssignPanel
                    tokenName={editingToken.name}
                    existingLink={editingToken.link}
                    assignableEntities={assignableEntities}
                    isPartyLeader={isPartyLeader}
                    loadingData={loadingData}
                    onAssign={async (entry, options) => {
                      await assignTokenToEntity(editingToken.id, entry, options);
                      setEditingTokenId(null);
                    }}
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

              {!editingToken && selectedToken && (
                <section className="sheet-panel p-3 flex items-center justify-between gap-2 border-sky-300/40">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-widest text-sky-300">
                      Selected Token
                    </div>
                    <div className="text-xs font-bold text-stone-100 truncate">
                      {selectedToken.name}
                    </div>
                    <div className="text-[10px] text-zinc-400 truncate">
                      {selectedToken.link
                        ? `Linked to ${selectedToken.link.characterName}`
                        : 'Not assigned to a party sheet'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingTokenId(selectedToken.id)}
                    className="rev-btn-primary px-2.5 py-1.5 text-[11px] font-bold shrink-0"
                  >
                    {selectedToken.link ? 'Configure' : 'Assign Sheet'}
                  </button>
                </section>
              )}

              {/* Linked Scene Tokens + Live Vitals Breakdown */}
              <section className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between px-0.5">
                  <h2 className="font-cinzel font-bold text-xs uppercase tracking-wider text-zinc-300">
                    Linked Tokens ({linkedTokens.length})
                  </h2>
                  {sceneReady && sceneTokens.length > 0 && (
                    <span className="text-[10px] text-zinc-500">
                      Right-click any token on map to assign · Canvas shows VG/SN + AP corner counter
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
                      <strong className="text-stone-200">Reverie: Assign Sheet</strong> to link a party character
                      {isPartyLeader ? ' or Party NPC' : ''}.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {linkedTokens.map(({ tokenId, tokenName, link }) => {
                      const isNpcLink = link.entityKind === 'npc';
                      const entry = entityByIdMap.get(link.characterId);
                      const snapshot = vitalsByCharId.get(link.characterId);
                      const canViewDetails = !isNpcLink || isPartyLeader;
                      const canEdit = Boolean(entry?.canEdit) && (!isNpcLink || isPartyLeader);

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
                              </div>
                              <div className="text-[10px] text-zinc-400 truncate">
                                Token: {tokenName}
                                {entry?.subtitle ? ` · ${entry.subtitle}` : ''}
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              {!isNpcLink && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setInspectingChar({
                                      id: link.characterId,
                                      character: entry?.character,
                                      returnView: 'tokens',
                                    })
                                  }
                                  className="rev-btn-secondary px-1.5 py-1 text-[10px] font-bold"
                                  title="Open character sheet inside VTT"
                                >
                                  Sheet
                                </button>
                              )}
                              {canViewDetails && (
                                <button
                                  type="button"
                                  onClick={() => setEditingTokenId(tokenId)}
                                  className="rev-btn-secondary px-1.5 py-1 text-[10px] font-bold"
                                >
                                  Edit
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
                              showAp={link.showAp}
                              canEdit={canEdit}
                              onAdjust={(key, delta) =>
                                adjustEntityVital(link.characterId, link.entityKind, key, delta)
                              }
                            />
                          ) : (
                            <div className="text-[11px] text-zinc-400">
                              {isNpcLink
                                ? 'NPC not found in this party’s NPC Storage.'
                                : 'Character not found in this linked party.'}
                            </div>
                          )}

                          {canViewDetails && (
                            <div className="flex items-center justify-between gap-2 pt-1.5 border-t rev-divider-subtle text-[10px] text-zinc-400 flex-wrap">
                              <div className="flex items-center gap-3">
                                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={link.showVitals}
                                    onChange={(e) =>
                                      updateTokenLinkOptions(tokenId, { showVitals: e.target.checked })
                                    }
                                    className="h-3 w-3 rounded accent-sky-300"
                                  />
                                  Inside Bars ({link.position === 'top' ? 'Top' : 'Bottom'})
                                </label>
                                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={link.showAp}
                                    onChange={(e) =>
                                      updateTokenLinkOptions(tokenId, { showAp: e.target.checked })
                                    }
                                    className="h-3 w-3 rounded accent-sky-300"
                                  />
                                  AP Counter
                                </label>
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
            </div>
          )}
      </main>
    </div>
  );
}
