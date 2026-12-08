import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type {
  Character,
  CombatAbility,
  Combatant,
  CombatantSide,
  CombatEncounterState,
  CombatLogEntry,
  CombatStatusKey,
  CustomNpc,
  PartyNpcVitalsSyncPayload,
  PartyVitalsSyncPayload,
} from '../../types';
import type { SharedCharacterEntry } from '../../PartyDetail';
import { useCompendium } from '../../CompendiumContext';
import { useConfirm } from '../sheet/ConfirmDialog';
import { KeywordText } from '../common/KeywordText';
import { SpeedTagPills } from '../common/SpeedTagPills';
import { Tooltip, getSpeedData, getTypeStyle } from '../sheet/utils';
import { apMax, vigorMax } from '../../calc';
import CompactVitalMeter from './CompactVitalMeter';
import {
  ensureNpcTrackers,
  loadNpcs,
  loadPartyNpcs,
  subscribeAccountNpcTemplates,
  syncLoadNpcsFromCloud,
  syncLoadPartyNpcsFromCloud,
  syncUpsertPartyNpcToCloud,
} from '../../utils/npcStorage';
import { safeCharacterData, saveAndMirrorCharacter } from '../../utils/characterSync';
import {
  applyVitalTrackerDelta,
  buildCharacterVitalsPayload,
  buildNpcVitalsPayload,
} from '../../utils/vitalMath';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import {
  applyDestinyToSession,
  createRollSession,
  exertDieInSession,
  type ActiveRollSession,
} from '../../utils/diceRoller';
import DiscoRollOverlay from '../sheet/dice/DiscoRollOverlay';
import {
  type AttackResolution,
  COMBAT_STATUS_CATALOG,
  buildCombatantFromCharacter,
  buildCombatantFromConstruct,
  buildCombatantFromNpc,
  calculateCombatAttackModifiers,
  doesConstructHaveOwnerInEncounter,
  getBasicCombatAbilities,
  getEffectiveEva,
  isCombatantActiveInTurn,
  isOffTurnCombatAbility,
  parseAbilityAcpCost,
  parseWeaponDamage,
  resolveCombatAttack,
} from '../../utils/combatMath';
import { getConstructState, getEquippedConstructs } from '../../utils/constructs';
import {
  createInitialCombatEncounter,
  getCombatStorageKey,
  normalizeCombatEncounter,
} from '../../utils/combatTrackerState';

function getStatusBadgeStyle(key: CombatStatusKey): string {
  switch (key) {
    case 'bleeding':
      return 'bg-red-950/70 border-red-700/80 text-red-300';
    case 'burn':
      return 'bg-orange-950/70 border-orange-700/80 text-orange-300';
    case 'soulburn':
      return 'bg-red-950/80 border-red-500/80 text-red-200';
    case 'stun':
      return 'bg-yellow-950/70 border-yellow-700/80 text-yellow-300';
    case 'fractured':
      return 'bg-blue-950/70 border-blue-700/80 text-blue-300';
    case 'feeble':
      return 'bg-gray-800/80 border-gray-600 text-gray-300';
    case 'prone':
      return 'bg-stone-800/80 border-stone-600 text-stone-300';
    case 'stealth':
      return 'bg-slate-800/80 border-slate-600 text-slate-300';
    case 'pierce':
    case 'break':
      return 'bg-zinc-800/80 border-zinc-600 text-zinc-300';
    case 'blind':
    case 'immobilized':
    case 'unaware':
      return 'bg-neutral-800/80 border-neutral-600 text-neutral-300';
    case 'taunt':
    case 'intimidate':
      return 'bg-rose-950/70 border-rose-700/80 text-rose-300';
    default:
      return 'bg-gray-800/80 border-gray-600 text-gray-300';
  }
}

function formatSignedModifier(value: number): string {
  return `${value >= 0 ? '+' : ''}${value}`;
}

type AttackModalState = {
  attackerId: string;
  ability: CombatAbility | null;
  weaponId: string;
  targetIds: string[];
  flanking: number;
  isRanged: boolean;
  distanceMod: number;
  coverMod: number;
  speedMod: number;
  extraAcc: number;
  extraDmg: number;
};

function CombatRollOutcomeSummary({ resolution }: { resolution: AttackResolution }) {
  return (
    <div className="rounded-xl border border-white/20 bg-black/40 p-2.5 sm:p-4 space-y-1.5 sm:space-y-2">
      <h4 className="text-[11px] sm:text-xs font-bold uppercase tracking-widest text-neutral-300">Attack Results</h4>
      {resolution.outcomes.map((outcome) => (
        <div
          key={outcome.targetId}
          className={`rounded-lg border px-2.5 py-1.5 sm:px-3 sm:py-2 ${
            outcome.hit ? 'border-emerald-700/70 bg-emerald-950/40' : 'border-red-800/60 bg-red-950/35'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-xs sm:text-sm font-bold">
            <span className="text-white">{outcome.targetName} (EVA {outcome.effectiveEva})</span>
            <span className={outcome.hit ? 'text-emerald-300' : 'text-red-300'}>
              {outcome.hit ? 'HIT' : 'MISS'}
            </span>
          </div>
          {outcome.hit && (
            <div className="mt-0.5 sm:mt-1 text-[11px] sm:text-xs text-gray-200 tabular-nums">
              {outcome.vigorLost} VG damage
              {outcome.tmvAbsorbed > 0 ? ` · ${outcome.tmvAbsorbed} TVG absorbed` : ''}
              {outcome.apBroken > 0 ? ` · ${outcome.apBroken} AP broken` : ''}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export default function CombatTracker({
  partyId,
  partyName,
  userId,
  sharedChars,
  isLeader,
  partyChat,
  onPartyChatTabChange,
  incomingCombatSync,
  incomingVitals,
  incomingNpcVitals,
  partyNpcsSyncSignal = 0,
  onBroadcastCombat,
  onSyncCharacterUpdate,
  onBroadcastVitals,
  onBroadcastNpcVitals,
}: {
  partyId: string;
  partyName: string;
  userId: string;
  sharedChars: SharedCharacterEntry[];
  isLeader: boolean;
  partyChat: ReactNode;
  onPartyChatTabChange: (tab: 'chat' | 'log') => void;
  incomingCombatSync: CombatEncounterState | null;
  incomingVitals?: PartyVitalsSyncPayload | null;
  incomingNpcVitals?: PartyNpcVitalsSyncPayload | null;
  partyNpcsSyncSignal?: number;
  onBroadcastCombat: (state: CombatEncounterState) => void;
  onSyncCharacterUpdate: (char: Character) => void;
  onBroadcastVitals: (payload: PartyVitalsSyncPayload) => void;
  onBroadcastNpcVitals?: (payload: PartyNpcVitalsSyncPayload) => void;
  onBroadcastNpcsChanged?: () => void;
}) {
  const { getEntryByName, getAbilities } = useCompendium();
  const { askConfirm, confirmDialog } = useConfirm();

  const [encounter, setEncounter] = useState<CombatEncounterState>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem(getCombatStorageKey(partyId));
        if (raw) return normalizeCombatEncounter(JSON.parse(raw));
      } catch {
        // ignore
      }
    }
    return createInitialCombatEncounter();
  });

  // Setup state: separate Party NPC Storage instances (selected as themselves) from temporary Personal Template quick-adds
  const [partyNpcs, setPartyNpcs] = useState<CustomNpc[]>(() => (isLeader ? loadPartyNpcs(partyId) : []));
  const [personalNpcs, setPersonalNpcs] = useState<CustomNpc[]>(() => loadNpcs(userId));
  const [selectedPcIds, setSelectedPcIds] = useState<Set<string>>(
    () => new Set(sharedChars.map((s) => s.character_id))
  );
  const [pcSideOverrides, setPcSideOverrides] = useState<Record<string, CombatantSide>>({});
  const equippedConstructOptions = useMemo(
    () =>
      sharedChars.flatMap((s) =>
        getEquippedConstructs(s.character, getEntryByName).map((construct) => ({
          ownerEntry: s,
          construct,
        }))
      ),
    [sharedChars, getEntryByName]
  );
  const [selectedConstructEntityIds, setSelectedConstructEntityIds] = useState<Set<string>>(
    () => new Set(equippedConstructOptions.map((opt) => opt.construct.entityId))
  );
  const [constructSideOverrides, setConstructSideOverrides] = useState<Record<string, CombatantSide>>({});
  const [selectedPartyNpcIds, setSelectedPartyNpcIds] = useState<Set<string>>(() => new Set());
  const [partyNpcSideOverrides, setPartyNpcSideOverrides] = useState<Record<string, CombatantSide>>({});
  const [stagedNpcs, setStagedNpcs] = useState<{ npc: CustomNpc; side: CombatantSide; count: number }[]>([]);
  const [npcAddSide, setNpcAddSide] = useState<Record<string, CombatantSide>>({});
  const [npcAddCount, setNpcAddCount] = useState<Record<string, number>>({});

  // Inline quick custom combatant
  const [quickCustomOpen, setQuickCustomOpen] = useState(false);
  const [quickName, setQuickName] = useState('Brigand');
  const [quickSide, setQuickSide] = useState<CombatantSide>('enemy');
  const [quickVigor, setQuickVigor] = useState(6);
  const [quickAp, setQuickAp] = useState(1);
  const [quickEva, setQuickEva] = useState(10);
  const [quickDmg, setQuickDmg] = useState('3');
  const [quickRank, setQuickRank] = useState(1);

  // Active combat UI state
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [expandedAbilityIds, setExpandedAbilityIds] = useState<Set<string>>(new Set());
  const [tvgAdjustmentByCombatant, setTvgAdjustmentByCombatant] = useState<Record<string, boolean>>({});
  const [abilityTabByCombatant, setAbilityTabByCombatant] = useState<
    Record<string, 'class' | 'discipline' | 'equipment' | 'construct' | 'basic'>
  >({});
  const [activityPanelTab, setActivityPanelTab] = useState<'combat' | 'chat' | 'party-log'>('combat');
  const [mobileCombatSide, setMobileCombatSide] = useState<CombatantSide>('ally');
  const [statusPickerFor, setStatusPickerFor] = useState<string | null>(null);
  const [statusKeyToAdd, setStatusKeyToAdd] = useState<CombatStatusKey>('bleeding');
  const [statusStacksInput, setStatusStacksInput] = useState<number>(1);
  const [addReinforcementOpen, setAddReinforcementOpen] = useState(false);

  // Attack Resolver modal state
  const [attackModal, setAttackModal] = useState<AttackModalState | null>(null);
  const [combatRollOverlay, setCombatRollOverlay] = useState<{
    session: ActiveRollSession;
    charName: string;
    currentStrain: number;
    strainMaxVal: number;
    currentDp: number;
    namedConvictions: { name: string; season: string; rank: number }[];
  } | null>(null);

  useBodyScrollLock(Boolean(attackModal) || addReinforcementOpen);
  useEscapeKey(Boolean(attackModal), () => setAttackModal(null));
  useEscapeKey(addReinforcementOpen, () => setAddReinforcementOpen(false));

  // Sync incoming remote combat broadcast
  useEffect(() => {
    if (!incomingCombatSync) return;
    if (incomingCombatSync.updatedAt === encounter.updatedAt) return;
    const normalized = normalizeCombatEncounter(incomingCombatSync);
    setEncounter(normalized);
    try {
      window.localStorage.setItem(getCombatStorageKey(partyId), JSON.stringify(normalized));
    } catch {
      // ignore
    }
  }, [incomingCombatSync, partyId]);

  useEffect(() => {
    let cancelled = false;
    setPersonalNpcs(loadNpcs(userId));
    setPartyNpcs(isLeader ? loadPartyNpcs(partyId) : []);

    Promise.all([
      syncLoadNpcsFromCloud(userId),
      isLeader ? syncLoadPartyNpcsFromCloud(userId, partyId) : Promise.resolve({ npcs: [] as CustomNpc[] }),
    ]).then(([personalRes, partyRes]) => {
      if (cancelled) return;
      setPersonalNpcs(personalRes.npcs);
      setPartyNpcs(isLeader ? partyRes.npcs : []);
    });

    const unsubTemplates = subscribeAccountNpcTemplates(userId, (npcs) => {
      if (!cancelled) setPersonalNpcs(npcs);
    });

    return () => {
      cancelled = true;
      unsubTemplates();
    };
  }, [userId, partyId, isLeader, partyNpcsSyncSignal]);

  // Apply external PC vitals updates (from CharacterSheet or Owlbear) to active encounter
  useEffect(() => {
    if (!incomingVitals?.character_id) return;
    setEncounter((prev) => {
      let changed = false;
      const nextCombatants = prev.combatants.map((c) => {
        if (c.kind !== 'pc' || c.sourceCharacterId !== incomingVitals.character_id) return c;
        const nextVMax = Math.max(1, incomingVitals.vigorMax);
        const nextSMax = Math.max(1, incomingVitals.strainMax);
        const nextDMax = Math.max(0, incomingVitals.dpMax);
        const nextAMax = Math.max(0, incomingVitals.apMax);
        const nextTmv = Math.max(0, incomingVitals.tvg ?? Math.max(0, incomingVitals.vigor - nextVMax));
        const nextVigor = Math.min(nextVMax, incomingVitals.vigor);
        if (
          c.vigor === nextVigor &&
          c.tmv === nextTmv &&
          c.strain === incomingVitals.strain &&
          c.dp === incomingVitals.dp &&
          c.ap === incomingVitals.ap &&
          c.vigorMax === nextVMax &&
          c.strainMax === nextSMax &&
          c.dpMax === nextDMax &&
          c.apMax === nextAMax
        ) {
          return c;
        }
        changed = true;
        return {
          ...c,
          name: incomingVitals.name || c.name,
          vigor: nextVigor,
          tmv: nextTmv,
          vigorMax: nextVMax,
          strain: incomingVitals.strain,
          strainMax: nextSMax,
          dp: incomingVitals.dp,
          dpMax: nextDMax,
          ap: incomingVitals.ap,
          apMax: nextAMax,
        };
      });
      if (!changed) return prev;
      const next = { ...prev, combatants: nextCombatants };
      try {
        window.localStorage.setItem(getCombatStorageKey(partyId), JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, [incomingVitals, partyId]);

  // Apply external Party NPC vitals updates (from Party NPC Storage or Owlbear) to active encounter & local NPC state
  useEffect(() => {
    if (!incomingNpcVitals?.npc_id || incomingNpcVitals.party_id !== partyId) return;
    setPartyNpcs((prev) =>
      prev.map((n) => {
        if (n.id !== incomingNpcVitals.npc_id) return n;
        return ensureNpcTrackers({
          ...n,
          name: incomingNpcVitals.name || n.name,
          stats: {
            ...n.stats,
            vigorMax: Math.max(1, incomingNpcVitals.vigorMax),
            strainMax: Math.max(1, incomingNpcVitals.strainMax),
            dpMax: Math.max(0, incomingNpcVitals.dpMax),
            apMax: Math.max(0, incomingNpcVitals.apMax),
          },
          trackers: {
            vigor: incomingNpcVitals.vigor,
            tvg: Math.max(0, incomingNpcVitals.tvg ?? 0),
            strain: incomingNpcVitals.strain,
            dp: incomingNpcVitals.dp,
            ap: incomingNpcVitals.ap,
          },
          updatedAt: incomingNpcVitals.updated_at || new Date().toISOString(),
        });
      })
    );
    setEncounter((prev) => {
      let changed = false;
      const nextCombatants = prev.combatants.map((c) => {
        if (c.kind !== 'npc' || c.sourceNpcId !== incomingNpcVitals.npc_id) return c;
        const nextVMax = Math.max(1, incomingNpcVitals.vigorMax);
        const nextTmv = Math.max(0, incomingNpcVitals.tvg ?? 0);
        const nextVigor = Math.min(nextVMax, incomingNpcVitals.vigor);
        if (
          c.vigor === nextVigor &&
          c.tmv === nextTmv &&
          c.strain === incomingNpcVitals.strain &&
          c.dp === incomingNpcVitals.dp &&
          c.ap === incomingNpcVitals.ap
        ) {
          return c;
        }
        changed = true;
        return {
          ...c,
          name: incomingNpcVitals.name || c.name,
          vigor: nextVigor,
          tmv: nextTmv,
          vigorMax: nextVMax,
          strain: incomingNpcVitals.strain,
          strainMax: Math.max(1, incomingNpcVitals.strainMax),
          dp: incomingNpcVitals.dp,
          dpMax: Math.max(0, incomingNpcVitals.dpMax),
          ap: incomingNpcVitals.ap,
          apMax: Math.max(0, incomingNpcVitals.apMax),
        };
      });
      if (!changed) return prev;
      const next = { ...prev, combatants: nextCombatants };
      try {
        window.localStorage.setItem(getCombatStorageKey(partyId), JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, [incomingNpcVitals, partyId]);

  // Keep default checked PCs & constructs updated when sharedChars first loads
  useEffect(() => {
    if (!encounter.active && sharedChars.length > 0 && selectedPcIds.size === 0) {
      setSelectedPcIds(new Set(sharedChars.map((s) => s.character_id)));
    }
  }, [sharedChars, encounter.active, selectedPcIds.size]);

  useEffect(() => {
    if (!encounter.active && equippedConstructOptions.length > 0 && selectedConstructEntityIds.size === 0) {
      setSelectedConstructEntityIds(new Set(equippedConstructOptions.map((opt) => opt.construct.entityId)));
    }
  }, [equippedConstructOptions, encounter.active, selectedConstructEntityIds.size]);

  // Sync external equipped construct updates from owner CharacterSheet into active combat
  useEffect(() => {
    if (!encounter.active) return;
    setEncounter((prev) => {
      if (!prev.active) return prev;
      let changed = false;
      const nextCombatants = prev.combatants.map((c) => {
        if (c.kind !== 'construct' || !c.ownerCharacterId || !c.constructItemId) return c;
        const owner = sharedChars.find((s) => s.character_id === c.ownerCharacterId)?.character;
        if (!owner) return c;
        const ownerData = safeCharacterData(owner.data);
        const item =
          ownerData.items?.find((i) => i.id === c.constructItemId) ||
          ownerData.possessions?.find((i) => i.id === c.constructItemId);
        if (!item) return c;
        const spec = equippedConstructOptions.find((opt) => opt.construct.item.id === c.constructItemId)?.construct.spec;
        if (!spec) return c;
        const state = getConstructState(item, spec);
        const nextVMax = Math.max(1, spec.vigorMax);
        const nextVigor = Math.max(-nextVMax, Math.min(nextVMax, state.vigor));
        const nextTmv = Math.max(0, state.tvg);
        const nextAp = Math.max(0, state.ap);
        const nextAcp = Math.max(0, Math.min(c.acpMax, state.acp ?? 0));
        if (
          c.vigor === nextVigor &&
          c.tmv === nextTmv &&
          c.ap === nextAp &&
          c.acpRemaining === nextAcp
        ) {
          return c;
        }
        changed = true;
        return {
          ...c,
          vigor: nextVigor,
          tmv: nextTmv,
          vigorMax: nextVMax,
          ap: nextAp,
          apMax: Math.max(0, spec.apMax),
          acpRemaining: nextAcp,
        };
      });
      if (!changed) return prev;
      const next = { ...prev, combatants: nextCombatants };
      try {
        window.localStorage.setItem(getCombatStorageKey(partyId), JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, [sharedChars, equippedConstructOptions, encounter.active, partyId]);

  const commitEncounter = (updater: (prev: CombatEncounterState) => CombatEncounterState, broadcastSync = true) => {
    setEncounter((prev) => {
      const next = {
        ...updater(prev),
        updatedAt: new Date().toISOString(),
      };
      try {
        window.localStorage.setItem(getCombatStorageKey(partyId), JSON.stringify(next));
        window.dispatchEvent(
          new CustomEvent('reverie:combat-local-update', {
            detail: { partyId, encounter: next },
          })
        );
      } catch {
        // ignore
      }
      if (broadcastSync) {
        onBroadcastCombat(next);
      }
      return next;
    });
  };

  // Persist PC, Construct, or Party NPC vital/AP changes to Supabase + broadcast vitals
  const syncPcStatsToDb = async (
    c: Combatant,
    updates: { vigor?: number; tmv?: number; strain?: number; dp?: number; ap?: number; acp?: number }
  ) => {
    if (c.kind === 'construct' && c.ownerCharacterId && c.constructItemId) {
      const entry = sharedChars.find((s) => s.character_id === c.ownerCharacterId);
      if (!entry?.character) return;
      const baseData = safeCharacterData(entry.character.data);
      const nextState = {
        vigor: updates.vigor ?? c.vigor,
        tvg: Math.max(0, updates.tmv ?? c.tmv),
        ap: Math.max(0, updates.ap ?? c.ap),
        acp: Math.max(0, Math.min(c.acpMax, updates.acp ?? c.acpRemaining)),
      };
      const updateList = (list: typeof baseData.items) =>
        (list || []).map((item) =>
          item.id === c.constructItemId
            ? {
                ...item,
                constructState: nextState,
              }
            : item
        );
      const nextData = {
        ...baseData,
        items: updateList(baseData.items),
        possessions: baseData.possessions ? updateList(baseData.possessions) : baseData.possessions,
      };

      const { error, updatedAt } = await saveAndMirrorCharacter({
        characterId: entry.character.id,
        name: entry.character.name,
        data: nextData,
      });

      if (!error) {
        const updatedChar = { ...entry.character, data: nextData, updated_at: updatedAt };
        onSyncCharacterUpdate(updatedChar);
      }
      return;
    }

    if (c.kind === 'npc' && c.sourceNpcId && isLeader) {
      const partyNpc = partyNpcs.find((n) => n.id === c.sourceNpcId);
      if (!partyNpc) return;
      const ensured = ensureNpcTrackers(partyNpc);
      const nextTrackers = {
        vigor: updates.vigor ?? c.vigor,
        tvg: Math.max(0, updates.tmv ?? c.tmv),
        strain: updates.strain ?? c.strain,
        dp: updates.dp ?? c.dp,
        ap: updates.ap ?? c.ap,
      };
      const updatedAt = new Date().toISOString();
      const updatedNpc: CustomNpc = {
        ...ensured,
        partyId,
        trackers: nextTrackers,
        updatedAt,
      };
      setPartyNpcs((prev) => prev.map((n) => (n.id === updatedNpc.id ? updatedNpc : n)));
      await syncUpsertPartyNpcToCloud(userId, partyId, updatedNpc);
      onBroadcastNpcVitals?.(buildNpcVitalsPayload(partyId, updatedNpc));
      return;
    }

    if (c.kind !== 'pc' || !c.sourceCharacterId) return;
    const entry = sharedChars.find((s) => s.character_id === c.sourceCharacterId);
    if (!entry?.character) return;

    const baseData = safeCharacterData(entry.character.data);
    const nextVigor = updates.vigor ?? c.vigor;
    const nextTmv = updates.tmv ?? c.tmv;
    const nextStrain = updates.strain ?? c.strain;
    const nextDp = updates.dp ?? c.dp;
    const nextAp = updates.ap ?? c.ap;

    const nextData = {
      ...baseData,
      trackers: {
        ...baseData.trackers,
        vigor: nextVigor,
        tvg: Math.max(0, nextTmv),
        strain: nextStrain,
        dp: nextDp,
        ap: nextAp,
        apInitialized: true,
      },
    };

    const { error, updatedAt } = await saveAndMirrorCharacter({
      characterId: entry.character.id,
      name: entry.character.name,
      data: nextData,
    });

    if (!error) {
      const updatedChar = { ...entry.character, data: nextData, updated_at: updatedAt };
      onSyncCharacterUpdate(updatedChar);
      onBroadcastVitals(buildCharacterVitalsPayload(updatedChar, getEntryByName, updatedAt));
    }
  };

  const handleStageQuickTemplate = (npc: CustomNpc) => {
    const side = npcAddSide[npc.id] || 'enemy';
    const count = Math.max(1, Math.min(20, npcAddCount[npc.id] || 1));
    // Personal templates are always staged as temporary encounter-only combatants (never linked to Party NPC Storage)
    const stagedTarget: CustomNpc = {
      ...npc,
      partyId: undefined,
    };
    setStagedNpcs((prev) => [...prev, { npc: stagedTarget, side, count }]);
  };

  const handleAddQuickCombatant = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickName.trim()) return;
    const now = new Date().toISOString();
    const adhocNpc: CustomNpc = {
      id: `quick-${Date.now()}`,
      name: quickName.trim(),
      role: 'Quick Combatant',
      className: '',
      path: '',
      tier: quickRank,
      classRank: quickRank,
      notes: '',
      stats: {
        vigorMax: Math.max(1, quickVigor),
        strainMax: 6,
        dpMax: 0,
        apMax: Math.max(0, quickAp),
        eva: quickEva,
        acc: 0,
        mov: 4,
        acpMax: 3,
        reactionMax: 1,
        moveActionsMax: 1,
        resists: '',
        armourName: '',
      },
      attributes: { grt: 1, ref: 1, int: 1, psy: 1 },
      skills: {},
      convictions: [],
      failings: [],
      abilities: [],
      items: [
        {
          id: `qit-${Date.now()}`,
          name: 'Primary Weapon',
          qty: 1,
          category: 'Weapon',
          dmg: quickDmg || '3',
          range: 'Adjacent',
          equippedSlot: 'mainHand',
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    if (encounter.active) {
      const created = buildCombatantFromNpc(adhocNpc, quickSide, adhocNpc.name, getAbilities);
      commitEncounter((prev) => ({
        ...prev,
        combatants: [...prev.combatants, created],
        logs: [
          {
            id: `log-${Date.now()}`,
            round: prev.round,
            text: `${created.name} (${quickSide}) joined the combat.`,
            tone: 'info' as const,
            createdAt: new Date().toISOString(),
          },
          ...prev.logs,
        ],
      }));
      setAddReinforcementOpen(false);
    } else {
      setStagedNpcs((prev) => [...prev, { npc: adhocNpc, side: quickSide, count: 1 }]);
      setQuickCustomOpen(false);
    }
  };

  const selectedConstructCount = equippedConstructOptions.filter((opt) =>
    selectedConstructEntityIds.has(opt.construct.entityId)
  ).length;

  const selectedPartyNpcCount = isLeader
    ? partyNpcs.filter((n) => selectedPartyNpcIds.has(n.id)).length
    : 0;

  const handleStartCombat = () => {
    const pcCombatants: Combatant[] = sharedChars
      .filter((s) => selectedPcIds.has(s.character_id))
      .map((s) => buildCombatantFromCharacter(s.character, pcSideOverrides[s.character_id] || 'ally', getEntryByName, getAbilities));

    const constructCombatants: Combatant[] = equippedConstructOptions
      .filter((opt) => selectedConstructEntityIds.has(opt.construct.entityId))
      .map((opt) =>
        buildCombatantFromConstruct(
          opt.ownerEntry.character,
          opt.construct,
          constructSideOverrides[opt.construct.entityId] ||
            pcSideOverrides[opt.ownerEntry.character_id] ||
            'ally',
          getAbilities
        )
      );

    const partyNpcCombatants: Combatant[] = isLeader
      ? partyNpcs
          .filter((npc) => selectedPartyNpcIds.has(npc.id))
          .map((npc) =>
            buildCombatantFromNpc(
              npc,
              partyNpcSideOverrides[npc.id] || 'enemy',
              undefined,
              getAbilities
            )
          )
      : [];

    const npcCombatants: Combatant[] = [];
    for (const item of stagedNpcs) {
      for (let i = 0; i < item.count; i++) {
        const displayName = item.count > 1 ? `${item.npc.name} #${i + 1}` : item.npc.name;
        npcCombatants.push(
          buildCombatantFromNpc({ ...item.npc, partyId: undefined }, item.side, displayName, getAbilities)
        );
      }
    }

    const all = [...pcCombatants, ...constructCombatants, ...partyNpcCombatants, ...npcCombatants];
    if (all.length === 0) return;

    setExpandedIds(new Set());
    commitEncounter(() => ({
      id: `combat-${Date.now()}`,
      active: true,
      round: 1,
      activeSide: 'ally',
      activeCombatantId: null,
      combatants: all,
      logs: [
        {
          id: `log-start-${Date.now()}`,
          round: 1,
          text: `Combat started (${all.length} combatants). Choose an actor for the turn.`,
          tone: 'info' as const,
          createdAt: new Date().toISOString(),
        },
      ],
      updatedAt: new Date().toISOString(),
    }));
  };

  // The acting side/character is chosen explicitly by the user; constructs activate during their owner's turn.
  const handleNextTurn = () => {
    commitEncounter((prev) => {
      if (!prev.active || prev.combatants.length === 0) return prev;
      const activeActor = prev.activeCombatantId
        ? prev.combatants.find((c) => c.id === prev.activeCombatantId) || null
        : null;
      const updatedCombatants = activeActor
        ? prev.combatants.map((c) => {
            if (c.id === activeActor.id) return { ...c, hasActed: true };
            if (
              activeActor.kind === 'pc' &&
              activeActor.sourceCharacterId &&
              c.kind === 'construct' &&
              c.ownerCharacterId === activeActor.sourceCharacterId
            ) {
              return { ...c, hasActed: true };
            }
            return c;
          })
        : prev.combatants;
      const unacted = updatedCombatants.filter(
        (c) => !c.hasActed && !doesConstructHaveOwnerInEncounter(updatedCombatants, c)
      );
      if (unacted.length > 0) {
        return {
          ...prev,
          activeCombatantId: null,
          combatants: updatedCombatants,
          logs: [
            {
              id: `log-turn-${Date.now()}`,
              round: prev.round,
              text: 'Actor turn completed. Choose the next combatant.',
              tone: 'info' as const,
              createdAt: new Date().toISOString(),
            },
            ...prev.logs,
          ].slice(0, 50),
        };
      }

      // Everyone has acted -> Advance Round & refresh economy
      const nextRound = prev.round + 1;
      const refreshedCombatants = updatedCombatants.map((c) => {
        if (c.kind === 'construct') {
          return {
            ...c,
            hasActed: false,
            moveActionsRemaining: 0,
            acpRemaining: 0,
            reactionsRemaining: 0,
          };
        }
        const isProne = c.statuses.some((s) => s.key === 'prone');
        return {
          ...c,
          hasActed: false,
          moveActionsRemaining: isProne ? 0 : c.moveActionsMax,
          acpRemaining: isProne ? Math.max(0, c.acpMax - 2) : c.acpMax,
          reactionsRemaining: isProne ? 0 : c.reactionMax,
        };
      });

      return {
        ...prev,
        round: nextRound,
        activeSide: 'ally',
        activeCombatantId: null,
        combatants: refreshedCombatants,
        logs: [
          {
            id: `log-r-${nextRound}-${Date.now()}`,
            round: nextRound,
            text: `Round ${nextRound} begins — action economy refreshed.`,
            tone: 'info' as const,
            createdAt: new Date().toISOString(),
          },
          ...prev.logs,
        ],
      };
    });
  };

  const handleEndCombat = async () => {
    const ok = await askConfirm({
      title: 'End Combat Encounter',
      message: 'End the current combat encounter? Depleted Armour Points (AP) on participating PCs and constructs will be restored to max.',
      confirmLabel: 'End Combat',
      tone: 'neutral' as const,
    });
    if (!ok) return;

    // Restore depleted AP for PCs and constructs per Reverie core rule
    for (const c of encounter.combatants) {
      if (c.kind === 'pc' && c.ap < c.apMax) {
        await syncPcStatsToDb(c, { ap: c.apMax });
      } else if (c.kind === 'construct' && (c.ap < c.apMax || c.acpRemaining !== 0)) {
        await syncPcStatsToDb(c, { ap: c.apMax, acp: 0 });
      }
    }

    commitEncounter(() => createInitialCombatEncounter());
    setStagedNpcs([]);
    setSelectedPartyNpcIds(new Set());
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const adjustCombatantVital = (
    combatant: Combatant,
    field: 'vigor' | 'strain' | 'dp' | 'ap',
    delta: number,
    adjustTvg = false
  ) => {
    const key = field === 'vigor' && adjustTvg ? 'tvg' : field;
    const outcome = applyVitalTrackerDelta(
      {
        vigor: combatant.vigor,
        tvg: combatant.tmv,
        strain: combatant.strain,
        dp: combatant.dp,
        ap: combatant.ap,
      },
      {
        vigorMax: combatant.vigorMax,
        strainMax: Math.max(1, combatant.strainMax),
        dpMax: combatant.dpMax,
      },
      key,
      delta
    );

    const updates = {
      vigor: outcome.vigor,
      tmv: outcome.tvg,
      strain: outcome.strain,
      dp: outcome.dp,
      ap: outcome.ap,
    };

    commitEncounter((prev) => ({
      ...prev,
      combatants: prev.combatants.map((c) =>
        c.id === combatant.id ? { ...c, ...updates } : c
      ),
      ...(outcome.triggeredStrainOverload
        ? {
            logs: [
              {
                id: `log-overload-${Date.now()}`,
                round: prev.round,
                text: `${combatant.name} suffered Strain Overload!`,
                tone: 'damage' as const,
                createdAt: new Date().toISOString(),
              },
              ...prev.logs,
            ].slice(0, 60),
          }
        : {}),
    }));

    if (
      combatant.kind === 'pc' ||
      combatant.kind === 'construct' ||
      (combatant.kind === 'npc' && combatant.sourceNpcId && isLeader)
    ) {
      void syncPcStatsToDb(combatant, updates);
    }
  };

  const addStatusToCombatant = (combatantId: string, key: CombatStatusKey, stacks = 1) => {
    const meta = COMBAT_STATUS_CATALOG.find((s) => s.key === key);
    commitEncounter((prev) => ({
      ...prev,
      combatants: prev.combatants.map((c) => {
        if (c.id !== combatantId) return c;
        const existingIdx = c.statuses.findIndex((s) => s.key === key);
        const nextStatuses = [...c.statuses];
        if (existingIdx >= 0) {
          nextStatuses[existingIdx] = {
            key,
            stacks: meta?.hasStacks ? Math.max(1, (nextStatuses[existingIdx].stacks || 1) + stacks) : undefined,
          };
        } else {
          nextStatuses.push({ key, stacks: meta?.hasStacks ? Math.max(1, stacks) : undefined });
        }
        return {
          ...c,
          statuses: nextStatuses,
          reactionsRemaining: key === 'prone' ? 0 : c.reactionsRemaining,
        };
      }),
    }));
    setStatusPickerFor(null);
  };

  const removeStatusFromCombatant = (combatantId: string, key: CombatStatusKey) => {
    commitEncounter((prev) => ({
      ...prev,
      combatants: prev.combatants.map((c) =>
        c.id === combatantId ? { ...c, statuses: c.statuses.filter((s) => s.key !== key) } : c
      ),
    }));
  };

  const adjustActionResource = (
    combatantId: string,
    resource: 'acp' | 'reaction' | 'move',
    delta: -1 | 1
  ) => {
    const targetCombatant = encounter.combatants.find((c) => c.id === combatantId);
    const nextConstructAcp =
      targetCombatant && resource === 'acp'
        ? Math.max(0, Math.min(targetCombatant.acpMax, targetCombatant.acpRemaining + delta))
        : null;

    commitEncounter((prev) => ({
      ...prev,
      combatants: prev.combatants.map((c) => {
        if (c.id !== combatantId) return c;
        if (resource === 'acp') {
          return { ...c, acpRemaining: Math.max(0, Math.min(c.acpMax, c.acpRemaining + delta)) };
        }
        if (resource === 'reaction') {
          return {
            ...c,
            reactionsRemaining: Math.max(0, Math.min(c.reactionMax, c.reactionsRemaining + delta)),
          };
        }
        return {
          ...c,
          moveActionsRemaining: Math.max(
            0,
            Math.min(c.moveActionsMax, c.moveActionsRemaining + delta)
          ),
        };
      }),
    }));

    if (
      targetCombatant?.kind === 'construct' &&
      resource === 'acp' &&
      nextConstructAcp !== null
    ) {
      void syncPcStatsToDb(targetCombatant, { acp: nextConstructAcp });
    }
  };

  const canUseCombatAbility = (combatant: Combatant, ability: CombatAbility): boolean => {
    if (ability.locked) return false;
    const hasFractured = combatant.statuses.some((s) => s.key === 'fractured');
    const cost = parseAbilityAcpCost(ability.speed, hasFractured);
    const isActiveActor = isCombatantActiveInTurn(encounter, combatant);
    if (!isActiveActor && !isOffTurnCombatAbility(ability.speed)) return false;
    return cost.isReaction
      ? combatant.reactionsRemaining > 0
      : combatant.acpRemaining >= cost.acp;
  };

  const handleUseNonAttackAbility = (combatant: Combatant, ab: CombatAbility) => {
    if (!canUseCombatAbility(combatant, ab)) return;
    const hasFractured = combatant.statuses.some((s) => s.key === 'fractured');
    const cost = parseAbilityAcpCost(ab.speed, hasFractured);
    const nextAcp = cost.isReaction
      ? combatant.acpRemaining
      : Math.max(0, combatant.acpRemaining - cost.acp);
    const snDelta = Math.max(0, ab.snCost || 0);
    const strainOutcome =
      snDelta > 0
        ? applyVitalTrackerDelta(
            {
              vigor: combatant.vigor,
              tvg: combatant.tmv,
              strain: combatant.strain,
              dp: combatant.dp,
              ap: combatant.ap,
            },
            {
              vigorMax: combatant.vigorMax,
              strainMax: Math.max(1, combatant.strainMax),
              dpMax: combatant.dpMax,
            },
            'strain',
            snDelta
          )
        : null;

    commitEncounter((prev) => ({
      ...prev,
      combatants: prev.combatants.map((c) =>
        c.id === combatant.id
          ? {
              ...c,
              acpRemaining: nextAcp,
              reactionsRemaining: cost.isReaction
                ? Math.max(0, c.reactionsRemaining - 1)
                : c.reactionsRemaining,
              ...(strainOutcome
                ? {
                    vigor: strainOutcome.vigor,
                    tmv: strainOutcome.tvg,
                    strain: strainOutcome.strain,
                  }
                : {}),
            }
          : c
      ),
      logs: [
        {
          id: `log-ab-${Date.now()}`,
          round: prev.round,
          text: `${combatant.name} used ${ab.name}${ab.snCost > 0 ? ` (${ab.snCost} SN)` : ''}${
            strainOutcome?.triggeredStrainOverload ? ' — Strain Overload!' : ''
          }.`,
          tone: strainOutcome?.triggeredStrainOverload ? ('damage' as const) : ('info' as const),
          createdAt: new Date().toISOString(),
        },
        ...prev.logs,
      ],
    }));

    if (combatant.kind === 'construct' && nextAcp !== combatant.acpRemaining) {
      void syncPcStatsToDb(combatant, { acp: nextAcp });
    } else if (
      strainOutcome &&
      (combatant.kind === 'pc' || (combatant.kind === 'npc' && combatant.sourceNpcId && isLeader))
    ) {
      void syncPcStatsToDb(combatant, {
        vigor: strainOutcome.vigor,
        tmv: strainOutcome.tvg,
        strain: strainOutcome.strain,
      });
    }
  };

  const openAttackResolver = (attacker: Combatant, ability: CombatAbility | null) => {
    const resolvedAbility =
      ability ||
      attacker.abilities.find((a) => a.type === 'attack') ||
      getBasicCombatAbilities(getAbilities).find((a) => a.type === 'attack') ||
      null;
    if (
      resolvedAbility
        ? !canUseCombatAbility(attacker, resolvedAbility)
        : !isCombatantActiveInTurn(encounter, attacker)
    ) {
      return;
    }
    const weapons = attacker.equipmentList.filter(
      (e) => e.slot === 'mainHand' || e.slot === 'offHand' || (e.dmg && String(e.dmg).trim() !== '')
    );
    const defaultWeapon = weapons.find((w) => w.slot === 'mainHand') || weapons[0];
    const oppositeTargets = encounter.combatants.filter((c) => c.side !== attacker.side && c.vigor > -c.vigorMax);
    const defaultTarget = oppositeTargets[0]?.id ? [oppositeTargets[0].id] : [];
    const rangeCombined = `${resolvedAbility?.range || ''} ${defaultWeapon?.range || ''}`;
    const isRanged =
      /ranged|bow|crossbow|firearm|sling|thrown|close|medium|long/i.test(rangeCombined) ||
      /\b[CML]\b/i.test(rangeCombined.trim());

    setAttackModal({
      attackerId: attacker.id,
      ability: resolvedAbility,
      weaponId: defaultWeapon?.id || 'unarmed',
      targetIds: defaultTarget,
      flanking: 0,
      isRanged,
      distanceMod: 0,
      coverMod: 0,
      speedMod: 0,
      extraAcc: 0,
      extraDmg: 0,
    });
  };

  const resolveAttackSession = (
    session: ActiveRollSession,
    attack: AttackModalState
  ): AttackResolution | null => {
    const attacker = encounter.combatants.find((c) => c.id === attack.attackerId);
    if (!attacker) return null;
    const weapon = attacker.equipmentList.find((item) => item.id === attack.weaponId) || null;
    const targets = encounter.combatants.filter((c) => attack.targetIds.includes(c.id));
    if (targets.length === 0) return null;
    const manualDice: [number, number, number] = [
      session.dice[0]?.value || 1,
      session.dice[1]?.value || 1,
      session.dice[2]?.value || 1,
    ];
    const rangedModifier = attack.isRanged
      ? attack.distanceMod + attack.coverMod + attack.speedMod
      : 0;
    return resolveCombatAttack({
      attacker,
      ability: attack.ability,
      weapon,
      targets,
      isRanged: attack.isRanged,
      flankingExtraEnemies: attack.flanking,
      rangedModifier,
      extraAcc: attack.extraAcc + (session.destinyApplied?.bonus || 0),
      extraDmg: attack.extraDmg,
      manualDice,
    });
  };

  const runAttackRoll = () => {
    if (!attackModal) return;
    const attacker = encounter.combatants.find((c) => c.id === attackModal.attackerId);
    if (!attacker) return;
    if (
      attackModal.ability
        ? !canUseCombatAbility(attacker, attackModal.ability)
        : !isCombatantActiveInTurn(encounter, attacker)
    ) {
      return;
    }
    const targets = encounter.combatants.filter((c) => attackModal.targetIds.includes(c.id));
    if (targets.length === 0) return;

    const rangedModifier = attackModal.isRanged
      ? attackModal.distanceMod + attackModal.coverMod + attackModal.speedMod
      : 0;
    const modifiers = calculateCombatAttackModifiers({
      attacker,
      ability: attackModal.ability,
      isRanged: attackModal.isRanged,
      flankingExtraEnemies: attackModal.flanking,
      rangedModifier,
      extraAcc: attackModal.extraAcc,
      extraDmg: attackModal.extraDmg,
    });
    const baseModifiers = [
      { label: 'Class Rank', value: attacker.classRank },
      { label: 'Base ACC', value: modifiers.baseAcc },
      { label: 'Ability ACC', value: modifiers.abilityAccMod },
      { label: 'Flanking ACC', value: modifiers.flankAcc },
      { label: 'Ranged ACC', value: modifiers.rangedAcc },
      { label: 'Bonus ACC', value: modifiers.extraAcc },
      { label: 'Status Penalty', value: -modifiers.statusPenalty },
      { label: 'Armour Penalty', value: -modifiers.armourPenalty },
    ].filter((modifier) => modifier.value !== 0);

    const session = createRollSession({
      category: 'combat',
      title: attackModal.ability?.name || 'Combat Attack',
      subtitle: `${attacker.name} · 3d6 vs target Evasion`,
      accentColor: '#f59e0b',
      accentTag: 'COMBAT',
      diceSizes: ['d6', 'd6', 'd6'],
      baseModifiers,
      targetLabel: targets.length === 1 ? targets[0].name : `${targets.length} targets`,
    });

    const sourceCharacter = attacker.sourceCharacterId
      ? sharedChars.find((entry) => entry.character_id === attacker.sourceCharacterId)?.character
      : null;
    setCombatRollOverlay({
      session,
      charName: attacker.name,
      currentStrain: attacker.strain,
      strainMaxVal: attacker.strainMax,
      currentDp: attacker.dp,
      namedConvictions: sourceCharacter?.data.convictions
        ?.filter((conviction) => conviction.name)
        .map((conviction) => ({
          name: conviction.name,
          season: conviction.season,
          rank: conviction.rank,
        })) || [],
    });
  };

  const applyAttackResolution = async (res: AttackResolution) => {
    if (!attackModal) return;
    const attacker = encounter.combatants.find((c) => c.id === attackModal.attackerId);
    if (!attacker) return;
    if (
      attackModal.ability
        ? !canUseCombatAbility(attacker, attackModal.ability)
        : !isCombatantActiveInTurn(encounter, attacker)
    ) return;

    const hasFractured = attacker.statuses.some((s) => s.key === 'fractured');
    const cost = parseAbilityAcpCost(attackModal.ability?.speed, hasFractured);
    const nextAcp = cost.isReaction
      ? attacker.acpRemaining
      : Math.max(0, attacker.acpRemaining - cost.acp);
    const snDelta = Math.max(0, attackModal.ability?.snCost || 0);
    const attackerStrainOutcome =
      snDelta > 0
        ? applyVitalTrackerDelta(
            {
              vigor: attacker.vigor,
              tvg: attacker.tmv,
              strain: attacker.strain,
              dp: attacker.dp,
              ap: attacker.ap,
            },
            {
              vigorMax: attacker.vigorMax,
              strainMax: Math.max(1, attacker.strainMax),
              dpMax: attacker.dpMax,
            },
            'strain',
            snDelta
          )
        : null;

    const outcomeByTargetId = new Map(res.outcomes.map((o) => [o.targetId, o]));
    const updatedEntities: {
      combatant: Combatant;
      updates: { vigor?: number; tmv?: number; strain?: number; ap?: number; acp?: number };
    }[] = [];

    commitEncounter((prev) => {
      const nextCombatants = prev.combatants.map((c) => {
        if (c.id === attacker.id) {
          const updatedAttacker = {
            ...c,
            acpRemaining: nextAcp,
            reactionsRemaining: cost.isReaction
              ? Math.max(0, c.reactionsRemaining - 1)
              : c.reactionsRemaining,
            ...(attackerStrainOutcome
              ? {
                  vigor: attackerStrainOutcome.vigor,
                  tmv: attackerStrainOutcome.tvg,
                  strain: attackerStrainOutcome.strain,
                }
              : {}),
          };
          if (c.kind === 'construct' && nextAcp !== c.acpRemaining) {
            updatedEntities.push({
              combatant: updatedAttacker,
              updates: { acp: nextAcp },
            });
          } else if (
            attackerStrainOutcome &&
            (c.kind === 'pc' || (c.kind === 'npc' && c.sourceNpcId && isLeader))
          ) {
            updatedEntities.push({
              combatant: c,
              updates: {
                vigor: attackerStrainOutcome.vigor,
                tmv: attackerStrainOutcome.tvg,
                strain: attackerStrainOutcome.strain,
              },
            });
          }
          return updatedAttacker;
        }

        const out = outcomeByTargetId.get(c.id);
        if (!out || !out.hit) return c;

        const nextVigor = Math.max(-c.vigorMax, c.vigor - out.vigorLost);
        const nextTmv = Math.max(0, c.tmv - out.tmvAbsorbed);
        const nextAp = Math.max(0, c.ap - out.apBroken);
        // Taking hit clears Unaware
        const nextStatuses = c.statuses.filter((s) => s.key !== 'unaware');

        if (
          c.kind === 'pc' ||
          c.kind === 'construct' ||
          (c.kind === 'npc' && c.sourceNpcId && isLeader)
        ) {
          updatedEntities.push({
            combatant: c,
            updates: { vigor: nextVigor, tmv: nextTmv, ap: nextAp },
          });
        }

        return {
          ...c,
          vigor: nextVigor,
          tmv: nextTmv,
          ap: nextAp,
          statuses: nextStatuses,
        };
      });

      const newLogEntries: CombatLogEntry[] = res.outcomes.map((outcome, idx) => {
        const target = prev.combatants.find((combatant) => combatant.id === outcome.targetId);
        const text = outcome.hit
          ? `${attacker.name} hit ${outcome.targetName} (${res.totalRoll} vs EVA ${outcome.effectiveEva}, +${outcome.overflow} overflow) → ${outcome.vigorLost} VG DMG${outcome.tmvAbsorbed > 0 ? `, ${outcome.tmvAbsorbed} TVG` : ''}${outcome.apBroken > 0 ? `, -${outcome.apBroken} AP` : ''}`
          : `${attacker.name} missed ${outcome.targetName} (${res.totalRoll} vs EVA ${outcome.effectiveEva})`;
        const tone = !outcome.hit
          ? 'miss'
          : target?.side === 'ally' && outcome.vigorLost > 0
          ? 'damage'
          : 'hit';
        return {
        id: `log-atk-${Date.now()}-${idx}`,
        round: prev.round,
        text,
        tone,
        createdAt: new Date().toISOString(),
        };
      });

      return {
        ...prev,
        combatants: nextCombatants,
        logs: [...newLogEntries, ...prev.logs].slice(0, 60),
      };
    });

    setAttackModal(null);

    for (const item of updatedEntities) {
      await syncPcStatsToDb(item.combatant, item.updates);
    }
  };

  const allies = useMemo(() => encounter.combatants.filter((c) => c.side === 'ally'), [encounter.combatants]);
  const enemies = useMemo(() => encounter.combatants.filter((c) => c.side === 'enemy'), [encounter.combatants]);
  const activeCombatant = useMemo(
    () => encounter.combatants.find((c) => c.id === encounter.activeCombatantId) || null,
    [encounter.combatants, encounter.activeCombatantId]
  );

  // Helper to render compact expandable Combatant card
  const renderCombatantCard = (c: Combatant) => {
    const ownerCombatant =
      c.kind === 'construct' && c.ownerCharacterId
        ? encounter.combatants.find(
            (other) => other.kind === 'pc' && other.sourceCharacterId === c.ownerCharacterId
          ) || null
        : null;
    const isCurrentTurn = isCombatantActiveInTurn(encounter, c);
    const isExpanded = expandedIds.has(c.id);
    const effectiveEva = getEffectiveEva(c);
    const hasCreatureAbilities = c.kind === 'npc' && c.abilities.some((a) => a.sourceKind === 'npc');
    const hasConstructAbilities = c.kind === 'construct' && c.abilities.some((a) => a.sourceKind === 'construct');
    const defaultAbTab =
      c.kind === 'construct'
        ? hasConstructAbilities
          ? 'construct'
          : 'basic'
        : c.kind === 'npc'
          ? hasCreatureAbilities
            ? 'class'
            : 'basic'
          : 'class';
    const activeAbTab = abilityTabByCombatant[c.id] || defaultAbTab;
    const quickAttackAbility = c.abilities.find((a) => a.type === 'attack') || null;
    const canQuickAttack = quickAttackAbility
      ? canUseCombatAbility(c, quickAttackAbility)
      : isCurrentTurn;
    const filteredAbilities = c.abilities.filter((a) => {
      if (activeAbTab === 'class') return a.sourceKind === 'class' || a.sourceKind === 'npc';
      return a.sourceKind === activeAbTab;
    });

    const isDown = c.vigor <= 0;
    const renderCombatStat = (label: string, value: string | number) => (
      <div className="min-h-10 min-w-0 bg-black/30 border border-gray-700/60 rounded p-1.5 flex flex-col items-center justify-center gap-1 text-center text-[11px] leading-none">
        <span className="font-bold uppercase tracking-wider text-[9px] text-gray-400">{label}</span>
        <span className="font-sans font-bold tabular-nums text-gray-100">{value}</span>
      </div>
    );
    const renderActionBoxes = (
      resource: 'acp' | 'reaction' | 'move',
      symbol: string,
      count: number,
      remaining: number,
      label: string
    ) => (
      <span className="inline-flex items-center gap-0.5" aria-label={`${label}: ${remaining} of ${count} remaining`}>
        {Array.from({ length: count }, (_, index) => {
          const available = index < remaining;
          return (
            <button
              key={`${resource}-${index}`}
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                adjustActionResource(c.id, resource, available ? -1 : 1);
              }}
              className="h-5 min-w-5 px-1 rounded-sm border text-[9px] font-extrabold leading-none transition-all"
              style={available
                ? {
                    color: 'var(--rev-accent-on-fill)',
                    backgroundColor: 'var(--rev-accent)',
                    borderColor: 'var(--rev-accent-border)',
                  }
                : {
                    color: '#fca5a5',
                    backgroundColor: '#450a0a',
                    borderColor: '#991b1b',
                  }}
              title={`${label} ${index + 1}: ${available ? 'available' : 'spent'}`}
              aria-label={`${label} ${index + 1}: ${available ? 'available' : 'spent'}`}
            >
              {symbol}
            </button>
          );
        })}
      </span>
    );

    return (
      <div
        key={c.id}
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest('button, input, select, textarea, a, [role="button"]')) {
            return;
          }
          toggleExpand(c.id);
        }}
        className={`sheet-panel transition-all overflow-hidden ${
          isDown ? 'opacity-75' : ''
        } ${isCurrentTurn ? 'border-emerald-400 ring-2 ring-emerald-400/70 shadow-lg shadow-emerald-950/30' : ''} cursor-pointer`}
        style={{
          borderColor: isCurrentTurn ? '#34d399' : undefined,
        }}
      >
        {/* Collapsed Compact Header Row */}
        <div
          className="px-3.5 py-2.5 flex flex-col gap-2 hover:bg-white/[0.02] transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-spectral font-bold text-base truncate" style={{ color: 'var(--rev-text-bright)' }}>
                    {c.name}
                  </span>
                  {c.kind === 'construct' && (
                    <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider border border-teal-700/70 bg-teal-950/60 text-teal-300">
                      Construct
                    </span>
                  )}
                  {c.hasActed && !isCurrentTurn && (
                    <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-black/40 border border-gray-700 text-gray-400">
                      Acted
                    </span>
                  )}
                </div>
                <div className="text-[11px] truncate" style={{ color: 'var(--rev-text-muted)' }}>
                  {c.subtitle}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
              {ownerCombatant ? (
                isCurrentTurn ? (
                  <span className="h-6 inline-flex items-center justify-center px-2 rounded text-[10px] font-bold uppercase tracking-wider border border-emerald-500 bg-emerald-950/80 text-emerald-200">
                    Active
                  </span>
                ) : (
                  !ownerCombatant.hasActed && (
                    <button
                      type="button"
                      onClick={() =>
                        commitEncounter((prev) => ({
                          ...prev,
                          activeSide: ownerCombatant.side,
                          activeCombatantId: ownerCombatant.id,
                        }))
                      }
                      className="h-6 inline-flex items-center justify-center px-2 rounded text-[10px] font-bold uppercase tracking-wider rev-btn-secondary"
                      title={`Activate ${ownerCombatant.name}'s turn (constructs act with their owner)`}
                    >
                      Owner Turn
                    </button>
                  )
                )
              ) : (
                !c.hasActed && (
                  <button
                    type="button"
                    aria-pressed={isCurrentTurn}
                    disabled={isCurrentTurn}
                    onClick={() =>
                      commitEncounter((prev) => ({
                        ...prev,
                        activeSide: c.side,
                        activeCombatantId: c.id,
                      }))
                    }
                    className={`h-6 inline-flex items-center justify-center px-2 rounded text-[10px] font-bold uppercase tracking-wider ${
                      isCurrentTurn
                        ? 'border border-emerald-500 bg-emerald-950/80 text-emerald-200'
                        : 'rev-btn-secondary'
                    }`}
                    title={isCurrentTurn ? 'Current active actor' : 'Activate this combatant'}
                  >
                    {isCurrentTurn ? 'Active' : 'Activate'}
                  </button>
                )
              )}
              <button
                type="button"
                onClick={() => openAttackResolver(c, quickAttackAbility)}
                disabled={!canQuickAttack}
                className="h-6 inline-flex items-center justify-center px-2 rounded text-[10px] font-bold uppercase tracking-wider rev-btn-primary disabled:opacity-40"
                title={
                  !canQuickAttack
                    ? ownerCombatant
                      ? `Activate ${ownerCombatant.name}'s turn and ensure the construct has ACP`
                      : 'Select this combatant as the active actor to attack'
                    : 'Make an attack roll'
                }
              >
                Attack
              </button>
              <button
                type="button"
                onClick={() => toggleExpand(c.id)}
                className="h-6 inline-flex items-center justify-center px-1.5 text-xs font-bold"
                style={{ color: 'var(--rev-text-muted)' }}
                aria-label={isExpanded ? 'Collapse combatant' : 'Expand combatant'}
              >
                {isExpanded ? '▲' : '▼'}
              </button>
            </div>
          </div>

          <div className="flex h-5 items-center justify-end">
            <span className="inline-flex items-center gap-1" aria-label="Action resources">
              {c.reactionMax > 0 && (
                <>
                  {renderActionBoxes('reaction', '<', c.reactionMax, c.reactionsRemaining, 'Reaction')}
                  <span aria-hidden="true" className="text-gray-500 text-xs">|</span>
                </>
              )}
              {renderActionBoxes('acp', '>', c.acpMax, c.acpRemaining, 'Action point')}
              {c.moveActionsMax > 0 && (
                <>
                  <span aria-hidden="true" className="text-gray-500 text-xs">|</span>
                  {renderActionBoxes('move', 'Move', c.moveActionsMax, c.moveActionsRemaining, 'Move action')}
                </>
              )}
            </span>
          </div>

          {/* Combat Vitals & Turn Economy */}
          <div className="space-y-2.5 text-[11px] tabular-nums">
            <div
              className={`grid gap-3 ${
                (c.strainMax > 0 ? 1 : 0) + (c.dpMax > 0 ? 1 : 0) === 2
                  ? 'grid-cols-3'
                  : (c.strainMax > 0 ? 1 : 0) + (c.dpMax > 0 ? 1 : 0) === 1
                    ? 'grid-cols-2'
                    : 'grid-cols-1'
              }`}
            >
              <div className="flex flex-col gap-1 min-w-0">
                <CompactVitalMeter kind="vigor" label="VG" current={c.vigor} max={c.vigorMax} temporaryVigor={c.tmv} />
              </div>
              {c.strainMax > 0 && (
                <CompactVitalMeter kind="strain" label="SN" current={c.strain} max={c.strainMax} />
              )}
              {c.dpMax > 0 && <CompactVitalMeter kind="dp" label="DP" current={c.dp} max={c.dpMax} />}
            </div>

            <div className="grid grid-cols-4 gap-2">
              {renderCombatStat('AP', `${c.ap}/${c.apMax}`)}
              {renderCombatStat('EVA', effectiveEva)}
              {c.kind === 'construct'
                ? renderCombatStat('Range', c.range || 'C')
                : renderCombatStat('ACC', formatSignedModifier(c.acc))}
              {renderCombatStat('MOV', c.mov)}
            </div>
          </div>

          {/* Active Status Effect Badges */}
          {c.statuses.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {c.statuses.map((st) => {
                const meta = COMBAT_STATUS_CATALOG.find((m) => m.key === st.key);
                return (
                  <Tooltip key={st.key} title={meta?.label || st.key} text={meta?.summary || ''} inline noBorder>
                    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border ${getStatusBadgeStyle(st.key)}`}>
                      <span>
                        {meta?.label || st.key}
                        {st.stacks !== undefined ? ` ${st.stacks}` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeStatusFromCombatant(c.id, st.key)}
                        className="hover:text-white leading-none ml-0.5"
                        aria-label={`Remove ${st.key}`}
                      >
                        ×
                      </button>
                    </span>
                  </Tooltip>
                );
              })}
            </div>
          )}
        </div>

        {/* EXPANDED COMPACT DRAWER: Vitals + Equipment + Active Abilities */}
        {isExpanded && (
          <div className="border-t rev-divider rev-inset p-3.5 space-y-3 text-xs">
            {/* 1. Quick Vitals & Status Steppers */}
            <div
              className={`grid gap-2 ${
                c.kind === 'construct' ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'
              }`}
            >
              {(
                [
                  { field: 'vigor', label: 'VG' },
                  { field: 'strain', label: 'SN' },
                  { field: 'ap', label: 'AP' },
                  { field: 'dp', label: 'DP' },
                ] as const
              )
                .filter(
                  (item) =>
                    (item.field !== 'strain' || c.strainMax > 0) &&
                    (item.field !== 'dp' || c.dpMax > 0)
                )
                .map((item) => (
                <div key={item.field} className="bg-black/30 border border-gray-700/60 rounded p-1.5 flex flex-col gap-1.5">
                  <div className="h-4 flex items-center">
                    {item.field === 'vigor' && (
                      <label
                        onClick={(event) => event.stopPropagation()}
                        className="inline-flex items-center gap-1 text-[9px] font-semibold text-gray-400 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={tvgAdjustmentByCombatant[c.id] || false}
                          onChange={(event) => setTvgAdjustmentByCombatant((prev) => ({
                            ...prev,
                            [c.id]: event.target.checked,
                          }))}
                          className="h-3 w-3 rounded"
                          style={{ accentColor: '#76a5af' }}
                          aria-label={`Adjust ${c.name} Temporary Vigor`}
                        />
                        TVG
                      </label>
                    )}
                  </div>
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 tabular-nums">
                    <button
                      type="button"
                      onClick={() => adjustCombatantVital(
                        c,
                        item.field,
                        -1,
                        item.field === 'vigor' && Boolean(tvgAdjustmentByCombatant[c.id])
                      )}
                      className="w-6 h-6 justify-self-start rounded bg-gray-800 hover:bg-gray-700 text-gray-200 font-bold"
                      aria-label={`Decrease ${item.label}`}
                    >
                      −
                    </button>
                    <span className="text-center font-bold uppercase tracking-wider text-gray-300 text-[10px]">
                      {item.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => adjustCombatantVital(
                        c,
                        item.field,
                        1,
                        item.field === 'vigor' && Boolean(tvgAdjustmentByCombatant[c.id])
                      )}
                      className="w-6 h-6 justify-self-end rounded bg-gray-800 hover:bg-gray-700 text-gray-200 font-bold"
                      aria-label={`Increase ${item.label}`}
                    >
                      +
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Quick Status Adder */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-black/20 rounded px-2.5 py-2 border border-gray-700/40">
              <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--rev-text-muted)' }}>
                <span>Rank <strong className="text-white">{c.classRank}</strong></span>
                {c.resists && (
                  <>
                    <span>·</span>
                    <span className="text-amber-300">Resists: {c.resists}</span>
                  </>
                )}
              </div>

              {statusPickerFor === c.id ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    value={statusKeyToAdd}
                    onChange={(e) => setStatusKeyToAdd(e.target.value as CombatStatusKey)}
                    className="rev-input px-2 py-1 text-[11px] font-bold"
                  >
                    {COMBAT_STATUS_CATALOG.map((s) => (
                      <option key={s.key} value={s.key}>{s.label}</option>
                    ))}
                  </select>
                  {COMBAT_STATUS_CATALOG.find((s) => s.key === statusKeyToAdd)?.hasStacks && (
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={statusStacksInput}
                      onChange={(e) => setStatusStacksInput(Math.max(1, Number(e.target.value) || 1))}
                      className="w-12 rev-input px-1.5 py-1 text-[11px] text-center tabular-nums"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => addStatusToCombatant(c.id, statusKeyToAdd, statusStacksInput)}
                    className="rev-btn-primary px-2 py-1 text-[10px] font-bold"
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusPickerFor(null)}
                    className="rev-btn-secondary px-2 py-1 text-[10px] font-bold"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setStatusKeyToAdd('bleeding');
                    setStatusStacksInput(1);
                    setStatusPickerFor(c.id);
                  }}
                  className="rev-btn-secondary px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider"
                >
                  + Status
                </button>
              )}
            </div>

            {/* 2. Equipment & Mode */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--rev-text-muted)' }}>
                  Current Equipment
                </span>
              </div>

              {c.equipmentList.length === 0 ? (
                <p className="text-[11px] italic" style={{ color: 'var(--rev-text-faint)' }}>No equipment equipped.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {c.equipmentList.map((eq) => (
                    <div key={`${eq.slot}-${eq.id}`} className="bg-black/25 border border-gray-700/50 rounded px-2.5 py-1.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[9px] uppercase font-bold tracking-wider px-1 py-0.2 rounded bg-gray-800 text-gray-400">
                            {eq.slot === 'mainHand'
                              ? `Main Hand · ${c.mainHandMode}`
                              : eq.slot === 'offHand'
                              ? 'Off Hand'
                              : eq.slot === 'armour'
                              ? 'Armour'
                              : 'Extra'}
                          </span>
                          <span className="font-semibold truncate text-gray-100">{eq.name}</span>
                        </div>
                        {eq.effect && (
                          <div className="text-[10px] truncate mt-0.5" style={{ color: 'var(--rev-text-muted)' }}>
                            <KeywordText text={eq.effect} mode="effect" />
                          </div>
                        )}
                      </div>
                      <div className="text-[10px] font-bold tabular-nums shrink-0 text-right">
                        {eq.dmg && <div className="text-red-300">DMG {parseWeaponDamage(eq.dmg, eq.slot === 'mainHand' ? c.mainHandMode : '1H')}</div>}
                        {eq.ap ? <div className="text-cyan-300">AP {eq.ap}</div> : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 3. Active Abilities */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--rev-text-muted)' }}>
                  Active Abilities ({filteredAbilities.length})
                </span>
                <div className="flex items-center gap-1">
                  {(['class', 'discipline', 'equipment', 'construct', 'basic'] as const)
                    .filter((tab) => {
                      if (c.kind === 'construct') {
                        return tab === 'construct' || tab === 'basic';
                      }
                      if (tab === 'construct') return false;
                      if (c.kind !== 'npc') return true;
                      if (tab === 'basic') return true;
                      if (tab === 'class') return c.abilities.some((a) => a.sourceKind === 'npc' || a.sourceKind === 'class');
                      return c.abilities.some((a) => a.sourceKind === tab);
                    })
                    .map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setAbilityTabByCombatant((prev) => ({ ...prev, [c.id]: tab }))}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                          activeAbTab === tab ? 'rev-btn-primary' : 'rev-btn-secondary opacity-70'
                        }`}
                      >
                        {tab === 'class'
                          ? c.kind === 'npc'
                            ? 'Creature'
                            : 'Class'
                          : tab === 'discipline'
                          ? 'Discipline'
                          : tab === 'equipment'
                          ? 'Equipment'
                          : tab === 'construct'
                          ? 'Construct'
                          : 'Basic'}
                      </button>
                    ))}
                </div>
              </div>

              <div className="space-y-1.5 pr-1">
                {filteredAbilities.map((ab) => {
                  const speedData = ab.speed ? getSpeedData(ab.speed, ab.upkeep) : null;
                  const isAttack = ab.type === 'attack';
                  const rawRange = ab.range?.trim() || '';
                  const rangeLabel = rawRange.toLowerCase() === 'none'
                    ? (ab.sourceKind === 'discipline' ? 'Self' : '')
                    : rawRange;
                  const abilityKey = `${c.id}:${ab.id}`;
                  const isAbilityExpanded = expandedAbilityIds.has(abilityKey);
                  const canUse = canUseCombatAbility(c, ab);
                  const abilityStats = [
                    { label: 'Strain', value: `${ab.snCost} SN` },
                    ...(ab.acc ? [{ label: 'Accuracy', value: `${ab.acc} ACC` }] : []),
                    ...(ab.dmg ? [{ label: 'Damage', value: `${ab.dmg} DMG` }] : []),
                    ...(ab.eva ? [{ label: 'Evasion', value: `${ab.eva} EVA` }] : []),
                    ...(ab.requirement ? [{ label: 'Requires', value: ab.requirement }] : []),
                  ];

                  return (
                    <div
                      key={ab.id}
                      className={`bg-gray-900 border ${
                        isAbilityExpanded
                          ? 'border-[var(--rev-accent-border)] ring-1 ring-[var(--rev-accent-soft)] shadow-md'
                          : 'border-gray-700'
                      } rounded-lg transition-all duration-200 ${
                        ab.locked ? 'opacity-45' : ''
                      }`}
                    >
                      <div
                        className={`flex flex-col sm:flex-row sm:items-center p-2 select-none transition-colors cursor-pointer hover:bg-gray-800/50 ${
                          isAbilityExpanded ? 'rounded-t-lg' : 'rounded-lg'
                        } gap-2`}
                        onClick={(event) => {
                          event.stopPropagation();
                          setExpandedAbilityIds((previous) => {
                            const next = new Set(previous);
                            if (next.has(abilityKey)) next.delete(abilityKey);
                            else next.add(abilityKey);
                            return next;
                          });
                        }}
                      >
                        <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                          <div className="w-full sm:w-[220px] shrink-0 bg-gray-800 border border-gray-600 rounded-md py-1.5 px-2 text-sm font-bold text-gray-200 flex justify-between items-center">
                            <span className="truncate">{ab.name}</span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between w-full sm:flex-1 min-w-0 gap-2">
                          <div className={`flex items-center gap-1.5 flex-1 min-w-0 ${
                            isAbilityExpanded
                              ? 'flex-wrap'
                              : 'flex-nowrap overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:\'none\'] [scrollbar-width:\'none\'] sm:flex-wrap sm:overflow-visible'
                          }`}>
                            <span className={`rev-ability-pill ${getTypeStyle(ab.type)}`}>{ab.type}</span>
                            <SpeedTagPills speedData={speedData} />
                            {rangeLabel && <span className="rev-ability-pill bg-gray-800 text-gray-300 border-gray-600">{rangeLabel}</span>}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 border-l border-gray-700 pl-2">
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                if (ab.type === 'passive') return;
                                if (isAttack) openAttackResolver(c, ab);
                                else handleUseNonAttackAbility(c, ab);
                              }}
                              disabled={!canUse || ab.type === 'passive'}
                              className="h-8 min-w-20 px-2 rounded text-[10px] font-bold uppercase tracking-wider rev-btn-primary disabled:opacity-40"
                              title={ab.type === 'passive'
                                ? 'Passive abilities cannot be performed'
                                : !canUse && !isCombatantActiveInTurn(encounter, c) && !isOffTurnCombatAbility(ab.speed)
                                ? "Only instant and reaction abilities can be used outside this actor's turn"
                                : undefined}
                            >
                              Perform
                            </button>
                            <span className="px-1 text-gray-500 font-bold">{isAbilityExpanded ? '▲' : '▼'}</span>
                          </div>
                        </div>
                      </div>
                      {isAbilityExpanded && (
                        <div className="p-3.5 border-t border-gray-800 bg-black/40 text-sm text-gray-300 rounded-b-lg">
                          <div className="flex flex-wrap justify-between gap-2 mb-3 bg-gray-900/50 p-2 rounded border border-gray-800 shadow-inner text-center">
                            {abilityStats.map((stat, index) => (
                              <div
                                key={stat.label}
                                className={`flex-1 flex flex-col items-center justify-center min-w-[75px] ${
                                  index !== abilityStats.length - 1 ? 'border-r border-gray-700' : ''
                                }`}
                              >
                                <span className="text-[10px] text-gray-500 font-bold uppercase tracking-wider mb-1">{stat.label}</span>
                                <span className="text-sm font-bold text-gray-200">{stat.value}</span>
                              </div>
                            ))}
                          </div>
                          {ab.effect && (
                            <div className="italic text-gray-200 border-l-2 border-gray-700 pl-3">
                              <KeywordText text={ab.effect} mode="effect" />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="w-full space-y-6">
      {confirmDialog}

      {!encounter.active ? (
        /* ========================= SETUP VIEW ========================= */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Participating Party Characters & Party NPC Storage */}
          <div className="lg:col-span-5 space-y-5">
            <div className="sheet-panel p-5 space-y-4">
              <div className="flex items-center justify-between border-b rev-divider pb-2.5">
                <h3 className="font-spectral font-bold text-lg" style={{ color: 'var(--rev-text-bright)' }}>
                  Party Characters ({selectedPcIds.size}/{sharedChars.length})
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedPcIds((prev) =>
                      prev.size === sharedChars.length
                        ? new Set()
                        : new Set(sharedChars.map((s) => s.character_id))
                    )
                  }
                  className="text-xs font-bold hover:underline"
                  style={{ color: 'var(--rev-accent-text)' }}
                >
                  {selectedPcIds.size === sharedChars.length ? 'Clear All' : 'Select All'}
                </button>
              </div>

              {sharedChars.length === 0 ? (
                <p className="text-xs italic py-4 text-center" style={{ color: 'var(--rev-text-muted)' }}>
                  No shared characters in this party yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {sharedChars.map((s) => {
                    const c = s.character;
                    const data = safeCharacterData(c.data);
                    const checked = selectedPcIds.has(c.id);
                    const side = pcSideOverrides[c.id] || 'ally';
                    const ownerConstructs = equippedConstructOptions.filter(
                      (opt) => opt.ownerEntry.character_id === c.id
                    );
                    return (
                      <div key={c.id} className="space-y-1.5">
                        <div
                          onClick={() =>
                            setSelectedPcIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(c.id)) next.delete(c.id);
                              else next.add(c.id);
                              return next;
                            })
                          }
                          className="rev-card p-3 flex items-center justify-between gap-2 cursor-pointer"
                          style={{
                            borderColor: checked ? 'var(--rev-accent-border)' : undefined,
                            backgroundColor: checked ? 'var(--rev-accent-soft)' : undefined,
                          }}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {}}
                              style={{ accentColor: 'var(--rev-accent)' }}
                            />
                            <div className="min-w-0">
                              <div className="font-bold text-sm truncate" style={{ color: 'var(--rev-text-bright)' }}>
                                {c.name}
                              </div>
                              <div className="text-[11px] truncate tabular-nums" style={{ color: 'var(--rev-text-muted)' }}>
                                VG {data.trackers.vigor}/{vigorMax(data)} · AP {data.trackers.ap}/{apMax(data, getEntryByName)} · REF {data.attributes.ref}
                              </div>
                            </div>
                          </div>
                          <select
                            value={side}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setPcSideOverrides((prev) => ({
                                ...prev,
                                [c.id]: e.target.value as CombatantSide,
                              }))
                            }
                            className="rev-input px-2 py-1 text-[11px] font-bold"
                          >
                            <option value="ally">Ally</option>
                            <option value="enemy">Enemy</option>
                          </select>
                        </div>

                        {ownerConstructs.map(({ construct }) => {
                          const cChecked = selectedConstructEntityIds.has(construct.entityId);
                          const cSide = constructSideOverrides[construct.entityId] || side;
                          const cName = construct.item.customName || construct.item.name;
                          return (
                            <div
                              key={construct.entityId}
                              onClick={() =>
                                setSelectedConstructEntityIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(construct.entityId)) next.delete(construct.entityId);
                                  else next.add(construct.entityId);
                                  return next;
                                })
                              }
                              className="ml-4 rev-card p-2.5 flex items-center justify-between gap-2 cursor-pointer"
                              style={{
                                borderColor: cChecked ? 'var(--rev-accent-border)' : undefined,
                                backgroundColor: cChecked ? 'var(--rev-accent-soft)' : undefined,
                              }}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={cChecked}
                                  onChange={() => {}}
                                  style={{ accentColor: 'var(--rev-accent)' }}
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="font-bold text-xs truncate" style={{ color: 'var(--rev-text-bright)' }}>
                                      {cName}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider border border-teal-700/70 bg-teal-950/60 text-teal-300 shrink-0">
                                      Construct
                                    </span>
                                  </div>
                                  <div className="text-[11px] truncate tabular-nums" style={{ color: 'var(--rev-text-muted)' }}>
                                    VG {construct.state.vigor}/{construct.spec.vigorMax} · AP {construct.state.ap}/{construct.spec.apMax} · EVA {construct.spec.eva} · {construct.spec.range || 'C'}
                                  </div>
                                </div>
                              </div>
                              <select
                                value={cSide}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) =>
                                  setConstructSideOverrides((prev) => ({
                                    ...prev,
                                    [construct.entityId]: e.target.value as CombatantSide,
                                  }))
                                }
                                className="rev-input px-2 py-1 text-[11px] font-bold"
                              >
                                <option value="ally">Ally</option>
                                <option value="enemy">Enemy</option>
                              </select>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {isLeader && (
              <div className="sheet-panel p-5 space-y-4">
                <div className="flex items-center justify-between border-b rev-divider pb-2.5">
                  <div>
                    <h3 className="font-spectral font-bold text-lg" style={{ color: 'var(--rev-text-bright)' }}>
                      Party NPC Storage ({selectedPartyNpcCount}/{partyNpcs.length})
                    </h3>
                    <p className="text-[11px]" style={{ color: 'var(--rev-text-muted)' }}>
                      Selected NPCs enter combat as themselves with live synced vitals.
                    </p>
                  </div>
                  {partyNpcs.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedPartyNpcIds((prev) =>
                          prev.size === partyNpcs.length
                            ? new Set()
                            : new Set(partyNpcs.map((n) => n.id))
                        )
                      }
                      className="text-xs font-bold hover:underline shrink-0"
                      style={{ color: 'var(--rev-accent-text)' }}
                    >
                      {selectedPartyNpcIds.size === partyNpcs.length ? 'Clear All' : 'Select All'}
                    </button>
                  )}
                </div>

                {partyNpcs.length === 0 ? (
                  <p className="text-xs italic py-3 text-center" style={{ color: 'var(--rev-text-muted)' }}>
                    No NPCs in Party NPC Storage yet. Add them in the Party NPCs tab to select them here.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1 custom-scrollbar">
                    {partyNpcs.map((npc) => {
                      const checked = selectedPartyNpcIds.has(npc.id);
                      const side = partyNpcSideOverrides[npc.id] || 'enemy';
                      return (
                        <div
                          key={npc.id}
                          onClick={() =>
                            setSelectedPartyNpcIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(npc.id)) next.delete(npc.id);
                              else next.add(npc.id);
                              return next;
                            })
                          }
                          className="rev-card p-3 flex items-center justify-between gap-2 cursor-pointer"
                          style={{
                            borderColor: checked ? 'var(--rev-accent-border)' : undefined,
                            backgroundColor: checked ? 'var(--rev-accent-soft)' : undefined,
                          }}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {}}
                              style={{ accentColor: 'var(--rev-accent)' }}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-bold text-sm truncate" style={{ color: 'var(--rev-text-bright)' }}>
                                  {npc.name}
                                </span>
                                {npc.folder && (
                                  <span
                                    className="text-[10px] font-bold px-1.5 py-0.5 rounded border shrink-0"
                                    style={{
                                      borderColor: 'var(--rev-border)',
                                      backgroundColor: 'var(--rev-surface-inset)',
                                      color: 'var(--rev-text-muted)',
                                    }}
                                  >
                                    {npc.folder}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] truncate tabular-nums" style={{ color: 'var(--rev-text-muted)' }}>
                                {npc.role || 'Creature'} · VG {npc.trackers?.vigor ?? npc.stats.vigorMax}/{npc.stats.vigorMax} · AP {npc.trackers?.ap ?? npc.stats.apMax} · EVA {npc.stats.eva}
                              </div>
                            </div>
                          </div>
                          <select
                            value={side}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setPartyNpcSideOverrides((prev) => ({
                                ...prev,
                                [npc.id]: e.target.value as CombatantSide,
                              }))
                            }
                            className="rev-input px-2 py-1 text-[11px] font-bold"
                          >
                            <option value="enemy">Enemy</option>
                            <option value="ally">Ally</option>
                          </select>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Quick-Add Temporary Creatures & Start Combat */}
          <div className="lg:col-span-7 space-y-5">
            <div className="sheet-panel p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b rev-divider pb-2.5">
                <div>
                  <h3 className="font-spectral font-bold text-lg" style={{ color: 'var(--rev-text-bright)' }}>
                    Quick-Add Creatures
                  </h3>
                  <p className="text-[11px]" style={{ color: 'var(--rev-text-muted)' }}>
                    Temporary encounter-only combatants from Personal Templates or quick stats; removed when combat ends.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQuickCustomOpen((p) => !p)}
                  className="rev-btn-secondary px-3 py-1 text-xs font-bold"
                >
                  {quickCustomOpen ? 'Close Quick Form' : '+ Quick Custom Combatant'}
                </button>
              </div>

              {quickCustomOpen && (
                <form onSubmit={handleAddQuickCombatant} className="rev-inset p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <input
                    type="text"
                    value={quickName}
                    onChange={(e) => setQuickName(e.target.value)}
                    placeholder="Name"
                    className="rev-input px-2.5 py-1.5 text-xs sm:col-span-2"
                    required
                  />
                  <select
                    value={quickSide}
                    onChange={(e) => setQuickSide(e.target.value as CombatantSide)}
                    className="rev-input px-2 py-1.5 text-xs font-bold"
                  >
                    <option value="enemy">Enemy</option>
                    <option value="ally">Ally</option>
                  </select>
                  <input
                    type="number"
                    value={quickVigor}
                    onChange={(e) => setQuickVigor(Math.max(1, Number(e.target.value) || 1))}
                    placeholder="VG"
                    title="Vigor Max"
                    className="rev-input px-2 py-1.5 text-xs text-center tabular-nums"
                  />
                  <input
                    type="number"
                    value={quickAp}
                    onChange={(e) => setQuickAp(Math.max(0, Number(e.target.value) || 0))}
                    placeholder="AP"
                    title="Armour AP"
                    className="rev-input px-2 py-1.5 text-xs text-center tabular-nums"
                  />
                  <input
                    type="number"
                    value={quickEva}
                    onChange={(e) => setQuickEva(Number(e.target.value) || 10)}
                    placeholder="EVA"
                    title="Evasion"
                    className="rev-input px-2 py-1.5 text-xs text-center tabular-nums"
                  />
                  <input
                    type="text"
                    value={quickDmg}
                    onChange={(e) => setQuickDmg(e.target.value)}
                    placeholder="DMG"
                    title="Weapon Damage"
                    className="rev-input px-2 py-1.5 text-xs text-center"
                  />
                  <input
                    type="number"
                    min={0}
                    max={6}
                    value={quickRank}
                    onChange={(e) => setQuickRank(Math.max(0, Number(e.target.value) || 0))}
                    placeholder="Rank"
                    title="Class Rank"
                    className="rev-input px-2 py-1.5 text-xs text-center tabular-nums"
                  />
                  <button type="submit" className="rev-btn-primary px-3 py-1.5 text-xs font-bold sm:col-span-4">
                    Add Quick Combatant
                  </button>
                </form>
              )}

              {personalNpcs.length === 0 ? (
                <p className="text-xs italic py-2" style={{ color: 'var(--rev-text-muted)' }}>
                  No personal NPC templates yet. Use &ldquo;+ Quick Custom Combatant&rdquo; above or create templates in NPC Creator.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1 custom-scrollbar">
                  <div className="text-[10px] font-bold uppercase tracking-widest px-0.5" style={{ color: 'var(--rev-text-muted)' }}>
                    Personal Templates ({personalNpcs.length} · Quick Add)
                  </div>
                  {personalNpcs.map((npc) => (
                    <div key={npc.id} className="rev-inset p-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-bold text-sm truncate" style={{ color: 'var(--rev-text-bright)' }}>
                            {npc.name}
                          </span>
                          {npc.folder && (
                            <span
                              className="text-[10px] font-bold px-1.5 py-0.5 rounded border shrink-0"
                              style={{
                                borderColor: 'var(--rev-border)',
                                backgroundColor: 'var(--rev-surface-inset)',
                                color: 'var(--rev-text-muted)',
                              }}
                            >
                              {npc.folder}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] tabular-nums" style={{ color: 'var(--rev-text-muted)' }}>
                          {npc.role || 'Template'} · VG {npc.stats.vigorMax} · AP {npc.stats.apMax} · EVA {npc.stats.eva} · REF {npc.attributes.ref}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        <select
                          value={npcAddSide[npc.id] || 'enemy'}
                          onChange={(e) => setNpcAddSide((p) => ({ ...p, [npc.id]: e.target.value as CombatantSide }))}
                          className="rev-input px-2 py-1 text-xs font-bold"
                        >
                          <option value="enemy">Enemy</option>
                          <option value="ally">Ally</option>
                        </select>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={npcAddCount[npc.id] || 1}
                          onChange={(e) => setNpcAddCount((p) => ({ ...p, [npc.id]: Math.max(1, Number(e.target.value) || 1) }))}
                          className="w-12 rev-input px-1.5 py-1 text-xs text-center tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() => handleStageQuickTemplate(npc)}
                          className="rev-btn-primary px-3 py-1 text-xs font-bold"
                        >
                          + Quick Add
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Staged Quick-Add NPCs */}
              {stagedNpcs.length > 0 && (
                <div className="pt-2 border-t rev-divider-subtle space-y-2">
                  <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--rev-text-muted)' }}>
                    Staged Temporary Creatures (Cleared on Encounter End)
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {stagedNpcs.map((item, idx) => (
                      <div key={idx} className="rev-card px-3 py-1.5 flex items-center gap-2 text-xs">
                        <span className={`font-bold uppercase text-[10px] ${item.side === 'ally' ? 'text-sky-300' : 'text-red-400'}`}>
                          {item.side === 'ally' ? 'Ally' : 'Enemy'}
                        </span>
                        <span className="font-bold text-gray-100">
                          {item.count > 1 ? `${item.count}× ` : ''}{item.npc.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => setStagedNpcs((prev) => prev.filter((_, i) => i !== idx))}
                          className="rev-icon-btn rev-icon-btn-danger text-sm"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Start Encounter Box */}
            <div className="sheet-panel p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--rev-text-muted)' }}>
                  Actor Selection
                </div>
                <p className="text-xs" style={{ color: 'var(--rev-text-secondary)' }}>
                  Choose any staged combatant to act. The next actor is never predetermined.
                </p>
              </div>

              <button
                type="button"
                onClick={handleStartCombat}
                disabled={
                  selectedPcIds.size === 0 &&
                  selectedConstructCount === 0 &&
                  selectedPartyNpcCount === 0 &&
                  stagedNpcs.length === 0
                }
                className="rev-btn-primary px-6 py-3 font-bold text-sm shadow-sm disabled:opacity-40 shrink-0"
              >
                Start Combat Encounter →
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* ========================= ACTIVE COMBAT VIEW ========================= */
        <div className="space-y-5">
          {/* Round & Actor Banner */}
          <div className="sheet-panel p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="rev-inset px-4 py-2 text-center">
                <div className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--rev-text-muted)' }}>
                  Round
                </div>
                <div className="font-spectral font-bold text-2xl leading-none tabular-nums" style={{ color: 'var(--rev-text-bright)' }}>
                  {encounter.round}
                </div>
              </div>

              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--rev-accent-text)' }}>
                  {activeCombatant ? (activeCombatant.side === 'ally' ? 'Allied Actor' : 'Enemy Actor') : 'No Actor Selected'}
                </div>
                <div className="font-spectral font-bold text-xl" style={{ color: 'var(--rev-text-bright)' }}>
                  {activeCombatant ? activeCombatant.name : 'Select Combatant'}
                </div>
                <div className="text-xs" style={{ color: 'var(--rev-text-muted)' }}>
                  Choose any combatant as actor, regardless of side.
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setAddReinforcementOpen(true)}
                className="h-10 min-w-36 px-4 inline-flex items-center justify-center rev-btn-secondary text-xs sm:text-sm font-bold whitespace-nowrap"
              >
                + Add Combatant
              </button>
              <button
                type="button"
                onClick={handleNextTurn}
                disabled={!activeCombatant}
                className="h-10 min-w-36 px-4 inline-flex items-center justify-center rev-btn-primary text-xs sm:text-sm font-bold shadow-sm whitespace-nowrap disabled:opacity-40"
              >
                {activeCombatant ? 'Complete Actor Turn' : 'Select Actor'}
              </button>
              {(isLeader || encounter.combatants.length > 0) && (
                <button
                  type="button"
                  onClick={handleEndCombat}
                  className="h-10 min-w-36 px-4 inline-flex items-center justify-center rev-btn-danger text-xs sm:text-sm font-bold whitespace-nowrap"
                >
                  End Combat
                </button>
              )}
            </div>
          </div>

          <div className="xl:hidden flex items-center p-0.5 rev-inset">
            <button
              type="button"
              onClick={() => setMobileCombatSide('ally')}
              className={`flex-1 h-9 px-3 text-xs font-bold uppercase tracking-wider transition-colors flex items-center justify-center truncate ${
                mobileCombatSide === 'ally' ? 'rev-btn-primary shadow-sm' : 'opacity-75 hover:opacity-100'
              }`}
              style={mobileCombatSide === 'ally' ? undefined : { color: 'var(--rev-text-secondary)' }}
            >
              Allies ({allies.filter((c) => !c.hasActed).length}/{allies.length})
            </button>
            <button
              type="button"
              onClick={() => setMobileCombatSide('enemy')}
              className={`flex-1 h-9 px-3 text-xs font-bold uppercase tracking-wider transition-colors flex items-center justify-center truncate ${
                mobileCombatSide === 'enemy' ? 'rev-btn-primary shadow-sm' : 'opacity-75 hover:opacity-100'
              }`}
              style={mobileCombatSide === 'enemy' ? undefined : { color: 'var(--rev-text-secondary)' }}
            >
              Enemies ({enemies.filter((c) => !c.hasActed).length}/{enemies.length})
            </button>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
            {/* Allies vs Enemies */}
            <div className={`space-y-3 ${mobileCombatSide === 'ally' ? '' : 'hidden xl:block'}`}>
              <div className="flex items-center justify-between border-b rev-divider pb-1.5">
                <h3 className="font-spectral font-bold text-lg text-sky-300">
                {partyName} ({allies.filter((c) => !c.hasActed).length}/{allies.length} unacted)
                </h3>
              </div>
              {allies.length === 0 ? (
                <div className="sheet-panel p-6 text-center text-xs italic" style={{ color: 'var(--rev-text-muted)' }}>
                  No allied combatants.
                </div>
              ) : (
                allies.map(renderCombatantCard)
              )}
            </div>

            <div className={`space-y-3 ${mobileCombatSide === 'enemy' ? '' : 'hidden xl:block'}`}>
              <div className="flex items-center justify-between border-b rev-divider pb-1.5">
                <h3 className="font-spectral font-bold text-lg text-red-400">
                  Enemies ({enemies.filter((c) => !c.hasActed).length}/{enemies.length} unacted)
                </h3>
              </div>
              {enemies.length === 0 ? (
                <div className="sheet-panel p-6 text-center text-xs italic" style={{ color: 'var(--rev-text-muted)' }}>
                  No enemy combatants.
                </div>
              ) : (
                enemies.map(renderCombatantCard)
              )}
            </div>
          </div>

          <aside className="sheet-panel p-4 min-w-0 flex flex-col gap-3">
              <div className="rev-segmented grid grid-cols-3 p-0.5 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setActivityPanelTab('combat')}
                  className={`flex-1 px-2.5 py-1.5 rounded transition-colors ${
                    activityPanelTab === 'combat' ? 'rev-segmented-active' : 'hover:opacity-80'
                  }`}
                  style={activityPanelTab !== 'combat' ? { color: 'var(--rev-text-muted)' } : undefined}
                >
                  Combat Log
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActivityPanelTab('chat');
                    onPartyChatTabChange('chat');
                  }}
                  className={`flex-1 px-2.5 py-1.5 rounded transition-colors ${
                    activityPanelTab === 'chat' ? 'rev-segmented-active' : 'hover:opacity-80'
                  }`}
                  style={activityPanelTab !== 'chat' ? { color: 'var(--rev-text-muted)' } : undefined}
                >
                  Party Chat
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActivityPanelTab('party-log');
                    onPartyChatTabChange('log');
                  }}
                  className={`flex-1 px-2.5 py-1.5 rounded transition-colors ${
                    activityPanelTab === 'party-log' ? 'rev-segmented-active' : 'hover:opacity-80'
                  }`}
                  style={activityPanelTab !== 'party-log' ? { color: 'var(--rev-text-muted)' } : undefined}
                >
                  Party Log
                </button>
              </div>

              <div className={`min-h-64 max-h-[calc(100vh-18rem)] overflow-y-auto space-y-1.5 pr-1 custom-scrollbar text-xs ${
                activityPanelTab === 'combat' ? '' : 'hidden'
              }`}>
                  {encounter.logs.length === 0 ? (
                    <p className="text-center italic py-8" style={{ color: 'var(--rev-text-muted)' }}>
                      No combat events logged yet.
                    </p>
                  ) : (
                    encounter.logs.map((entry) => (
                      <div
                        key={entry.id}
                        className={`px-2.5 py-2 rounded bg-black/25 border border-gray-800 ${
                          entry.tone === 'damage'
                            ? 'text-red-300'
                            : entry.tone === 'hit'
                            ? 'text-emerald-300'
                            : entry.tone === 'miss'
                            ? 'text-red-300'
                            : 'text-gray-300'
                        }`}
                      >
                        <span className="font-bold text-gray-500 mr-2">[R{entry.round}]</span>
                        {entry.text}
                      </div>
                    ))
                  )}
              </div>
              <div className={`min-w-0 ${activityPanelTab === 'chat' || activityPanelTab === 'party-log' ? '' : 'hidden'}`}>
                {partyChat}
              </div>
          </aside>
        </div>
      )}

      {/* ========================= ATTACK RESOLVER MODAL ========================= */}
      {attackModal && (() => {
        const attacker = encounter.combatants.find((c) => c.id === attackModal.attackerId);
        if (!attacker) return null;
        const canResolveAttack = attackModal.ability
          ? canUseCombatAbility(attacker, attackModal.ability)
          : isCombatantActiveInTurn(encounter, attacker);
        const attackAbilities = attacker.abilities.filter((a) => a.type === 'attack');
        const weapons = attacker.equipmentList.filter(
          (e) => e.slot === 'mainHand' || e.slot === 'offHand' || (e.dmg && String(e.dmg).trim() !== '')
        );
        const potentialTargets = encounter.combatants.filter((c) => c.id !== attacker.id);
        const rangedModifier = attackModal.isRanged
          ? attackModal.distanceMod + attackModal.coverMod + attackModal.speedMod
          : 0;
        const modifiers = calculateCombatAttackModifiers({
          attacker,
          ability: attackModal.ability,
          isRanged: attackModal.isRanged,
          flankingExtraEnemies: attackModal.flanking,
          rangedModifier,
          extraAcc: attackModal.extraAcc,
          extraDmg: attackModal.extraDmg,
        });
        return createPortal(
          <div
            className="fixed inset-0 z-[240] rev-backdrop flex items-center justify-center p-3 sm:p-4"
            onClick={() => setAttackModal(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              className="sheet-modal max-w-2xl w-full max-h-[90dvh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-150"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex justify-between items-center p-4 border-b rev-divider rev-inset-soft shrink-0">
                <div>
                  <h3 className="font-spectral font-bold text-xl" style={{ color: 'var(--rev-text-bright)' }}>
                    Resolve Attack — {attacker.name}
                  </h3>
                  <p className="text-[11px]" style={{ color: 'var(--rev-text-muted)' }}>
                    3d6 + Class Rank ({attacker.classRank}) + ACC ({attacker.acc >= 0 ? `+${attacker.acc}` : attacker.acc}) + Mods vs Target EVA
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAttackModal(null)}
                  className="rev-icon-btn rev-icon-btn-edit text-xl"
                  aria-label="Close"
                >
                  ×
                </button>
              </div>

              <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1 min-h-0 custom-scrollbar">
                {/* Ability & Weapon Selection */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--rev-text-muted)' }}>
                    Attack Ability
                    <select
                      value={attackModal.ability?.id || attackAbilities[0]?.id || ''}
                      onChange={(e) => {
                        const chosen = attackAbilities.find((a) => a.id === e.target.value) || null;
                        setAttackModal((prev) => (prev ? { ...prev, ability: chosen } : prev));
                      }}
                      className="rev-input px-2.5 py-2 text-xs font-bold"
                    >
                      {attackAbilities.map((ab) => (
                        <option key={ab.id} value={ab.id}>
                          {ab.name} ({ab.acc || '+0'} ACC, {ab.dmg || '+0'} DMG, {ab.snCost} SN)
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--rev-text-muted)' }}>
                    Weapon ({attacker.mainHandMode} Mode)
                    <select
                      value={attackModal.weaponId}
                      onChange={(e) => setAttackModal((prev) => (prev ? { ...prev, weaponId: e.target.value } : prev))}
                      className="rev-input px-2.5 py-2 text-xs font-bold"
                    >
                      <option value="unarmed">Unarmed / Ability Only (0 DMG)</option>
                      {weapons.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({parseWeaponDamage(w.dmg, attacker.mainHandMode)} DMG)
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" aria-live="polite">
                  <div
                    className="rounded-lg border-2 p-3.5 space-y-1"
                    style={{ borderColor: 'var(--rev-accent-border)', backgroundColor: 'var(--rev-accent-soft)' }}
                  >
                    <Tooltip
                      text={`Base ACC (${formatSignedModifier(modifiers.baseAcc)}) + Ability ACC (${formatSignedModifier(modifiers.abilityAccMod)}) + Flanking ACC (${formatSignedModifier(modifiers.flankAcc)}) + Ranged ACC (${formatSignedModifier(modifiers.rangedAcc)}) + Bonus ACC (${formatSignedModifier(modifiers.extraAcc)}) - Status Penalty (${modifiers.statusPenalty}) - Armour Penalty (${modifiers.armourPenalty})`}
                      inline
                      noBorder
                    >
                      <div className="text-[11px] font-bold uppercase tracking-widest cursor-help" style={{ color: 'var(--rev-accent-text)' }}>
                        Total ACC Modifier
                      </div>
                    </Tooltip>
                    <div className="text-4xl leading-none font-sans font-bold tabular-nums" style={{ color: 'var(--rev-accent-text)' }}>
                      {formatSignedModifier(modifiers.totalAccMod)}
                    </div>
                  </div>

                  <div className="rev-keep-color rounded-lg border-2 border-red-600/80 bg-red-950/60 p-3.5 space-y-1">
                    <Tooltip
                      text={`Ability DMG (${formatSignedModifier(modifiers.abilityDmgMod)}) + Bonus DMG (${formatSignedModifier(modifiers.extraDmg)}) - Feeble Penalty (${modifiers.feeblePenalty})`}
                      inline
                      noBorder
                    >
                      <span className="text-[11px] font-bold uppercase tracking-widest text-red-200 cursor-help">
                        Total DMG Modifier
                      </span>
                    </Tooltip>
                    <div className="text-4xl leading-none font-sans font-bold tabular-nums text-red-100">
                      {formatSignedModifier(modifiers.totalDmgMod)}
                    </div>
                  </div>
                </div>

                {/* Flanking, Ranged & Custom Modifiers */}
                <div className="rev-inset p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--rev-text-muted)' }}>
                        Flanking (+1 per extra enemy):
                      </span>
                      {[0, 1, 2, 3, 4].map((val) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setAttackModal((p) => (p ? { ...p, flanking: val } : p))}
                          className={`px-2 py-0.5 rounded text-xs font-bold tabular-nums ${
                            attackModal.flanking === val ? 'rev-btn-primary' : 'rev-btn-secondary'
                          }`}
                        >
                          +{val}
                        </button>
                      ))}
                    </div>

                    <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={attackModal.isRanged}
                        onChange={(e) => setAttackModal((p) => (p ? { ...p, isRanged: e.target.checked } : p))}
                        style={{ accentColor: 'var(--rev-accent)' }}
                      />
                      <span>Ranged Attack</span>
                    </label>
                  </div>

                  {attackModal.isRanged && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t rev-divider-subtle animate-in fade-in slide-in-from-top-2 duration-200">
                      <select
                        value={attackModal.distanceMod}
                        onChange={(e) => setAttackModal((p) => (p ? { ...p, distanceMod: Number(e.target.value) } : p))}
                        className="rev-input px-2 py-1.5 text-xs"
                      >
                        <option value={0}>Effective Range (+0)</option>
                        <option value={-3}>Too Close (-3 ACC)</option>
                        <option value={-2}>Too Far (-2 ACC)</option>
                      </select>
                      <select
                        value={attackModal.coverMod}
                        onChange={(e) => setAttackModal((p) => (p ? { ...p, coverMod: Number(e.target.value) } : p))}
                        className="rev-input px-2 py-1.5 text-xs"
                      >
                        <option value={0}>No Cover (+0)</option>
                        <option value={-1}>Half Cover (-1 ACC)</option>
                        <option value={-2}>3/4 Cover (-2 ACC)</option>
                        <option value={-3}>Full Cover (-3 ACC)</option>
                      </select>
                      <select
                        value={attackModal.speedMod}
                        onChange={(e) => setAttackModal((p) => (p ? { ...p, speedMod: Number(e.target.value) } : p))}
                        className="rev-input px-2 py-1.5 text-xs"
                      >
                        <option value={0}>Stationary (+0)</option>
                        <option value={-1}>Fast &gt;4 tiles (-1 ACC)</option>
                        <option value={-3}>Incredibly Fast (-3 ACC)</option>
                      </select>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <label className="flex items-center justify-between bg-black/25 px-3 py-1.5 rounded border border-gray-700/50 text-xs font-bold">
                      <span>Bonus ACC Mod</span>
                      <input
                        type="number"
                        value={attackModal.extraAcc}
                        onChange={(e) => setAttackModal((p) => (p ? { ...p, extraAcc: Number(e.target.value) || 0 } : p))}
                        className="w-16 rev-input px-2 py-1 text-center tabular-nums"
                      />
                    </label>
                    <label className="flex items-center justify-between bg-black/25 px-3 py-1.5 rounded border border-gray-700/50 text-xs font-bold">
                      <span>Bonus DMG Mod</span>
                      <input
                        type="number"
                        value={attackModal.extraDmg}
                        onChange={(e) => setAttackModal((p) => (p ? { ...p, extraDmg: Number(e.target.value) || 0 } : p))}
                        className="w-16 rev-input px-2 py-1 text-center tabular-nums"
                      />
                    </label>
                  </div>
                </div>

                {/* Multi-Target Selection */}
                <div className="space-y-2">
                  <span className="text-[11px] font-bold uppercase tracking-widest" style={{ color: 'var(--rev-text-muted)' }}>
                    Targets ({attackModal.targetIds.length} selected)
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:max-h-40 sm:overflow-y-auto sm:pr-1 custom-scrollbar">
                    {potentialTargets.map((t) => {
                      const isSel = attackModal.targetIds.includes(t.id);
                      const effEva = getEffectiveEva(t);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() =>
                            setAttackModal((prev) => {
                              if (!prev) return prev;
                              const exists = prev.targetIds.includes(t.id);
                              return {
                                ...prev,
                                targetIds: exists ? prev.targetIds.filter((id) => id !== t.id) : [...prev.targetIds, t.id],
                              };
                            })
                          }
                          className="p-2.5 border text-left flex items-center justify-between gap-2 transition-colors"
                          style={{
                            borderRadius: 'var(--rev-radius-control)',
                            backgroundColor: isSel ? 'var(--rev-accent-soft)' : 'var(--rev-surface-inset)',
                            borderColor: isSel ? 'var(--rev-accent-border)' : 'var(--rev-border-subtle)',
                          }}
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-xs truncate" style={{ color: 'var(--rev-text-bright)' }}>
                              {t.name}
                            </div>
                            <div className="text-[10px] tabular-nums" style={{ color: 'var(--rev-text-muted)' }}>
                              EVA {effEva} · AP {t.ap} · VG {t.vigor}/{t.vigorMax}{t.tmv > 0 ? ` (+${t.tmv} TVG)` : ''}
                            </div>
                          </div>
                          <span className={`text-[10px] font-bold uppercase ${t.side === 'ally' ? 'text-sky-300' : 'text-red-400'}`}>
                            {t.side}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

              </div>

              <div className="flex gap-3 p-4 border-t rev-divider shrink-0">
                <button
                  type="button"
                  onClick={runAttackRoll}
                  disabled={attackModal.targetIds.length === 0 || !canResolveAttack}
                  className="flex-1 py-2.5 font-bold text-sm rev-btn-secondary disabled:opacity-40"
                >
                  Roll 3d6 Attack
                </button>
              </div>
            </div>
          </div>,
          document.body
        );
      })()}

      {combatRollOverlay && (
        <DiscoRollOverlay
          session={combatRollOverlay.session}
          charName={combatRollOverlay.charName}
          currentStrain={combatRollOverlay.currentStrain}
          strainMaxVal={combatRollOverlay.strainMaxVal}
          exertStrainCost={Math.max(1, Math.ceil(combatRollOverlay.strainMaxVal * 0.25))}
          currentDp={combatRollOverlay.currentDp}
          namedConvictions={combatRollOverlay.namedConvictions}
          readOnly={false}
          combatResult={attackModal && combatRollOverlay.session.category === 'combat'
            ? (() => {
                const resolution = resolveAttackSession(combatRollOverlay.session, attackModal);
                return resolution ? <CombatRollOutcomeSummary resolution={resolution} /> : null;
              })()
            : undefined}
          acceptLabel={attackModal ? 'Apply Damage & Spend Action' : undefined}
          onExertDie={(dieId) => {
            setCombatRollOverlay((prev) => prev ? {
              ...prev,
              session: exertDieInSession(prev.session, dieId, Math.max(1, Math.ceil(prev.strainMaxVal * 0.25))),
              currentStrain: prev.currentStrain + Math.max(1, Math.ceil(prev.strainMaxVal * 0.25)),
            } : prev);
          }}
          onSpendDestiny={(conviction) => {
            setCombatRollOverlay((prev) => prev ? {
              ...prev,
              session: applyDestinyToSession(prev.session, conviction),
              currentDp: Math.max(0, prev.currentDp - 1),
            } : prev);
          }}
          onAccept={(session) => {
            if (attackModal) {
              const resolution = resolveAttackSession(session, attackModal);
              if (resolution) void applyAttackResolution(resolution);
            }
            setCombatRollOverlay(null);
          }}
        />
      )}

      {/* ========================= ADD REINFORCEMENT MODAL ========================= */}
      {addReinforcementOpen && createPortal(
        <div
          className="fixed inset-0 z-[230] rev-backdrop flex items-center justify-center p-4"
          onClick={() => setAddReinforcementOpen(false)}
        >
          <div
            className="sheet-modal max-w-lg w-full max-h-[82vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-center p-4 border-b rev-divider rev-inset-soft">
              <h3 className="font-spectral font-bold text-lg" style={{ color: 'var(--rev-text-bright)' }}>
                Add Combatant Mid-Encounter
              </h3>
              <button type="button" onClick={() => setAddReinforcementOpen(false)} className="rev-icon-btn rev-icon-btn-edit text-xl" aria-label="Close">
                ×
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-4">
              {equippedConstructOptions.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--rev-accent-text)' }}>
                    Equipped Constructs ({equippedConstructOptions.length} · Owner Turn)
                  </div>
                  {equippedConstructOptions.map(({ ownerEntry, construct }) => {
                    const alreadyInCombat = encounter.combatants.some(
                      (c) =>
                        c.kind === 'construct' &&
                        c.ownerCharacterId === ownerEntry.character_id &&
                        c.constructItemId === construct.item.id
                    );
                    const cName = construct.item.customName || construct.item.name;
                    return (
                      <div key={construct.entityId} className="rev-inset p-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-sm truncate" style={{ color: 'var(--rev-text-bright)' }}>
                            {cName} <span className="text-xs font-normal" style={{ color: 'var(--rev-text-muted)' }}>({ownerEntry.character.name})</span>
                          </div>
                          <div className="text-[11px] tabular-nums" style={{ color: 'var(--rev-text-muted)' }}>
                            VG {construct.state.vigor}/{construct.spec.vigorMax} · EVA {construct.spec.eva} · AP {construct.state.ap}/{construct.spec.apMax} · {construct.spec.range || 'C'}
                          </div>
                        </div>
                        {alreadyInCombat ? (
                          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded border" style={{ borderColor: 'var(--rev-border)', color: 'var(--rev-text-muted)' }}>
                            In Combat
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                const created = buildCombatantFromConstruct(ownerEntry.character, construct, 'ally', getAbilities);
                                commitEncounter((p) => ({ ...p, combatants: [...p.combatants, created] }));
                                setAddReinforcementOpen(false);
                              }}
                              className="rev-btn-secondary px-2.5 py-1 text-xs font-bold"
                            >
                              + Ally
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const created = buildCombatantFromConstruct(ownerEntry.character, construct, 'enemy', getAbilities);
                                commitEncounter((p) => ({ ...p, combatants: [...p.combatants, created] }));
                                setAddReinforcementOpen(false);
                              }}
                              className="rev-btn-primary px-2.5 py-1 text-xs font-bold"
                            >
                              + Enemy
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {isLeader && partyNpcs.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--rev-accent-text)' }}>
                    Party NPC Storage ({partyNpcs.length} · Synced)
                  </div>
                  {partyNpcs.map((npc) => {
                    const alreadyInCombat = encounter.combatants.some(
                      (c) => c.kind === 'npc' && c.sourceNpcId === npc.id
                    );
                    return (
                      <div key={npc.id} className="rev-inset p-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-sm truncate" style={{ color: 'var(--rev-text-bright)' }}>
                            {npc.name}
                          </div>
                          <div className="text-[11px] tabular-nums" style={{ color: 'var(--rev-text-muted)' }}>
                            VG {npc.trackers?.vigor ?? npc.stats.vigorMax}/{npc.stats.vigorMax} · EVA {npc.stats.eva} · AP {npc.trackers?.ap ?? npc.stats.apMax}
                          </div>
                        </div>
                        {alreadyInCombat ? (
                          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded border" style={{ borderColor: 'var(--rev-border)', color: 'var(--rev-text-muted)' }}>
                            In Combat
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                const created = buildCombatantFromNpc(npc, 'ally', undefined, getAbilities);
                                commitEncounter((p) => ({ ...p, combatants: [...p.combatants, created] }));
                                setAddReinforcementOpen(false);
                              }}
                              className="rev-btn-secondary px-2.5 py-1 text-xs font-bold"
                            >
                              + Ally
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const created = buildCombatantFromNpc(npc, 'enemy', undefined, getAbilities);
                                commitEncounter((p) => ({ ...p, combatants: [...p.combatants, created] }));
                                setAddReinforcementOpen(false);
                              }}
                              className="rev-btn-primary px-2.5 py-1 text-xs font-bold"
                            >
                              + Enemy
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {personalNpcs.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--rev-text-muted)' }}>
                    Personal Templates ({personalNpcs.length} · Quick Add · Encounter Only)
                  </div>
                  {personalNpcs.map((npc) => (
                    <div key={npc.id} className="rev-inset p-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-sm truncate" style={{ color: 'var(--rev-text-bright)' }}>
                          {npc.name}
                        </div>
                        <div className="text-[11px] tabular-nums" style={{ color: 'var(--rev-text-muted)' }}>
                          VG {npc.stats.vigorMax} · EVA {npc.stats.eva} · AP {npc.stats.apMax}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const created = buildCombatantFromNpc({ ...npc, partyId: undefined }, 'ally', undefined, getAbilities);
                            commitEncounter((p) => ({ ...p, combatants: [...p.combatants, created] }));
                            setAddReinforcementOpen(false);
                          }}
                          className="rev-btn-secondary px-2.5 py-1 text-xs font-bold"
                        >
                          + Ally
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const created = buildCombatantFromNpc({ ...npc, partyId: undefined }, 'enemy', undefined, getAbilities);
                            commitEncounter((p) => ({ ...p, combatants: [...p.combatants, created] }));
                            setAddReinforcementOpen(false);
                          }}
                          className="rev-btn-primary px-2.5 py-1 text-xs font-bold"
                        >
                          + Enemy
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleAddQuickCombatant} className="border-t rev-divider pt-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
                <input
                  type="text"
                  value={quickName}
                  onChange={(e) => setQuickName(e.target.value)}
                  placeholder="Quick Name"
                  className="rev-input px-2 py-1.5 text-xs sm:col-span-2"
                  required
                />
                <select
                  value={quickSide}
                  onChange={(e) => setQuickSide(e.target.value as CombatantSide)}
                  className="rev-input px-2 py-1.5 text-xs font-bold"
                >
                  <option value="enemy">Enemy</option>
                  <option value="ally">Ally</option>
                </select>
                <button type="submit" className="rev-btn-primary px-3 py-1.5 text-xs font-bold">
                  + Quick Add
                </button>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
