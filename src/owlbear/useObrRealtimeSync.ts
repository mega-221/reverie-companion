import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import OBR, { type Image, type Item } from '@owlbear-rodeo/sdk';
import { supabase } from '../supabase';
import { useCompendium } from '../CompendiumContext';
import { useTheme } from '../theme/ThemeContext';
import { dpMax, strainMax, vigorMax, apMax } from '../calc';
import type {
  Character,
  CharacterData,
  CombatEncounterState,
  CustomNpc,
  Party,
  PartyNpcVitalsSyncPayload,
  PartyVitalsSyncPayload,
} from '../types';
import { safeCharacterData, saveAndMirrorCharacter } from '../utils/characterSync';
import {
  createPartyNpc,
  ensureNpcTrackers,
  getNumberedNpcInstanceName,
  normalizeNpc,
  subscribeAccountNpcTemplates,
  syncLoadNpcsFromCloud,
  syncLoadPartyNpcsFromCloud,
  syncUpsertNpcToCloud,
  syncUpsertPartyNpcToCloud,
  upsertNpc,
} from '../utils/npcStorage';
import {
  acquireSharedChannel,
  sendSharedOrEphemeralBroadcast,
  type PostgresChangeSpec,
} from '../utils/realtimeChannelManager';
import {
  applyVitalTrackerDelta,
  buildCharacterVitalsPayload,
  buildNpcVitalsPayload,
} from '../utils/vitalMath';
import {
  buildConstructEntityId,
  getEquippedConstructs,
  parseConstructEntityId,
  updateCharacterConstructVital,
} from '../utils/constructs';
import { normalizeFolderName } from '../utils/folderOrganizer';
import { getCombatStorageKey, normalizeCombatEncounter } from '../utils/combatTrackerState';
import {
  fetchAccessibleUserParties,
  fetchEnrichedPartyCharacters,
  type SharedPartyCharacterRow,
} from '../utils/partyData';
import { setupObrContextMenu } from './contextMenu';
import {
  SCENE_PARTY_META_KEY,
  SCENE_VITALS_POSITION_META_KEY,
  TOKEN_LINK_META_KEY,
} from './constants';
import { parsePartyIdFromLink } from './partyLink';
import {
  removeCanvasVitalsForToken,
  readTokenLink,
  readVitalBarMeta,
  syncCanvasTokenVitals,
} from './tokenVitalsRenderer';
import type {
  AssignableEntityEntry,
  LinkedTokenInfo,
  ObrVitalsSnapshot,
  TokenCharacterLink,
  TokenEntityKind,
  VitalKind,
  VitalsBarPosition,
  VitalsPositionMode,
} from './types';
import {
  applyPartyNpcVitalsPayload,
  applyPartyVitalsPayload,
  computeCombatOutlineMap,
  extractVitalsFromCharacter,
  extractVitalsFromConstruct,
  extractVitalsFromNpc,
} from './vitalsFormatter';

const LOCAL_PARTY_STORAGE_KEY = 'reverie_obr_party_link_v1';
const LOCAL_VITALS_POS_STORAGE_KEY = 'reverie_obr_vitals_pos_v1';
const OBR_FAST_CACHE_STORAGE_KEY = 'reverie_obr_fast_cache_v1';

type ObrFastCache = {
  userId: string;
  partyId: string;
  partyName: string;
  partyOwnerId: string;
  isPartyLeader: boolean;
  vitals: Array<[string, ObrVitalsSnapshot]>;
  editableIds: string[];
  combatEncounter?: CombatEncounterState | null;
  updatedAt: string;
};

function readCachedSupabaseUser(): User | null {
  if (typeof window === 'undefined') return null;
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !/^sb-.*-auth-token$/.test(key)) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as {
        user?: User;
        currentSession?: { user?: User };
      };
      const candidate = parsed?.user ?? parsed?.currentSession?.user ?? null;
      if (candidate?.id) {
        return candidate;
      }
    }
  } catch {
    // ignore cache parse errors
  }
  return null;
}

function readStoredCombatEncounter(partyId: string | null): CombatEncounterState | null {
  if (typeof window === 'undefined' || !partyId) return null;
  try {
    const raw = window.localStorage.getItem(getCombatStorageKey(partyId));
    if (!raw) return null;
    return normalizeCombatEncounter(JSON.parse(raw));
  } catch {
    return null;
  }
}

function readObrFastCache(userId: string | null, partyId: string | null): ObrFastCache | null {
  if (typeof window === 'undefined' || !userId || !partyId) return null;
  try {
    const raw = window.localStorage.getItem(OBR_FAST_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ObrFastCache;
    if (!parsed || parsed.userId !== userId || parsed.partyId !== partyId) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeObrFastCache(cache: ObrFastCache): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(OBR_FAST_CACHE_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

function readStoredPartyId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(LOCAL_PARTY_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function writeStoredPartyId(partyId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (partyId) {
      window.localStorage.setItem(LOCAL_PARTY_STORAGE_KEY, partyId);
    } else {
      window.localStorage.removeItem(LOCAL_PARTY_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function readStoredVitalsPosition(): VitalsBarPosition {
  if (typeof window === 'undefined') return 'bottom';
  try {
    const val = window.localStorage.getItem(LOCAL_VITALS_POS_STORAGE_KEY);
    return val === 'top' ? 'top' : 'bottom';
  } catch {
    return 'bottom';
  }
}

function writeStoredVitalsPosition(pos: VitalsBarPosition): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_VITALS_POS_STORAGE_KEY, pos);
  } catch {
    // ignore storage errors
  }
}

export type SceneTokenOption = {
  id: string;
  name: string;
  imageUrl?: string;
  link: TokenCharacterLink | null;
};

export function useObrRealtimeSync() {
  const { getEntryByName } = useCompendium();
  const { theme } = useTheme();
  const themeColorsRef = useRef(theme.colors);
  themeColorsRef.current = theme.colors;

  const [initialCachedUser] = useState<User | null>(() => readCachedSupabaseUser());
  const [initialPartyId] = useState<string | null>(() => readStoredPartyId());
  const [initialFastCache] = useState<ObrFastCache | null>(() =>
    readObrFastCache(initialCachedUser?.id ?? null, initialPartyId)
  );

  const [user, setUser] = useState<User | null>(initialCachedUser);
  const [username, setUsername] = useState<string>(() =>
    initialCachedUser?.user_metadata?.username
      ? String(initialCachedUser.user_metadata.username)
      : initialCachedUser?.email?.split('@')[0] || ''
  );
  const [authLoading, setAuthLoading] = useState(() => !initialCachedUser);

  const [obrAvailable] = useState(() => OBR.isAvailable);
  const [obrReady, setObrReady] = useState(() => OBR.isReady);
  const [sceneReady, setSceneReady] = useState(false);

  const [sceneTokens, setSceneTokens] = useState<SceneTokenOption[]>([]);
  const [selectedTokenIds, setSelectedTokenIds] = useState<string[]>([]);
  const [scenePartyId, setScenePartyIdState] = useState<string | null>(initialPartyId);
  const [universalPosition, setUniversalPositionState] = useState<VitalsBarPosition>(() =>
    readStoredVitalsPosition()
  );
  const [partyLinkError, setPartyLinkError] = useState<string | null>(null);

  const [userParties, setUserParties] = useState<Party[]>([]);
  const [linkedParty, setLinkedParty] = useState<Party | null>(() =>
    initialFastCache
      ? ({
          id: initialFastCache.partyId,
          name: initialFastCache.partyName,
          owner_id: initialFastCache.partyOwnerId,
        } as Party)
      : null
  );
  const [isPartyLeader, setIsPartyLeader] = useState(() =>
    Boolean(initialFastCache?.isPartyLeader)
  );
  const [assignableEntities, setAssignableEntities] = useState<AssignableEntityEntry[]>([]);
  const [cachedEditableIds, setCachedEditableIds] = useState<Set<string>>(
    () => new Set(initialFastCache?.editableIds ?? [])
  );
  const [accountNpcTemplates, setAccountNpcTemplates] = useState<CustomNpc[]>([]);
  const [accountNpcSyncError, setAccountNpcSyncError] = useState<string | null>(null);
  const [missingNpcTable, setMissingNpcTable] = useState(false);
  const [vitalsByCharId, setVitalsByCharId] = useState<Map<string, ObrVitalsSnapshot>>(() =>
    initialFastCache ? new Map(initialFastCache.vitals) : new Map()
  );
  const [combatEncounter, setCombatEncounter] = useState<CombatEncounterState | null>(
    () =>
      readStoredCombatEncounter(initialPartyId) ??
      (initialFastCache?.combatEncounter
        ? normalizeCombatEncounter(initialFastCache.combatEncounter)
        : null)
  );
  const [loadingData, setLoadingData] = useState(() =>
    Boolean(initialCachedUser && initialPartyId && !initialFastCache)
  );
  const [dataError, setDataError] = useState<string | null>(null);

  const combatOutlineByEntityId = useMemo(
    () => computeCombatOutlineMap(combatEncounter),
    [combatEncounter]
  );

  const clientSessionIdRef = useRef(
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `obr-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
  const localSenderTokenRef = useRef<symbol>(Symbol('obr-realtime'));
  const charsByIdRef = useRef<Map<string, Character>>(new Map());
  const npcsByIdRef = useRef<Map<string, CustomNpc>>(new Map());
  const vitalsByCharIdRef = useRef<Map<string, ObrVitalsSnapshot>>(vitalsByCharId);
  vitalsByCharIdRef.current = vitalsByCharId;
  const universalPositionRef = useRef<VitalsBarPosition>(universalPosition);
  universalPositionRef.current = universalPosition;
  const isPartyLeaderRef = useRef(isPartyLeader);
  isPartyLeaderRef.current = isPartyLeader;
  const combatOutlineRef = useRef(combatOutlineByEntityId);
  combatOutlineRef.current = combatOutlineByEntityId;
  const lastTokenSurfaceKeyRef = useRef<string>('');

  // Resolve display username matching App.tsx
  useEffect(() => {
    if (!user) {
      setUsername('');
      return;
    }
    supabase
      .from('profiles')
      .select('username')
      .eq('id', user.id)
      .single()
      .then(({ data }) => {
        if (data?.username) {
          setUsername(data.username);
        } else if (user.user_metadata?.username) {
          setUsername(String(user.user_metadata.username));
        } else {
          setUsername(user.email?.split('@')[0] || 'Adventurer');
        }
      });
  }, [user]);

  // 1. Supabase Auth session
  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setUser(data.session?.user ?? null);
      setAuthLoading(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setUser(session?.user ?? null);
      setAuthLoading(false);
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  // 2. Owlbear SDK Ready + Context Menu + Scene & Selection listeners
  useEffect(() => {
    if (!OBR.isAvailable) return;

    let unsubSceneReady: (() => void) | undefined;
    let unsubItems: (() => void) | undefined;
    let unsubPlayer: (() => void) | undefined;
    let unsubSceneMeta: (() => void) | undefined;

    const refreshSceneSnapshot = async () => {
      try {
        const ready = await OBR.scene.isReady();
        setSceneReady(ready);
        if (!ready) {
          setSceneTokens([]);
          return;
        }
        const [items, selection, meta] = await Promise.all([
          OBR.scene.items.getItems<Image>(
            (item): item is Image => item.type === 'IMAGE' && !readVitalBarMeta(item)
          ),
          OBR.player.getSelection(),
          OBR.scene.getMetadata(),
        ]);
        const nextOptions = items.map((item) => ({
          id: item.id,
          name: item.name || 'Unnamed Token',
          imageUrl: item.image?.url,
          link: readTokenLink(item),
        }));
        lastTokenSurfaceKeyRef.current = items
          .map((item) =>
            [
              item.id,
              item.name || '',
              item.text?.plainText || '',
              Math.round(item.position.x),
              Math.round(item.position.y),
              item.scale.x,
              item.scale.y,
              item.visible ? 1 : 0,
              JSON.stringify(readTokenLink(item)),
            ].join(':')
          )
          .join('|');
        setSceneTokens(nextOptions);
        setSelectedTokenIds(selection ?? []);

        const rawParty = meta?.[SCENE_PARTY_META_KEY];
        if (typeof rawParty === 'string') {
          const trimmed = rawParty.trim();
          const nextId = trimmed || null;
          setScenePartyIdState(nextId);
          writeStoredPartyId(nextId);
        }

        const rawPos = meta?.[SCENE_VITALS_POSITION_META_KEY];
        if (rawPos === 'top' || rawPos === 'bottom') {
          universalPositionRef.current = rawPos;
          setUniversalPositionState(rawPos);
          writeStoredVitalsPosition(rawPos);
        }
      } catch {
        // ignore transient OBR scene transitions
      }
    };

    const initObr = async () => {
      setObrReady(true);
      await refreshSceneSnapshot();
      const isContextVitalsMode =
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('mode') === 'context-vitals';
      if (!isContextVitalsMode) {
        void setupObrContextMenu();
      }

      unsubSceneReady = OBR.scene.onReadyChange((ready) => {
        setSceneReady(ready);
        refreshSceneSnapshot();
      });

      unsubItems = OBR.scene.items.onChange((items: Item[]) => {
        const imageTokens = items.filter(
          (item): item is Image => item.type === 'IMAGE' && !readVitalBarMeta(item)
        );
        const surfaceKey = imageTokens
          .map((item) =>
            [
              item.id,
              item.name || '',
              item.text?.plainText || '',
              Math.round(item.position.x),
              Math.round(item.position.y),
              item.scale.x,
              item.scale.y,
              item.visible ? 1 : 0,
              JSON.stringify(readTokenLink(item)),
            ].join(':')
          )
          .join('|');

        if (surfaceKey === lastTokenSurfaceKeyRef.current) {
          return;
        }
        lastTokenSurfaceKeyRef.current = surfaceKey;

        setSceneTokens(
          imageTokens.map((item) => ({
            id: item.id,
            name: item.name || 'Unnamed Token',
            imageUrl: item.image?.url,
            link: readTokenLink(item),
          }))
        );
        syncCanvasTokenVitals(
          vitalsByCharIdRef.current,
          false,
          themeColorsRef.current,
          universalPositionRef.current,
          combatOutlineRef.current
        );
      });

      unsubPlayer = OBR.player.onChange((player) => {
        setSelectedTokenIds(player.selection ?? []);
      });

      unsubSceneMeta = OBR.scene.onMetadataChange((meta) => {
        const rawParty = meta?.[SCENE_PARTY_META_KEY];
        if (typeof rawParty === 'string') {
          const nextId = rawParty.trim() || null;
          setScenePartyIdState(nextId);
          writeStoredPartyId(nextId);
        }
        const rawPos = meta?.[SCENE_VITALS_POSITION_META_KEY];
        if (rawPos === 'top' || rawPos === 'bottom') {
          universalPositionRef.current = rawPos;
          setUniversalPositionState(rawPos);
          writeStoredVitalsPosition(rawPos);
        }
      });
    };

    if (OBR.isReady) {
      initObr();
    } else {
      OBR.onReady(() => {
        initObr();
      });
    }

    return () => {
      unsubSceneReady?.();
      unsubItems?.();
      unsubPlayer?.();
      unsubSceneMeta?.();
    };
  }, []);

  const refreshAccountNpcTemplates = useCallback(async () => {
    if (!user) {
      setAccountNpcTemplates([]);
      setAccountNpcSyncError(null);
      setMissingNpcTable(false);
      return;
    }
    const res = await syncLoadNpcsFromCloud(user.id);
    setAccountNpcTemplates(res.npcs);
    setMissingNpcTable(Boolean(res.missingNpcTable));
    setAccountNpcSyncError(res.status === 'synced' ? null : res.error || null);
  }, [user]);

  // 3. Load User Parties + Characters & Leader-only NPCs for the linked Party
  const loadReverieData = useCallback(async () => {
    if (!user) {
      setUserParties([]);
      setLinkedParty(null);
      setIsPartyLeader(false);
      setAssignableEntities([]);
      setAccountNpcTemplates([]);
      setAccountNpcSyncError(null);
      setMissingNpcTable(false);
      setVitalsByCharId(new Map());
      charsByIdRef.current = new Map();
      npcsByIdRef.current = new Map();
      return;
    }

    setLoadingData(true);
    setDataError(null);
    setPartyLinkError(null);

    try {
      const [{ activeParties: accessibleParties }, accountNpcResult] = await Promise.all([
        fetchAccessibleUserParties(user.id, user.email || ''),
        syncLoadNpcsFromCloud(user.id),
      ]);
      setUserParties(accessibleParties);
      setAccountNpcTemplates(accountNpcResult.npcs);
      setMissingNpcTable(Boolean(accountNpcResult.missingNpcTable));
      setAccountNpcSyncError(accountNpcResult.status === 'synced' ? null : accountNpcResult.error || null);

      if (!scenePartyId) {
        setLinkedParty(null);
        setIsPartyLeader(false);
        setAssignableEntities([]);
        setVitalsByCharId(new Map());
        charsByIdRef.current = new Map();
        npcsByIdRef.current = new Map();
        return;
      }

      // Resolve the linked party strictly by scenePartyId
      let targetParty = accessibleParties.find((p) => p.id === scenePartyId) ?? null;
      if (!targetParty) {
        const { data: fetchedParty, error: fetchPartyErr } = await supabase
          .from('parties')
          .select('*')
          .eq('id', scenePartyId)
          .maybeSingle();

        if (fetchPartyErr) {
          throw fetchPartyErr;
        }
        targetParty = (fetchedParty as Party | null) ?? null;
      }

      if (!targetParty) {
        setLinkedParty(null);
        setIsPartyLeader(false);
        setAssignableEntities([]);
        setVitalsByCharId(new Map());
        charsByIdRef.current = new Map();
        npcsByIdRef.current = new Map();
        setPartyLinkError(
          'Linked party could not be found or your account is not a member of it.'
        );
        return;
      }

      const leader = targetParty.owner_id === user.id;
      setLinkedParty(targetParty);
      setIsPartyLeader(leader);

      // Fetch characters belonging ONLY to the linked party
      const { data: sharedRows, error: sharedErr } = await supabase
        .from('party_characters')
        .select('*')
        .eq('party_id', scenePartyId);

      if (sharedErr) throw sharedErr;

      const sharedList = (sharedRows as SharedPartyCharacterRow[]) || [];
      const enrichedCharacters = await fetchEnrichedPartyCharacters(sharedList);

      const nextCharMap = new Map<string, Character>();
      const nextNpcMap = new Map<string, CustomNpc>();
      const nextVitalsMap = new Map<string, ObrVitalsSnapshot>();
      const nextEntities: AssignableEntityEntry[] = [];
      const seenEntityIds = new Set<string>();

      for (const enriched of enrichedCharacters) {
        const char = enriched.character;
        if (!char?.id || seenEntityIds.has(char.id)) continue;
        seenEntityIds.add(char.id);

        const normalizedData = safeCharacterData(char.data);
        const isOwned = char.user_id === user.id;
        const isAllowedEditor = Array.isArray(char.allowed_editors)
          ? char.allowed_editors.some((e) => e.user_id === user.id)
          : false;

        nextCharMap.set(char.id, char);
        nextVitalsMap.set(char.id, extractVitalsFromCharacter(char, getEntryByName));
        const charCanEdit = isOwned || isAllowedEditor || leader;
        nextEntities.push({
          id: char.id,
          entityKind: 'character',
          name: char.name || 'Unnamed Character',
          subtitle: `${normalizedData.identity.className || 'Adventurer'} · Tier ${normalizedData.progression.tier ?? 1}`,
          badge: isOwned ? 'Mine' : isAllowedEditor ? 'Editor' : 'Party PC',
          partyId: scenePartyId,
          canEdit: charCanEdit,
          character: char,
        });

        for (const eqConstruct of getEquippedConstructs(char, getEntryByName)) {
          if (seenEntityIds.has(eqConstruct.entityId)) continue;
          seenEntityIds.add(eqConstruct.entityId);
          nextVitalsMap.set(
            eqConstruct.entityId,
            extractVitalsFromConstruct(char, eqConstruct.item, eqConstruct.spec, eqConstruct.entityId)
          );
          nextEntities.push({
            id: eqConstruct.entityId,
            entityKind: 'construct',
            name: eqConstruct.item.customName || eqConstruct.item.name,
            subtitle: `${char.name || 'Character'}'s Construct · EVA ${eqConstruct.spec.eva} · MOV ${eqConstruct.spec.mov}`,
            badge: 'Construct',
            partyId: scenePartyId,
            canEdit: charCanEdit,
            ownerCharacterId: char.id,
            constructItemId: eqConstruct.item.id,
            character: char,
          });
        }
      }

      // Leader-only Party NPC Storage
      if (leader) {
        const partyNpcResult = await syncLoadPartyNpcsFromCloud(user.id, scenePartyId);
        for (const rawNpc of partyNpcResult.npcs) {
          const npc = ensureNpcTrackers({ ...rawNpc, partyId: scenePartyId });
          nextNpcMap.set(npc.id, npc);
          nextVitalsMap.set(npc.id, extractVitalsFromNpc(npc));
          nextEntities.push({
            id: npc.id,
            entityKind: 'npc',
            name: npc.name || 'Unnamed Creature',
            subtitle: `${npc.role || npc.className || 'Party NPC'} · Tier ${npc.tier ?? 1}`,
            badge: 'Party NPC',
            partyId: scenePartyId,
            canEdit: true,
            npc,
          });
        }
      }

      charsByIdRef.current = nextCharMap;
      npcsByIdRef.current = nextNpcMap;
      setAssignableEntities(nextEntities);
      setCachedEditableIds(new Set(nextEntities.filter((e) => e.canEdit).map((e) => e.id)));
      setVitalsByCharId(nextVitalsMap);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Failed to load party data.');
    } finally {
      setLoadingData(false);
    }
  }, [user, scenePartyId, getEntryByName]);

  useEffect(() => {
    loadReverieData();
  }, [loadReverieData]);

  // Keep combat state synced from local storage + local custom events in the same window/origin
  useEffect(() => {
    if (!scenePartyId) {
      setCombatEncounter(null);
      return;
    }
    const stored = readStoredCombatEncounter(scenePartyId);
    if (stored) {
      setCombatEncounter(stored);
    } else {
      const fast = readObrFastCache(user?.id ?? null, scenePartyId);
      setCombatEncounter(
        fast?.combatEncounter ? normalizeCombatEncounter(fast.combatEncounter) : null
      );
    }

    if (typeof window === 'undefined') return;
    const storageKey = getCombatStorageKey(scenePartyId);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== storageKey) return;
      try {
        setCombatEncounter(e.newValue ? normalizeCombatEncounter(JSON.parse(e.newValue)) : null);
      } catch {
        // ignore invalid storage payload
      }
    };
    const onLocalCombatUpdate = (e: Event) => {
      const detail = (
        e as CustomEvent<{ partyId?: string; encounter?: CombatEncounterState }>
      ).detail;
      if (detail?.partyId === scenePartyId && detail.encounter) {
        setCombatEncounter(normalizeCombatEncounter(detail.encounter));
      }
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('reverie:combat-local-update', onLocalCombatUpdate);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('reverie:combat-local-update', onLocalCombatUpdate);
    };
  }, [scenePartyId, user?.id]);

  // Persist lightweight fast cache for instant right-click context vitals rendering
  useEffect(() => {
    if (!user?.id || !scenePartyId || !linkedParty || linkedParty.id !== scenePartyId) return;
    const editableIds =
      assignableEntities.length > 0
        ? assignableEntities.filter((e) => e.canEdit).map((e) => e.id)
        : Array.from(cachedEditableIds);

    writeObrFastCache({
      userId: user.id,
      partyId: scenePartyId,
      partyName: linkedParty.name,
      partyOwnerId: linkedParty.owner_id,
      isPartyLeader,
      vitals: Array.from(vitalsByCharId.entries()),
      editableIds,
      combatEncounter,
      updatedAt: new Date().toISOString(),
    });
  }, [
    user?.id,
    scenePartyId,
    linkedParty,
    isPartyLeader,
    vitalsByCharId,
    assignableEntities,
    cachedEditableIds,
    combatEncounter,
  ]);

  // Keep personal NPC templates synced live from NPC Creator / personal account DB
  useEffect(() => {
    if (!user) return;
    void refreshAccountNpcTemplates();
    return subscribeAccountNpcTemplates(user.id, (npcs, meta) => {
      setAccountNpcTemplates(npcs);
      if (meta) {
        setMissingNpcTable(Boolean(meta.missingNpcTable));
        setAccountNpcSyncError(meta.status === 'synced' ? null : meta.error || null);
      }
    });
  }, [user, refreshAccountNpcTemplates]);

  // 4. Keep Owlbear canvas bars & combat outlines synced whenever vitals, theme, position, combat, or scene readiness changes
  useEffect(() => {
    if (!obrReady || !sceneReady) return;
    syncCanvasTokenVitals(
      vitalsByCharId,
      false,
      theme.colors,
      universalPosition,
      combatOutlineByEntityId
    );
  }, [obrReady, sceneReady, vitalsByCharId, theme.colors, universalPosition, combatOutlineByEntityId]);

  // 5. Subscribe to shared Supabase Realtime channels for all party PCs + the linked party
  const partyPcIdsKey = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of assignableEntities) {
      if (entry.entityKind === 'character') {
        ids.add(entry.id);
      } else if (entry.entityKind === 'construct' && entry.ownerCharacterId) {
        ids.add(entry.ownerCharacterId);
      }
    }
    for (const token of sceneTokens) {
      if (!token.link?.characterId) continue;
      if (token.link.entityKind === 'character') {
        ids.add(token.link.characterId);
      } else if (token.link.entityKind === 'construct') {
        const ownerId =
          token.link.ownerCharacterId ||
          parseConstructEntityId(token.link.characterId)?.ownerCharId;
        if (ownerId) ids.add(ownerId);
      }
    }
    return Array.from(ids).sort().join(',');
  }, [assignableEntities, sceneTokens]);

  useEffect(() => {
    if (!user || !scenePartyId) return;
    const handles: Array<{ release: () => void }> = [];
    const pcIds = partyPcIdsKey ? partyPcIdsKey.split(',').filter(Boolean) : [];

    const updateCharacterRecord = (nextChar: Character) => {
      charsByIdRef.current.set(nextChar.id, nextChar);
      const equippedConstructs = getEquippedConstructs(nextChar, getEntryByName);

      setAssignableEntities((prev) => {
        const pcEntry = prev.find((e) => e.id === nextChar.id && e.entityKind === 'character');
        const charCanEdit =
          pcEntry?.canEdit ??
          (nextChar.user_id === user.id ||
            (Array.isArray(nextChar.allowed_editors) &&
              nextChar.allowed_editors.some((ed) => ed.user_id === user.id)) ||
            isPartyLeaderRef.current);

        const withoutOwnerConstructs = prev
          .filter(
            (entry) =>
              !(entry.entityKind === 'construct' && entry.ownerCharacterId === nextChar.id)
          )
          .map((entry) =>
            entry.id === nextChar.id && entry.entityKind === 'character'
              ? {
                  ...entry,
                  name: nextChar.name || entry.name,
                  character: nextChar,
                }
              : entry
          );

        const constructEntries: AssignableEntityEntry[] = equippedConstructs.map((eqConstruct) => ({
          id: eqConstruct.entityId,
          entityKind: 'construct',
          name: eqConstruct.item.customName || eqConstruct.item.name,
          subtitle: `${nextChar.name || 'Character'}'s Construct · EVA ${eqConstruct.spec.eva} · MOV ${eqConstruct.spec.mov}`,
          badge: 'Construct',
          partyId: scenePartyId,
          canEdit: charCanEdit,
          ownerCharacterId: nextChar.id,
          constructItemId: eqConstruct.item.id,
          character: nextChar,
        }));

        return [...withoutOwnerConstructs, ...constructEntries];
      });

      const nextVitals = extractVitalsFromCharacter(nextChar, getEntryByName);
      setVitalsByCharId((prev) => {
        const next = new Map(prev);
        for (const existingKey of next.keys()) {
          if (parseConstructEntityId(existingKey)?.ownerCharId === nextChar.id) {
            next.delete(existingKey);
          }
        }
        next.set(nextChar.id, nextVitals);
        for (const eqConstruct of equippedConstructs) {
          next.set(
            eqConstruct.entityId,
            extractVitalsFromConstruct(nextChar, eqConstruct.item, eqConstruct.spec, eqConstruct.entityId)
          );
        }
        return next;
      });
    };

    const applyCharPatch = (
      charId: string,
      payload: {
        senderId?: string;
        patch?: Partial<CharacterData>;
        data?: CharacterData;
        name?: string;
      }
    ) => {
      if (!payload || payload.senderId === clientSessionIdRef.current) return;
      const existing = charsByIdRef.current.get(charId);
      if (!existing) return;

      const mergedData = payload.data
        ? safeCharacterData(payload.data)
        : payload.patch
          ? safeCharacterData({ ...existing.data, ...payload.patch })
          : existing.data;

      updateCharacterRecord({
        ...existing,
        name: typeof payload.name === 'string' ? payload.name : existing.name,
        data: mergedData,
        updated_at: new Date().toISOString(),
      });
    };

    const handlePartyVitals = (payload: PartyVitalsSyncPayload) => {
      if (!payload?.character_id) return;
      const nextSnapshot = applyPartyVitalsPayload(
        vitalsByCharIdRef.current.get(payload.character_id),
        payload
      );
      setVitalsByCharId((prev) => {
        const next = new Map(prev);
        next.set(payload.character_id, nextSnapshot);
        return next;
      });

      const existing = charsByIdRef.current.get(payload.character_id);
      if (existing) {
        const currentData = safeCharacterData(existing.data);
        const nextChar: Character = {
          ...existing,
          name: nextSnapshot.name || existing.name,
          data: {
            ...currentData,
            trackers: {
              ...currentData.trackers,
              vigor: nextSnapshot.vigor,
              tvg: nextSnapshot.tvg,
              strain: nextSnapshot.strain,
              dp: nextSnapshot.dp,
              ap: nextSnapshot.ap,
            },
          },
          updated_at: nextSnapshot.updatedAt,
        };
        charsByIdRef.current.set(nextChar.id, nextChar);
        setAssignableEntities((prev) =>
          prev.map((entry) =>
            entry.id === nextChar.id && entry.entityKind === 'character'
              ? { ...entry, name: nextChar.name || entry.name, character: nextChar }
              : entry
          )
        );
      }
    };

    const handlePartyNpcVitals = (payload: PartyNpcVitalsSyncPayload) => {
      if (!isPartyLeaderRef.current) return;
      if (!payload?.npc_id || payload.party_id !== scenePartyId) return;

      const nextSnapshot = applyPartyNpcVitalsPayload(
        vitalsByCharIdRef.current.get(payload.npc_id),
        payload
      );
      setVitalsByCharId((prev) => {
        const next = new Map(prev);
        next.set(payload.npc_id, nextSnapshot);
        return next;
      });

      const existingNpc = npcsByIdRef.current.get(payload.npc_id);
      if (existingNpc) {
        const updatedNpc: CustomNpc = ensureNpcTrackers({
          ...existingNpc,
          name: payload.name || existingNpc.name,
          stats: {
            ...existingNpc.stats,
            vigorMax: nextSnapshot.vigorMax,
            strainMax: nextSnapshot.strainMax,
            dpMax: nextSnapshot.dpMax,
            apMax: nextSnapshot.apMax,
          },
          trackers: {
            vigor: nextSnapshot.vigor,
            tvg: nextSnapshot.tvg,
            strain: nextSnapshot.strain,
            dp: nextSnapshot.dp,
            ap: nextSnapshot.ap,
          },
          updatedAt: nextSnapshot.updatedAt,
        });
        npcsByIdRef.current.set(updatedNpc.id, updatedNpc);
        setAssignableEntities((prev) =>
          prev.map((entry) =>
            entry.id === updatedNpc.id && entry.entityKind === 'npc'
              ? { ...entry, name: updatedNpc.name, npc: updatedNpc }
              : entry
          )
        );
      } else {
        void loadReverieData();
      }
    };

    const handlePartyCombat = (state: CombatEncounterState) => {
      if (!state) return;
      const normalized = normalizeCombatEncounter(state);
      setCombatEncounter(normalized);
      if (typeof window !== 'undefined' && scenePartyId) {
        try {
          window.localStorage.setItem(getCombatStorageKey(scenePartyId), JSON.stringify(normalized));
        } catch {
          // ignore
        }
      }
      if (!Array.isArray(normalized.combatants)) return;
      const timestamp = normalized.updatedAt || new Date().toISOString();

      setVitalsByCharId((prev) => {
        let changed = false;
        const next = new Map(prev);
        for (const c of normalized.combatants) {
          if (c.kind === 'pc' && c.sourceCharacterId) {
            const currentSnap = next.get(c.sourceCharacterId);
            const safeVMax = Math.max(1, c.vigorMax);
            const snap: ObrVitalsSnapshot = {
              characterId: c.sourceCharacterId,
              entityKind: 'character',
              name: c.name || currentSnap?.name || 'Character',
              vigor: Math.min(safeVMax, c.vigor),
              tvg: Math.max(c.tmv ?? 0, Math.max(0, c.vigor - safeVMax)),
              vigorMax: safeVMax,
              strain: c.strain,
              strainMax: Math.max(1, c.strainMax),
              dp: c.dp,
              dpMax: Math.max(1, c.dpMax),
              ap: c.ap,
              apMax: Math.max(0, c.apMax),
              updatedAt: timestamp,
            };
            next.set(c.sourceCharacterId, snap);
            const existingChar = charsByIdRef.current.get(c.sourceCharacterId);
            if (existingChar) {
              const curData = safeCharacterData(existingChar.data);
              charsByIdRef.current.set(c.sourceCharacterId, {
                ...existingChar,
                data: {
                  ...curData,
                  trackers: {
                    ...curData.trackers,
                    vigor: snap.vigor,
                    tvg: snap.tvg,
                    strain: snap.strain,
                    dp: snap.dp,
                    ap: snap.ap,
                  },
                },
                updated_at: timestamp,
              });
            }
            changed = true;
          } else if (c.kind === 'construct' && c.ownerCharacterId && c.constructItemId) {
            const constructEntityId = buildConstructEntityId(c.ownerCharacterId, c.constructItemId);
            const currentSnap = next.get(constructEntityId);
            const safeVMax = Math.max(1, c.vigorMax);
            const snap: ObrVitalsSnapshot = {
              characterId: constructEntityId,
              entityKind: 'construct',
              name: c.name || currentSnap?.name || 'Construct',
              vigor: Math.min(safeVMax, c.vigor),
              tvg: Math.max(c.tmv ?? 0, Math.max(0, c.vigor - safeVMax)),
              vigorMax: safeVMax,
              strain: 0,
              strainMax: 0,
              dp: 0,
              dpMax: 0,
              ap: Math.max(0, c.ap),
              apMax: Math.max(0, c.apMax),
              updatedAt: timestamp,
            };
            next.set(constructEntityId, snap);
            const ownerChar = charsByIdRef.current.get(c.ownerCharacterId);
            if (ownerChar) {
              const curData = safeCharacterData(ownerChar.data);
              const nextItems = (curData.items || []).map((item) =>
                item.id === c.constructItemId
                  ? {
                      ...item,
                      constructState: {
                        vigor: snap.vigor,
                        tvg: snap.tvg,
                        ap: snap.ap,
                        acp: Math.max(0, Math.min(c.acpMax, c.acpRemaining)),
                      },
                    }
                  : item
              );
              charsByIdRef.current.set(c.ownerCharacterId, {
                ...ownerChar,
                data: { ...curData, items: nextItems },
                updated_at: timestamp,
              });
            }
            changed = true;
          } else if (isPartyLeaderRef.current && c.kind === 'npc' && c.sourceNpcId) {
            const currentSnap = next.get(c.sourceNpcId);
            const safeVMax = Math.max(1, c.vigorMax);
            const snap: ObrVitalsSnapshot = {
              characterId: c.sourceNpcId,
              entityKind: 'npc',
              name: c.name || currentSnap?.name || 'Creature',
              vigor: Math.min(safeVMax, c.vigor),
              tvg: Math.max(c.tmv ?? 0, Math.max(0, c.vigor - safeVMax)),
              vigorMax: safeVMax,
              strain: c.strain,
              strainMax: Math.max(1, c.strainMax),
              dp: c.dp,
              dpMax: Math.max(0, c.dpMax),
              ap: c.ap,
              apMax: Math.max(0, c.apMax),
              updatedAt: timestamp,
            };
            next.set(c.sourceNpcId, snap);
            const existingNpc = npcsByIdRef.current.get(c.sourceNpcId);
            if (existingNpc) {
              npcsByIdRef.current.set(
                c.sourceNpcId,
                ensureNpcTrackers({
                  ...existingNpc,
                  trackers: {
                    vigor: snap.vigor,
                    tvg: snap.tvg,
                    strain: snap.strain,
                    dp: snap.dp,
                    ap: snap.ap,
                  },
                  updatedAt: timestamp,
                })
              );
            }
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    };

    for (const charId of pcIds) {
      const charPgSpecs: PostgresChangeSpec[] = [
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'characters',
          filter: `id=eq.${charId}`,
          handler: (payload) => {
            const updatedRow = payload.new as Character | undefined;
            if (!updatedRow?.id) return;
            updateCharacterRecord({
              ...updatedRow,
              data: safeCharacterData(updatedRow.data),
            });
          },
        },
      ];

      handles.push(
        acquireSharedChannel({
          channelName: `char-sync:${charId}`,
          localSenderToken: localSenderTokenRef.current,
          getBroadcastHandlers: () => ({
            'sheet:patch': (payload) => applyCharPatch(charId, payload),
          }),
          getPostgresChanges: () => charPgSpecs,
        })
      );
    }

    handles.push(
      acquireSharedChannel({
        channelName: `party-sync:${scenePartyId}`,
        localSenderToken: localSenderTokenRef.current,
        getBroadcastHandlers: () => ({
          'party:vitals': handlePartyVitals,
          'party:npc-vitals': handlePartyNpcVitals,
          'party:combat': handlePartyCombat,
          'party:roster': () => {
            void loadReverieData();
          },
          'party:npcs': () => {
            void loadReverieData();
          },
        }),
      })
    );

    void sendSharedOrEphemeralBroadcast(
      `party-sync:${scenePartyId}`,
      'party:combat-request',
      { partyId: scenePartyId, senderId: clientSessionIdRef.current },
      localSenderTokenRef.current
    );

    return () => {
      for (const h of handles) {
        h.release();
      }
    };
  }, [user, scenePartyId, partyPcIdsKey, getEntryByName, loadReverieData]);

  // 6. Party Link Management
  const persistScenePartyMetadata = useCallback(async (nextPartyId: string | null) => {
    setScenePartyIdState(nextPartyId);
    writeStoredPartyId(nextPartyId);
    if (!OBR.isAvailable || !OBR.isReady) return;
    const isReady = await OBR.scene.isReady();
    if (!isReady) return;
    await OBR.scene.setMetadata({
      [SCENE_PARTY_META_KEY]: nextPartyId || '',
    });
  }, []);

  const connectPartyByLink = useCallback(
    async (rawInput: string): Promise<boolean> => {
      const parsedId = parsePartyIdFromLink(rawInput);
      if (!parsedId) {
        setPartyLinkError(
          'Paste a valid Reverie party link (e.g. https://.../?tab=parties&party=...) or party ID.'
        );
        return false;
      }
      setPartyLinkError(null);
      await persistScenePartyMetadata(parsedId);
      return true;
    },
    [persistScenePartyMetadata]
  );

  const disconnectParty = useCallback(async () => {
    setPartyLinkError(null);
    setLinkedParty(null);
    setIsPartyLeader(false);
    setAssignableEntities([]);
    setVitalsByCharId(new Map());
    charsByIdRef.current = new Map();
    npcsByIdRef.current = new Map();
    await persistScenePartyMetadata(null);
  }, [persistScenePartyMetadata]);

  const setUniversalVitalsPosition = useCallback(async (nextPos: VitalsBarPosition) => {
    universalPositionRef.current = nextPos;
    setUniversalPositionState(nextPos);
    writeStoredVitalsPosition(nextPos);
    if (OBR.isAvailable && OBR.isReady) {
      const isReady = await OBR.scene.isReady();
      if (isReady) {
        await OBR.scene.setMetadata({
          [SCENE_VITALS_POSITION_META_KEY]: nextPos,
        });
        await syncCanvasTokenVitals(
          vitalsByCharIdRef.current,
          false,
          themeColorsRef.current,
          nextPos,
          combatOutlineRef.current
        );
      }
    }
  }, []);

  // 7. Token Assignment & Canvas Actions
  const assignTokenToEntity = useCallback(
    async (
      tokenId: string,
      entry: AssignableEntityEntry,
      options: {
        showVitals: boolean;
        showAp: boolean;
        position: VitalsBarPosition;
        positionMode?: VitalsPositionMode;
      }
    ) => {
      const link: TokenCharacterLink = {
        characterId: entry.id,
        characterName: entry.name,
        entityKind: entry.entityKind,
        ownerCharacterId: entry.ownerCharacterId,
        constructItemId: entry.constructItemId,
        partyId: entry.partyId || scenePartyId || undefined,
        showVitals: options.showVitals,
        showAp: options.showAp,
        position: options.position,
        positionMode: options.positionMode ?? 'default',
        updatedAt: new Date().toISOString(),
      };

      let snapshot: ObrVitalsSnapshot | undefined;
      if (entry.entityKind === 'npc' && entry.npc) {
        snapshot = extractVitalsFromNpc(entry.npc);
      } else if (entry.entityKind === 'construct' && entry.character && entry.constructItemId) {
        const matched = getEquippedConstructs(entry.character, getEntryByName).find(
          (c) => c.item.id === entry.constructItemId
        );
        snapshot = matched
          ? extractVitalsFromConstruct(entry.character, matched.item, matched.spec, entry.id)
          : vitalsByCharIdRef.current.get(entry.id);
      } else if (entry.character) {
        snapshot = extractVitalsFromCharacter(entry.character, getEntryByName);
      } else {
        snapshot = vitalsByCharIdRef.current.get(entry.id);
      }

      const nextMap = new Map(vitalsByCharIdRef.current);
      if (snapshot) {
        nextMap.set(entry.id, snapshot);
        setVitalsByCharId(nextMap);
      }

      if (OBR.isAvailable && OBR.isReady) {
        await OBR.scene.items.updateItems([tokenId], (items) => {
          for (const item of items) {
            item.metadata[TOKEN_LINK_META_KEY] = link;
          }
        });
        await syncCanvasTokenVitals(
          nextMap,
          false,
          themeColorsRef.current,
          universalPositionRef.current,
          combatOutlineRef.current
        );
      }
    },
    [getEntryByName, scenePartyId]
  );

  const createAndAssignPartyNpc = useCallback(
    async (
      tokenId: string,
      template: Partial<CustomNpc> | null,
      overrides: {
        name?: string;
        role?: string;
        tier?: number;
        vigorMax?: number;
        strainMax?: number;
        apMax?: number;
        eva?: number;
      },
      linkOptions: {
        showVitals: boolean;
        showAp: boolean;
        position: VitalsBarPosition;
        positionMode?: VitalsPositionMode;
      }
    ) => {
      if (!user || !scenePartyId || !isPartyLeaderRef.current) return;

      const existingPartyNames = Array.from(npcsByIdRef.current.values()).map((n) => n.name);
      const requestedName = overrides.name?.trim() || '';
      const shouldNumberFromTemplate =
        Boolean(template?.name) &&
        (!requestedName || requestedName === template?.name?.trim());
      const resolvedName = shouldNumberFromTemplate
        ? getNumberedNpcInstanceName(template?.name || 'New Party NPC', existingPartyNames)
        : requestedName || template?.name || 'New Party NPC';

      const resolvedInstanceFolder = normalizeFolderName(
        template?.defaultInstanceFolder ?? template?.folder
      );
      const created = createPartyNpc(scenePartyId, {
        ...(template || {}),
        id: undefined,
        name: resolvedName,
        folder: resolvedInstanceFolder,
        defaultInstanceFolder: undefined,
        role: overrides.role ?? template?.role ?? 'Creature',
        tier: overrides.tier ?? template?.tier ?? 1,
        stats: {
          ...(template?.stats || {}),
          vigorMax: Math.max(1, overrides.vigorMax ?? template?.stats?.vigorMax ?? 6),
          strainMax: Math.max(1, overrides.strainMax ?? template?.stats?.strainMax ?? 6),
          dpMax: template?.stats?.dpMax ?? 2,
          apMax: Math.max(0, overrides.apMax ?? template?.stats?.apMax ?? 0),
          eva: overrides.eva ?? template?.stats?.eva ?? 10,
          acc: template?.stats?.acc ?? 0,
          mov: template?.stats?.mov ?? 4,
          acpMax: template?.stats?.acpMax ?? 3,
          reactionMax: template?.stats?.reactionMax ?? 1,
          moveActionsMax: template?.stats?.moveActionsMax ?? 1,
          resists: template?.stats?.resists ?? '',
          armourName: template?.stats?.armourName ?? '',
        },
        trackers: undefined,
      });

      await syncUpsertPartyNpcToCloud(user.id, scenePartyId, created);

      npcsByIdRef.current.set(created.id, created);
      const snapshot = extractVitalsFromNpc(created);
      const newEntry: AssignableEntityEntry = {
        id: created.id,
        entityKind: 'npc',
        name: created.name || 'Unnamed Creature',
        subtitle: `${created.role || created.className || 'Party NPC'} · Tier ${created.tier ?? 1}`,
        badge: 'Party NPC',
        partyId: scenePartyId,
        canEdit: true,
        npc: created,
      };

      setAssignableEntities((prev) => [newEntry, ...prev.filter((e) => e.id !== created.id)]);
      setVitalsByCharId((prev) => {
        const next = new Map(prev);
        next.set(created.id, snapshot);
        return next;
      });

      const partyChannel = `party-sync:${scenePartyId}`;
      await sendSharedOrEphemeralBroadcast(
        partyChannel,
        'party:npcs',
        { party_id: scenePartyId, npc_id: created.id },
        localSenderTokenRef.current
      );
      await sendSharedOrEphemeralBroadcast(
        partyChannel,
        'party:npc-vitals',
        buildNpcVitalsPayload(scenePartyId, created),
        localSenderTokenRef.current
      );

      await assignTokenToEntity(tokenId, newEntry, linkOptions);
    },
    [assignTokenToEntity, scenePartyId, user]
  );

  const addAccountNpcToParty = useCallback(
    async (template: CustomNpc): Promise<CustomNpc | null> => {
      if (!user || !scenePartyId || !isPartyLeaderRef.current) return null;

      const existingPartyNames = Array.from(npcsByIdRef.current.values()).map((n) => n.name);
      const resolvedName = getNumberedNpcInstanceName(
        template.name || 'Party NPC',
        existingPartyNames
      );

      const created = createPartyNpc(scenePartyId, {
        ...template,
        id: undefined,
        name: resolvedName,
        folder: normalizeFolderName(template.defaultInstanceFolder ?? template.folder),
        defaultInstanceFolder: undefined,
        trackers: undefined,
      });

      await syncUpsertPartyNpcToCloud(user.id, scenePartyId, created);

      npcsByIdRef.current.set(created.id, created);
      const snapshot = extractVitalsFromNpc(created);
      const newEntry: AssignableEntityEntry = {
        id: created.id,
        entityKind: 'npc',
        name: created.name || 'Unnamed Creature',
        subtitle: `${created.role || created.className || 'Party NPC'} · Tier ${created.tier ?? 1}`,
        badge: 'Party NPC',
        partyId: scenePartyId,
        canEdit: true,
        npc: created,
      };

      setAssignableEntities((prev) => [newEntry, ...prev.filter((e) => e.id !== created.id)]);
      setVitalsByCharId((prev) => {
        const next = new Map(prev);
        next.set(created.id, snapshot);
        return next;
      });

      const partyChannel = `party-sync:${scenePartyId}`;
      await sendSharedOrEphemeralBroadcast(
        partyChannel,
        'party:npcs',
        { party_id: scenePartyId, npc_id: created.id },
        localSenderTokenRef.current
      );
      await sendSharedOrEphemeralBroadcast(
        partyChannel,
        'party:npc-vitals',
        buildNpcVitalsPayload(scenePartyId, created),
        localSenderTokenRef.current
      );

      return created;
    },
    [scenePartyId, user]
  );

  const savePartyNpcDetails = useCallback(
    async (nextNpc: CustomNpc): Promise<CustomNpc | null> => {
      if (!user || !scenePartyId || !isPartyLeaderRef.current) return null;
      const updated = ensureNpcTrackers({
        ...nextNpc,
        partyId: scenePartyId,
        updatedAt: new Date().toISOString(),
      });

      npcsByIdRef.current.set(updated.id, updated);
      const snapshot = extractVitalsFromNpc(updated);
      const updatedEntry: AssignableEntityEntry = {
        id: updated.id,
        entityKind: 'npc',
        name: updated.name || 'Unnamed Creature',
        subtitle: `${updated.role || updated.className || 'Party NPC'} · Tier ${updated.tier ?? 1}`,
        badge: 'Party NPC',
        partyId: scenePartyId,
        canEdit: true,
        npc: updated,
      };

      setAssignableEntities((prev) => {
        const exists = prev.some((e) => e.id === updated.id && e.entityKind === 'npc');
        return exists
          ? prev.map((e) => (e.id === updated.id && e.entityKind === 'npc' ? updatedEntry : e))
          : [updatedEntry, ...prev];
      });

      const nextVitalsMap = new Map(vitalsByCharIdRef.current);
      nextVitalsMap.set(updated.id, snapshot);
      setVitalsByCharId(nextVitalsMap);

      await syncCanvasTokenVitals(
        nextVitalsMap,
        false,
        themeColorsRef.current,
        universalPositionRef.current,
        combatOutlineRef.current
      );
      await syncUpsertPartyNpcToCloud(user.id, scenePartyId, updated);

      const partyChannel = `party-sync:${scenePartyId}`;
      await sendSharedOrEphemeralBroadcast(
        partyChannel,
        'party:npcs',
        { party_id: scenePartyId, npc_id: updated.id },
        localSenderTokenRef.current
      );
      await sendSharedOrEphemeralBroadcast(
        partyChannel,
        'party:npc-vitals',
        buildNpcVitalsPayload(scenePartyId, updated),
        localSenderTokenRef.current
      );

      return updated;
    },
    [scenePartyId, user]
  );

  const saveAccountNpcDetails = useCallback(
    async (nextNpc: CustomNpc): Promise<CustomNpc | null> => {
      if (!user) return null;
      const savedTarget = normalizeNpc({
        ...nextNpc,
        partyId: undefined,
        updatedAt: new Date().toISOString(),
      });
      const nextList = upsertNpc(user.id, savedTarget);
      setAccountNpcTemplates(nextList);

      const res = await syncUpsertNpcToCloud(user.id, savedTarget);
      setMissingNpcTable(Boolean(res.missingNpcTable));
      setAccountNpcSyncError(res.status === 'synced' ? null : res.error || null);
      return savedTarget;
    },
    [user]
  );

  const updateTokenLinkOptions = useCallback(
    async (
      tokenId: string,
      patch: Partial<
        Pick<TokenCharacterLink, 'showVitals' | 'showAp' | 'position' | 'positionMode'>
      >
    ) => {
      if (!OBR.isAvailable || !OBR.isReady) return;
      await OBR.scene.items.updateItems([tokenId], (items) => {
        for (const item of items) {
          const existing = readTokenLink(item);
          if (!existing) continue;
          const nextLink: TokenCharacterLink = {
            ...existing,
            ...patch,
            updatedAt: new Date().toISOString(),
          };
          item.metadata[TOKEN_LINK_META_KEY] = nextLink;
        }
      });

      await syncCanvasTokenVitals(
        vitalsByCharIdRef.current,
        false,
        themeColorsRef.current,
        universalPositionRef.current,
        combatOutlineRef.current
      );
    },
    []
  );

  const unlinkToken = useCallback(async (tokenId: string) => {
    if (!OBR.isAvailable || !OBR.isReady) return;
    await OBR.scene.items.updateItems([tokenId], (items) => {
      for (const item of items) {
        delete item.metadata[TOKEN_LINK_META_KEY];
      }
    });
    await removeCanvasVitalsForToken(tokenId);
  }, []);

  const updateTokenFromLink = useCallback(async (tokenId: string) => {
    if (!OBR.isAvailable || !OBR.isReady) return;
    const ready = await OBR.scene.isReady();
    if (!ready) return;

    const existingItems = await OBR.scene.items.getItems<Image>([tokenId]);
    const token = existingItems[0];
    if (!token) return;

    const link = readTokenLink(token);
    if (!link) return;

    const liveChar = charsByIdRef.current.get(link.characterId);
    const liveNpc = npcsByIdRef.current.get(link.characterId);
    const liveSnap = vitalsByCharIdRef.current.get(link.characterId);
    const targetName =
      (link.entityKind === 'npc'
        ? liveNpc?.name
        : link.entityKind === 'construct'
          ? liveSnap?.name
          : liveChar?.name) ||
      liveSnap?.name ||
      link.characterName ||
      'Character';

    const updatedAt = new Date().toISOString();
    await OBR.scene.items.updateItems<Image>([tokenId], (items) => {
      for (const item of items) {
        item.name = targetName;
        if (item.text) {
          item.text.type = 'PLAIN';
          item.text.plainText = targetName;
          item.text.richText = [{ type: 'paragraph', children: [{ text: targetName }] }];
        }
        const currentLink = readTokenLink(item);
        if (currentLink) {
          item.metadata[TOKEN_LINK_META_KEY] = {
            ...currentLink,
            characterName: targetName,
            updatedAt,
          };
        }
      }
    });

    await syncCanvasTokenVitals(
      vitalsByCharIdRef.current,
      false,
      themeColorsRef.current,
      universalPositionRef.current,
      combatOutlineRef.current
    );
  }, []);

  // 8. Two-way Vitals Adjustment (OBR -> Supabase DB / NPC Storage + Realtime + Canvas)
  const adjustEntityVital = useCallback(
    async (
      entityId: string,
      entityKind: TokenEntityKind,
      key: VitalKind | 'tvg',
      amount: number
    ) => {
      if (entityKind === 'npc') {
        if (!user || !scenePartyId || !isPartyLeaderRef.current) return;
        const npc = npcsByIdRef.current.get(entityId);
        if (!npc) return;

        const ensured = ensureNpcTrackers(npc);
        const currentSnap = vitalsByCharIdRef.current.get(entityId) || extractVitalsFromNpc(ensured);
        const vMax = Math.max(1, ensured.stats.vigorMax);
        const sMax = Math.max(1, ensured.stats.strainMax);
        const dMax = Math.max(0, ensured.stats.dpMax);
        const aMax = Math.max(0, ensured.stats.apMax);

        const outcome = applyVitalTrackerDelta(
          {
            vigor: currentSnap.vigor,
            tvg: currentSnap.tvg,
            strain: currentSnap.strain,
            dp: currentSnap.dp,
            ap: currentSnap.ap,
          },
          {
            vigorMax: vMax,
            strainMax: sMax,
            dpMax: dMax,
            endurance: ensured.attributes?.grt ?? 0,
          },
          key,
          amount
        );

        const updatedAt = new Date().toISOString();
        const nextNpc: CustomNpc = ensureNpcTrackers({
          ...ensured,
          partyId: scenePartyId,
          trackers: {
            vigor: outcome.vigor,
            tvg: outcome.tvg,
            strain: outcome.strain,
            dp: outcome.dp,
            ap: outcome.ap,
          },
          updatedAt,
        });

        npcsByIdRef.current.set(entityId, nextNpc);
        setAssignableEntities((prev) =>
          prev.map((entry) =>
            entry.id === entityId && entry.entityKind === 'npc'
              ? { ...entry, npc: nextNpc }
              : entry
          )
        );

        const nextSnap: ObrVitalsSnapshot = {
          characterId: entityId,
          entityKind: 'npc',
          name: nextNpc.name || 'Unnamed Creature',
          vigor: outcome.vigor,
          tvg: outcome.tvg,
          vigorMax: vMax,
          strain: outcome.strain,
          strainMax: sMax,
          dp: outcome.dp,
          dpMax: dMax,
          ap: outcome.ap,
          apMax: aMax,
          updatedAt,
        };

        const nextVitalsMap = new Map(vitalsByCharIdRef.current);
        nextVitalsMap.set(entityId, nextSnap);
        setVitalsByCharId(nextVitalsMap);

        await syncCanvasTokenVitals(
          nextVitalsMap,
          false,
          themeColorsRef.current,
          universalPositionRef.current,
          combatOutlineRef.current
        );
        await syncUpsertPartyNpcToCloud(user.id, scenePartyId, nextNpc);

        await sendSharedOrEphemeralBroadcast(
          `party-sync:${scenePartyId}`,
          'party:npc-vitals',
          buildNpcVitalsPayload(scenePartyId, nextNpc),
          localSenderTokenRef.current
        );
        return;
      }

      if (entityKind === 'construct') {
        if (key === 'strain' || key === 'dp') return;
        const parsed = parseConstructEntityId(entityId);
        if (!parsed) return;
        const ownerChar = charsByIdRef.current.get(parsed.ownerCharId);
        if (!ownerChar) return;

        const currentData = safeCharacterData(ownerChar.data);
        const updatedConstruct = updateCharacterConstructVital(
          currentData,
          parsed.itemId,
          key,
          amount,
          getEntryByName
        );
        if (!updatedConstruct) return;

        const updatedAt = new Date().toISOString();
        const nextData: CharacterData = {
          ...currentData,
          items: updatedConstruct.nextItems,
        };
        const nextChar: Character = {
          ...ownerChar,
          data: nextData,
          updated_at: updatedAt,
        };

        charsByIdRef.current.set(parsed.ownerCharId, nextChar);
        setAssignableEntities((prev) =>
          prev.map((entry) =>
            entry.id === entityId ||
            (entry.entityKind === 'character' && entry.id === parsed.ownerCharId)
              ? { ...entry, character: nextChar }
              : entry
          )
        );

        const nextSnap = extractVitalsFromConstruct(
          nextChar,
          updatedConstruct.updatedItem,
          updatedConstruct.spec,
          entityId
        );
        const nextVitalsMap = new Map(vitalsByCharIdRef.current);
        nextVitalsMap.set(entityId, nextSnap);
        setVitalsByCharId(nextVitalsMap);

        await syncCanvasTokenVitals(
          nextVitalsMap,
          false,
          themeColorsRef.current,
          universalPositionRef.current,
          combatOutlineRef.current
        );

        await saveAndMirrorCharacter({
          characterId: parsed.ownerCharId,
          data: nextData,
          updatedAt,
        });

        await sendSharedOrEphemeralBroadcast(
          `char-sync:${parsed.ownerCharId}`,
          'sheet:patch',
          {
            senderId: clientSessionIdRef.current,
            patch: { items: updatedConstruct.nextItems },
          },
          localSenderTokenRef.current
        );
        return;
      }

      const char = charsByIdRef.current.get(entityId);
      if (!char) return;

      const currentData = safeCharacterData(char.data);
      const currentSnap =
        vitalsByCharIdRef.current.get(entityId) || extractVitalsFromCharacter(char, getEntryByName);

      const vMax = vigorMax(currentData);
      const sMax = strainMax(currentData);
      const dMax = dpMax(currentData);
      const aMax = apMax(currentData, getEntryByName);

      const outcome = applyVitalTrackerDelta(
        {
          vigor: currentSnap.vigor,
          tvg: currentSnap.tvg,
          strain: currentSnap.strain,
          dp: currentSnap.dp,
          ap: currentSnap.ap,
        },
        {
          vigorMax: vMax,
          strainMax: sMax,
          dpMax: dMax,
          endurance: currentData.attributes?.grt ?? 0,
        },
        key,
        amount
      );

      const nextTrackers: CharacterData['trackers'] = {
        ...currentData.trackers,
        vigor: outcome.vigor,
        tvg: outcome.tvg,
        strain: outcome.strain,
        dp: outcome.dp,
        ap: outcome.ap,
      };

      const nextData: CharacterData = {
        ...currentData,
        trackers: nextTrackers,
      };
      const updatedAt = new Date().toISOString();
      const nextChar: Character = {
        ...char,
        data: nextData,
        updated_at: updatedAt,
      };

      charsByIdRef.current.set(entityId, nextChar);
      setAssignableEntities((prev) =>
        prev.map((entry) =>
          entry.id === entityId && entry.entityKind === 'character'
            ? { ...entry, character: nextChar }
            : entry
        )
      );

      const nextSnap: ObrVitalsSnapshot = {
        characterId: entityId,
        entityKind: 'character',
        name: nextChar.name || 'Unnamed Character',
        vigor: outcome.vigor,
        tvg: outcome.tvg,
        vigorMax: vMax,
        strain: outcome.strain,
        strainMax: sMax,
        dp: outcome.dp,
        dpMax: dMax,
        ap: outcome.ap,
        apMax: aMax,
        updatedAt,
      };

      const nextVitalsMap = new Map(vitalsByCharIdRef.current);
      nextVitalsMap.set(entityId, nextSnap);
      setVitalsByCharId(nextVitalsMap);

      await syncCanvasTokenVitals(
        nextVitalsMap,
        false,
        themeColorsRef.current,
        universalPositionRef.current,
        combatOutlineRef.current
      );

      await saveAndMirrorCharacter({
        characterId: entityId,
        data: nextData,
        updatedAt,
      });

      await sendSharedOrEphemeralBroadcast(
        `char-sync:${entityId}`,
        'sheet:patch',
        {
          senderId: clientSessionIdRef.current,
          patch: { trackers: nextTrackers },
        },
        localSenderTokenRef.current
      );

      if (scenePartyId) {
        await sendSharedOrEphemeralBroadcast(
          `party-sync:${scenePartyId}`,
          'party:vitals',
          buildCharacterVitalsPayload(nextChar, getEntryByName, updatedAt),
          localSenderTokenRef.current
        );
      }
    },
    [getEntryByName, scenePartyId, user]
  );

  const linkedTokens: LinkedTokenInfo[] = useMemo(() => {
    return sceneTokens
      .filter((t): t is SceneTokenOption & { link: TokenCharacterLink } => Boolean(t.link))
      .map((t) => ({
        tokenId: t.id,
        tokenName: t.name,
        tokenImageUrl: t.imageUrl,
        link: t.link,
      }));
  }, [sceneTokens]);

  const selectedToken = useMemo(() => {
    if (selectedTokenIds.length !== 1) return null;
    return sceneTokens.find((t) => t.id === selectedTokenIds[0]) ?? null;
  }, [sceneTokens, selectedTokenIds]);

  const forceSyncAll = useCallback(async () => {
    await loadReverieData();
    await syncCanvasTokenVitals(
      vitalsByCharIdRef.current,
      true,
      themeColorsRef.current,
      universalPositionRef.current,
      combatOutlineRef.current
    );
  }, [loadReverieData]);

  return {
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
    combatOutlineByEntityId,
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
  };
}
