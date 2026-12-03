import { useEffect, useMemo, useState } from 'react';
import type {
  AssignableEntityEntry,
  TokenCharacterLink,
  VitalsBarPosition,
} from '../types';

export default function ObrAssignPanel({
  tokenName,
  existingLink,
  assignableEntities,
  isPartyLeader = false,
  loadingData = false,
  onAssign,
  onUnlink,
  onCancel,
}: {
  tokenName: string;
  existingLink: TokenCharacterLink | null;
  assignableEntities: AssignableEntityEntry[];
  isPartyLeader?: boolean;
  loadingData?: boolean;
  onAssign: (
    entry: AssignableEntityEntry,
    options: {
      showVitals: boolean;
      showAp: boolean;
      position: VitalsBarPosition;
    }
  ) => Promise<void>;
  onUnlink?: () => Promise<void>;
  onCancel?: () => void;
}) {
  const [search, setSearch] = useState('');
  const [selectedEntityId, setSelectedEntityId] = useState<string>(
    existingLink?.characterId || assignableEntities[0]?.id || ''
  );
  const [showVitals, setShowVitals] = useState<boolean>(existingLink?.showVitals ?? true);
  const [showAp, setShowAp] = useState<boolean>(existingLink?.showAp ?? false);
  const [position, setPosition] = useState<VitalsBarPosition>(existingLink?.position ?? 'bottom');
  const [saving, setSaving] = useState(false);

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

  const filteredEntities = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return assignableEntities;
    return assignableEntities.filter((entry) => {
      return (
        entry.name.toLowerCase().includes(q) ||
        entry.subtitle.toLowerCase().includes(q) ||
        entry.badge.toLowerCase().includes(q)
      );
    });
  }, [assignableEntities, search]);

  const partyCharacters = useMemo(
    () => filteredEntities.filter((e) => e.entityKind === 'character'),
    [filteredEntities]
  );

  const partyNpcs = useMemo(
    () => filteredEntities.filter((e) => e.entityKind === 'npc'),
    [filteredEntities]
  );

  const selectedEntry = useMemo(
    () => assignableEntities.find((e) => e.id === selectedEntityId) || null,
    [assignableEntities, selectedEntityId]
  );

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedEntry || saving) return;
    setSaving(true);
    try {
      await onAssign(selectedEntry, {
        showVitals,
        showAp,
        position,
      });
    } finally {
      setSaving(false);
    }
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

  const renderEntryButton = (entry: AssignableEntityEntry) => {
    const active = entry.id === selectedEntityId;
    const isNpc = entry.entityKind === 'npc';
    return (
      <button
        key={`${entry.entityKind}-${entry.id}`}
        type="button"
        onClick={() => setSelectedEntityId(entry.id)}
        className={`text-left px-2.5 py-2 rounded-lg border transition-colors ${
          active
            ? isNpc
              ? 'border-amber-300/60 bg-amber-950/30 text-white'
              : 'border-sky-300/60 bg-sky-950/35 text-white'
            : 'border-zinc-700/70 bg-zinc-900/60 text-zinc-200 hover:border-zinc-500'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold text-xs truncate">{entry.name}</span>
          <span
            className={`text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0 ${
              isNpc ? 'bg-amber-950/70 text-amber-300 border border-amber-500/30' : 'bg-zinc-800 text-zinc-300'
            }`}
          >
            {entry.badge}
          </span>
        </div>
        <div className="text-[10px] text-zinc-400 mt-0.5 truncate">{entry.subtitle}</div>
      </button>
    );
  };

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2 border-b rev-divider pb-2">
        <div className="min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">
            Assign Party Sheet to Token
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

      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={isPartyLeader ? 'Search party characters or NPC storage...' : 'Search party characters...'}
        className="rev-input px-2.5 py-1.5 text-xs"
      />

      <div className="max-h-52 overflow-y-auto flex flex-col gap-2 pr-0.5">
        {loadingData && assignableEntities.length === 0 ? (
          <div className="rev-inset p-3 text-xs text-zinc-400 text-center">
            Loading party roster...
          </div>
        ) : filteredEntities.length === 0 ? (
          <div className="rev-inset p-3 text-xs text-zinc-400 text-center">
            No matching characters in this party.
          </div>
        ) : (
          <>
            {partyCharacters.length > 0 && (
              <div className="flex flex-col gap-1.5">
                {isPartyLeader && partyNpcs.length > 0 && (
                  <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-400 px-0.5">
                    Party Characters ({partyCharacters.length})
                  </div>
                )}
                {partyCharacters.map(renderEntryButton)}
              </div>
            )}

            {isPartyLeader && partyNpcs.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <div className="text-[10px] font-bold uppercase tracking-widest text-amber-300/90 px-0.5 pt-1">
                  Party NPC Storage ({partyNpcs.length})
                </div>
                {partyNpcs.map(renderEntryButton)}
              </div>
            )}
          </>
        )}
      </div>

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
              <span>Show Armour (AP) Corner Counter</span>
              <input
                type="checkbox"
                checked={showAp}
                onChange={(e) => setShowAp(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-sky-300"
              />
            </label>

            <div className="flex items-center justify-between text-xs text-zinc-300">
              <span>Inside Token Placement</span>
              <div className="inline-flex rounded border border-zinc-700 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setPosition('bottom')}
                  className={`px-2 py-0.5 text-[11px] font-bold ${
                    position === 'bottom' ? 'bg-sky-900/60 text-sky-200' : 'bg-zinc-900 text-zinc-400'
                  }`}
                >
                  Bottom
                </button>
                <button
                  type="button"
                  onClick={() => setPosition('top')}
                  className={`px-2 py-0.5 text-[11px] font-bold border-l border-zinc-700 ${
                    position === 'top' ? 'bg-sky-900/60 text-sky-200' : 'bg-zinc-900 text-zinc-400'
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
          disabled={!selectedEntry || saving}
          className="flex-1 rev-btn-primary py-2 text-xs font-bold disabled:opacity-50"
        >
          {saving ? 'Saving...' : existingLink ? 'Update Token Link' : 'Assign Sheet'}
        </button>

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
