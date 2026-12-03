import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel, User } from '@supabase/supabase-js';
import OBR, { type Image, type Item } from '@owlbear-rodeo/sdk';
import { supabase } from '../supabase';
import { useCompendium } from '../CompendiumContext';
import { dpMax, strainMax, vigorMax, apMax } from '../calc';
import type {
  Character,
  CharacterData,
  CombatEncounterState,
  CustomNpc,
  Party,
  PartyMember,
  PartyNpcVitalsSyncPayload,
  PartyVitalsSyncPayload,
} from '../types';
import { safeCharacterData, saveAndMirrorCharacter } from '../utils/characterSync';
import {
  ensureNpcTrackers,
  syncLoadPartyNpcsFromCloud,
  syncUpsertPartyNpcToCloud,
} from '../utils/npcStorage';
import { sendEphemeralBroadcast } from '../hooks/useVisibilityRealtime';
import {
  subscribeLocalRealtime,
  subscribeRealtimeChannelReleased,
} from '../utils/localRealtimeBus';
import { setupObrContextMenu } from './contextMenu';
import { SCENE_PARTY_META_KEY, TOKEN_LINK_META_KEY } from './constants';
import { parsePartyIdFromLink } from './partyLink';
import {
  removeCanvasVitalsForToken,
  readTokenLink,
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
} from './types';
import {
  applyPartyNpcVitalsPayload,
  applyPartyVitalsPayload,
  extractVitalsFromCharacter,
  extractVitalsFromNpc,
} from './vitalsFormatter';

const LOCAL_PARTY_STORAGE_KEY = 'reverie_obr_party_link_v1';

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

export type SceneTokenOption = {
  id: string;
  name: string;
  imageUrl?: string;
  link: TokenCharacterLink | null;
};

type PartyCharacterRow = {
  party_id: string;
  character_id: string;
  user_id: string;
  character_name?: string;
  character_data?: CharacterData;
  created_at?: string;
};

export function useObrRealtimeSync() {
  const { getEntryByName } = useCompendium();
  const [user, setUser] = useState<User | null>(null);
  const [username, setUsername] = useState<string>('');
  const [authLoading, setAuthLoading] = useState(true);
  const [channelEpoch, setChannelEpoch] = useState(0);

  const [obrAvailable] = useState(() => OBR.isAvailable);
  const [obrReady, setObrReady] = useState(() => OBR.isReady);
  const [sceneReady, setSceneReady] = useState(false);

  const [sceneTokens, setSceneTokens] = useState<SceneTokenOption[]>([]);
  const [selectedTokenIds, setSelectedTokenIds] = useState<string[]>([]);
  const [scenePartyId, setScenePartyIdState] = useState<string | null>(() => readStoredPartyId());
  const [partyLinkError, setPartyLinkError] = useState<string | null>(null);

  const [userParties, setUserParties] = useState<Party[]>([]);
  const [linkedParty, setLinkedParty] = useState<Party | null>(null);
  const [isPartyLeader, setIsPartyLeader] = useState(false);
  const [assignableEntities, setAssignableEntities] = useState<AssignableEntityEntry[]>([]);
  const [vitalsByCharId, setVitalsByCharId] = useState<Map<string, ObrVitalsSnapshot>>(new Map());
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const clientSessionIdRef = useRef(
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `obr-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
  const localSenderTokenRef = useRef<symbol>(Symbol('obr-realtime'));
  const charsByIdRef = useRef<Map<string, Character>>(new Map());
  const npcsByIdRef = useRef<Map<string, CustomNpc>>(new Map());
  const vitalsByCharIdRef = useRef<Map<string, ObrVitalsSnapshot>>(new Map());
  vitalsByCharIdRef.current = vitalsByCharId;
  const isPartyLeaderRef = useRef(isPartyLeader);
  isPartyLeaderRef.current = isPartyLeader;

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
          OBR.scene.items.getItems<Image>((item): item is Image => item.type === 'IMAGE'),
          OBR.player.getSelection(),
          OBR.scene.getMetadata(),
        ]);
        setSceneTokens(
          items.map((item) => ({
            id: item.id,
            name: item.name || 'Unnamed Token',
            imageUrl: item.image?.url,
            link: readTokenLink(item),
          }))
        );
        setSelectedTokenIds(selection ?? []);

        const rawParty = meta?.[SCENE_PARTY_META_KEY];
        if (typeof rawParty === 'string') {
          const trimmed = rawParty.trim();
          const nextId = trimmed || null;
          setScenePartyIdState(nextId);
          writeStoredPartyId(nextId);
        }
      } catch {
        // ignore transient OBR scene transitions
      }
    };

    const initObr = async () => {
      setObrReady(true);
      await setupObrContextMenu();
      await refreshSceneSnapshot();

      unsubSceneReady = OBR.scene.onReadyChange((ready) => {
        setSceneReady(ready);
        refreshSceneSnapshot();
      });

      unsubItems = OBR.scene.items.onChange((items: Item[]) => {
        const imageTokens = items.filter((item): item is Image => item.type === 'IMAGE');
        setSceneTokens(
          imageTokens.map((item) => ({
            id: item.id,
            name: item.name || 'Unnamed Token',
            imageUrl: item.image?.url,
            link: readTokenLink(item),
          }))
        );
        syncCanvasTokenVitals(vitalsByCharIdRef.current);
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

  // 3. Load User Parties + Characters & Leader-only NPCs for the linked Party
  const loadReverieData = useCallback(async () => {
    if (!user) {
      setUserParties([]);
      setLinkedParty(null);
      setIsPartyLeader(false);
      setAssignableEntities([]);
      setVitalsByCharId(new Map());
      charsByIdRef.current = new Map();
      npcsByIdRef.current = new Map();
      return;
    }

    setLoadingData(true);
    setDataError(null);
    setPartyLinkError(null);

    try {
      const normalizedEmail = (user.email || '').toLowerCase();

      const [partiesRes, membersRes] = await Promise.all([
        supabase.from('parties').select('*').order('created_at', { ascending: false }),
        supabase.from('party_members').select('*'),
      ]);

      const allParties = (partiesRes.data as Party[]) || [];
      const allMemberships = (membersRes.data as PartyMember[]) || [];

      const activePartyIds = new Set([
        ...allParties.filter((p) => p.owner_id === user.id).map((p) => p.id),
        ...allMemberships
          .filter(
            (m) =>
              (m.user_id === user.id || m.email.toLowerCase() === normalizedEmail) &&
              m.status === 'accepted'
          )
          .map((m) => m.party_id),
      ]);

      const accessibleParties = allParties.filter((p) => activePartyIds.has(p.id));
      setUserParties(accessibleParties);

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

      const sharedList = (sharedRows as PartyCharacterRow[]) || [];
      const partyCharIds = Array.from(
        new Set(sharedList.map((row) => row.character_id).filter(Boolean))
      );

      const liveById = new Map<string, Character>();
      if (partyCharIds.length > 0) {
        const { data: liveChars } = await supabase
          .from('characters')
          .select('*')
          .in('id', partyCharIds);
        for (const c of (liveChars as Character[]) || []) {
          liveById.set(c.id, c);
        }
      }

      const nextCharMap = new Map<string, Character>();
      const nextNpcMap = new Map<string, CustomNpc>();
      const nextVitalsMap = new Map<string, ObrVitalsSnapshot>();
      const nextEntities: AssignableEntityEntry[] = [];
      const seenEntityIds = new Set<string>();

      for (const row of sharedList) {
        if (!row.character_id || seenEntityIds.has(row.character_id)) continue;
        seenEntityIds.add(row.character_id);

        const live = liveById.get(row.character_id);
        const char: Character = live || {
          id: row.character_id,
          user_id: row.user_id,
          name: row.character_name || 'Unnamed Character',
          data: safeCharacterData(row.character_data),
          allowed_editors: Array.isArray(row.character_data?.allowedEditors)
            ? row.character_data.allowedEditors
            : [],
          created_at: row.created_at || new Date().toISOString(),
          updated_at: row.created_at || new Date().toISOString(),
        };

        const normalizedData = safeCharacterData(char.data);
        const isOwned = char.user_id === user.id;
        const isAllowedEditor = Array.isArray(char.allowed_editors)
          ? char.allowed_editors.some((e) => e.user_id === user.id)
          : false;

        nextCharMap.set(char.id, char);
        nextVitalsMap.set(char.id, extractVitalsFromCharacter(char, getEntryByName));
        nextEntities.push({
          id: char.id,
          entityKind: 'character',
          name: char.name || 'Unnamed Character',
          subtitle: `${normalizedData.identity.className || 'Adventurer'} · Tier ${normalizedData.progression.tier ?? 1}`,
          badge: isOwned ? 'Mine' : isAllowedEditor ? 'Editor' : 'Party PC',
          partyId: scenePartyId,
          canEdit: isOwned || isAllowedEditor || leader,
          character: char,
        });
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
            badge: 'NPC Storage',
            partyId: scenePartyId,
            canEdit: true,
            npc,
          });
        }
      }

      charsByIdRef.current = nextCharMap;
      npcsByIdRef.current = nextNpcMap;
      setAssignableEntities(nextEntities);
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

  // 4. Keep Owlbear canvas bars synced whenever vitals or scene readiness changes
  useEffect(() => {
    if (!obrReady || !sceneReady) return;
    syncCanvasTokenVitals(vitalsByCharId);
  }, [obrReady, sceneReady, vitalsByCharId]);

  // 5. Subscribe to Supabase Realtime channels for linked PCs + the linked party
  const linkedPcIds = useMemo(() => {
    const ids = new Set<string>();
    for (const token of sceneTokens) {
      if (token.link?.characterId && token.link.entityKind !== 'npc') {
        ids.add(token.link.characterId);
      }
    }
    return Array.from(ids).sort();
  }, [sceneTokens]);

  useEffect(() => {
    if (!user || !scenePartyId) return;
    const channels: RealtimeChannel[] = [];
    const localUnsubs: Array<() => void> = [];
    const watchedChannels = new Set<string>([`party-sync:${scenePartyId}`]);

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

      const nextChar: Character = {
        ...existing,
        name: typeof payload.name === 'string' ? payload.name : existing.name,
        data: mergedData,
        updated_at: new Date().toISOString(),
      };
      charsByIdRef.current.set(charId, nextChar);
      setAssignableEntities((prev) =>
        prev.map((entry) =>
          entry.id === charId && entry.entityKind === 'character'
            ? {
                ...entry,
                name: nextChar.name || entry.name,
                character: nextChar,
              }
            : entry
        )
      );
      const nextVitals = extractVitalsFromCharacter(nextChar, getEntryByName);
      setVitalsByCharId((prev) => {
        const next = new Map(prev);
        next.set(charId, nextVitals);
        return next;
      });
    };

    const handlePartyVitals = (payload: PartyVitalsSyncPayload) => {
      if (!payload?.character_id) return;
      setVitalsByCharId((prev) => {
        const next = new Map(prev);
        next.set(payload.character_id, applyPartyVitalsPayload(prev.get(payload.character_id), payload));
        return next;
      });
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
      if (!state || !Array.isArray(state.combatants)) return;
      setVitalsByCharId((prev) => {
        let changed = false;
        const next = new Map(prev);
        for (const c of state.combatants) {
          if (c.sourceCharacterId) {
            const currentSnap = next.get(c.sourceCharacterId);
            const safeVMax = Math.max(1, c.vigorMax);
            next.set(c.sourceCharacterId, {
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
              updatedAt: state.updatedAt || new Date().toISOString(),
            });
            changed = true;
          } else if (isPartyLeaderRef.current && c.kind === 'npc' && c.sourceNpcId) {
            const currentSnap = next.get(c.sourceNpcId);
            const safeVMax = Math.max(1, c.vigorMax);
            next.set(c.sourceNpcId, {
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
              updatedAt: state.updatedAt || new Date().toISOString(),
            });
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    };

    // Listen to character sheet patches + DB updates for linked party PCs
    for (const charId of linkedPcIds) {
      const charChannelName = `char-sync:${charId}`;
      watchedChannels.add(charChannelName);

      localUnsubs.push(
        subscribeLocalRealtime(charChannelName, (event, payload, senderToken) => {
          if (senderToken === localSenderTokenRef.current) return;
          if (event === 'sheet:patch') {
            applyCharPatch(charId, payload as {
              senderId?: string;
              patch?: Partial<CharacterData>;
              data?: CharacterData;
              name?: string;
            });
          }
        })
      );

      const ch = supabase
        .channel(charChannelName, { config: { broadcast: { self: false } } })
        .on('broadcast', { event: 'sheet:patch' }, (msg) => {
          applyCharPatch(charId, msg.payload as {
            senderId?: string;
            patch?: Partial<CharacterData>;
            data?: CharacterData;
            name?: string;
          });
        })
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'characters', filter: `id=eq.${charId}` },
          (payload) => {
            const updatedRow = payload.new as Character | undefined;
            if (!updatedRow?.id) return;
            const normalizedChar: Character = {
              ...updatedRow,
              data: safeCharacterData(updatedRow.data),
            };
            charsByIdRef.current.set(charId, normalizedChar);
            setAssignableEntities((prev) =>
              prev.map((entry) =>
                entry.id === charId && entry.entityKind === 'character'
                  ? {
                      ...entry,
                      name: normalizedChar.name || entry.name,
                      character: normalizedChar,
                    }
                  : entry
              )
            );
            const nextVitals = extractVitalsFromCharacter(normalizedChar, getEntryByName);
            setVitalsByCharId((prev) => {
              const next = new Map(prev);
              next.set(charId, nextVitals);
              return next;
            });
          }
        )
        .subscribe();

      channels.push(ch);
    }

    // Listen to same-tab party events (from embedded PartyDetail / CombatTracker / NPC Storage)
    const partyChannelName = `party-sync:${scenePartyId}`;
    localUnsubs.push(
      subscribeLocalRealtime(partyChannelName, (event, payload, senderToken) => {
        if (senderToken === localSenderTokenRef.current) return;
        if (event === 'party:vitals') {
          handlePartyVitals(payload as PartyVitalsSyncPayload);
        } else if (event === 'party:npc-vitals') {
          handlePartyNpcVitals(payload as PartyNpcVitalsSyncPayload);
        } else if (event === 'party:combat') {
          handlePartyCombat(payload as CombatEncounterState);
        } else if (event === 'party:roster') {
          void loadReverieData();
        }
      })
    );

    // Re-attach if an embedded CharacterSheet/PartyDetail unmounted & released a shared channel
    localUnsubs.push(
      subscribeRealtimeChannelReleased((releasedName) => {
        if (watchedChannels.has(releasedName)) {
          setChannelEpoch((n) => n + 1);
        }
      })
    );

    // Listen to linked party Supabase channel
    const partyChannel = supabase
      .channel(partyChannelName, { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'party:vitals' }, (msg) => {
        handlePartyVitals(msg.payload as PartyVitalsSyncPayload);
      })
      .on('broadcast', { event: 'party:npc-vitals' }, (msg) => {
        handlePartyNpcVitals(msg.payload as PartyNpcVitalsSyncPayload);
      })
      .on('broadcast', { event: 'party:combat' }, (msg) => {
        handlePartyCombat(msg.payload as CombatEncounterState);
      })
      .on('broadcast', { event: 'party:roster' }, () => {
        void loadReverieData();
      })
      .subscribe();

    channels.push(partyChannel);

    return () => {
      for (const unsub of localUnsubs) {
        unsub();
      }
      for (const ch of channels) {
        supabase.removeChannel(ch);
      }
    };
  }, [user, scenePartyId, linkedPcIds, getEntryByName, loadReverieData, channelEpoch]);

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

  // 7. Token Assignment & Canvas Actions
  const assignTokenToEntity = useCallback(
    async (
      tokenId: string,
      entry: AssignableEntityEntry,
      options: {
        showVitals: boolean;
        showAp: boolean;
        position: VitalsBarPosition;
      }
    ) => {
      const link: TokenCharacterLink = {
        characterId: entry.id,
        characterName: entry.name,
        entityKind: entry.entityKind,
        partyId: entry.partyId || scenePartyId || undefined,
        showVitals: options.showVitals,
        showAp: options.showAp,
        position: options.position,
        updatedAt: new Date().toISOString(),
      };

      const snapshot =
        entry.entityKind === 'npc' && entry.npc
          ? extractVitalsFromNpc(entry.npc)
          : entry.character
            ? extractVitalsFromCharacter(entry.character, getEntryByName)
            : vitalsByCharIdRef.current.get(entry.id);

      let nextMap = new Map(vitalsByCharIdRef.current);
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
        if (link.showVitals) {
          await syncCanvasTokenVitals(nextMap, true);
        } else {
          await removeCanvasVitalsForToken(tokenId);
        }
      }
    },
    [getEntryByName, scenePartyId]
  );

  const updateTokenLinkOptions = useCallback(
    async (
      tokenId: string,
      patch: Partial<Pick<TokenCharacterLink, 'showVitals' | 'showAp' | 'position'>>
    ) => {
      if (!OBR.isAvailable || !OBR.isReady) return;
      let shouldShow = true;
      await OBR.scene.items.updateItems([tokenId], (items) => {
        for (const item of items) {
          const existing = readTokenLink(item);
          if (!existing) continue;
          const nextLink: TokenCharacterLink = {
            ...existing,
            ...patch,
            updatedAt: new Date().toISOString(),
          };
          shouldShow = nextLink.showVitals;
          item.metadata[TOKEN_LINK_META_KEY] = nextLink;
        }
      });

      if (shouldShow) {
        await syncCanvasTokenVitals(vitalsByCharIdRef.current, true);
      } else {
        await removeCanvasVitalsForToken(tokenId);
      }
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

        let nextVigor = currentSnap.vigor;
        let nextTvg = currentSnap.tvg;
        let nextStrain = currentSnap.strain;
        let nextDp = currentSnap.dp;
        let nextAp = currentSnap.ap;

        if (key === 'vigor') {
          const tvgAbsorbed = amount < 0 ? Math.min(nextTvg, -amount) : 0;
          nextTvg = Math.max(0, nextTvg - tvgAbsorbed);
          const adjusted = amount + tvgAbsorbed;
          nextVigor = Math.max(-vMax, Math.min(vMax, nextVigor + adjusted));
        } else if (key === 'tvg') {
          nextTvg = Math.max(0, nextTvg + amount);
        } else if (key === 'strain') {
          nextStrain = Math.max(0, Math.min(sMax * 2, nextStrain + amount));
        } else if (key === 'dp') {
          nextDp = Math.max(0, Math.min(dMax, nextDp + amount));
        } else if (key === 'ap') {
          nextAp = Math.max(0, nextAp + amount);
        }

        const updatedAt = new Date().toISOString();
        const nextNpc: CustomNpc = ensureNpcTrackers({
          ...ensured,
          partyId: scenePartyId,
          trackers: {
            vigor: nextVigor,
            tvg: nextTvg,
            strain: nextStrain,
            dp: nextDp,
            ap: nextAp,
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
          vigor: nextVigor,
          tvg: nextTvg,
          vigorMax: vMax,
          strain: nextStrain,
          strainMax: sMax,
          dp: nextDp,
          dpMax: dMax,
          ap: nextAp,
          apMax: aMax,
          updatedAt,
        };

        const nextVitalsMap = new Map(vitalsByCharIdRef.current);
        nextVitalsMap.set(entityId, nextSnap);
        setVitalsByCharId(nextVitalsMap);

        await syncCanvasTokenVitals(nextVitalsMap, true);
        await syncUpsertPartyNpcToCloud(user.id, scenePartyId, nextNpc);

        const npcPayload: PartyNpcVitalsSyncPayload = {
          npc_id: entityId,
          party_id: scenePartyId,
          name: nextNpc.name,
          vigor: nextVigor,
          tvg: nextTvg,
          vigorMax: vMax,
          strain: nextStrain,
          strainMax: sMax,
          dp: nextDp,
          dpMax: dMax,
          ap: nextAp,
          apMax: aMax,
          updated_at: updatedAt,
        };
        await sendEphemeralBroadcast(
          `party-sync:${scenePartyId}`,
          'party:npc-vitals',
          npcPayload,
          localSenderTokenRef.current
        );
        return;
      }

      const char = charsByIdRef.current.get(entityId);
      if (!char) return;

      const currentData = safeCharacterData(char.data);
      const currentSnap =
        vitalsByCharIdRef.current.get(entityId) || extractVitalsFromCharacter(char, getEntryByName);

      let nextVigor = currentSnap.vigor;
      let nextTvg = currentSnap.tvg;
      let nextStrain = currentSnap.strain;
      let nextDp = currentSnap.dp;
      let nextAp = currentSnap.ap;

      const vMax = vigorMax(currentData);
      const sMax = strainMax(currentData);
      const dMax = dpMax(currentData);
      const aMax = apMax(currentData, getEntryByName);

      if (key === 'vigor') {
        const tvgAbsorbed = amount < 0 ? Math.min(nextTvg, -amount) : 0;
        nextTvg = Math.max(0, nextTvg - tvgAbsorbed);
        const adjusted = amount + tvgAbsorbed;
        nextVigor = Math.max(-vMax, Math.min(vMax, nextVigor + adjusted));
      } else if (key === 'tvg') {
        nextTvg = Math.max(0, nextTvg + amount);
      } else if (key === 'strain') {
        nextStrain = Math.max(0, Math.min(sMax * 2, nextStrain + amount));
      } else if (key === 'dp') {
        nextDp = Math.max(0, Math.min(dMax, nextDp + amount));
      } else if (key === 'ap') {
        nextAp = Math.max(0, nextAp + amount);
      }

      const nextTrackers: CharacterData['trackers'] = {
        ...currentData.trackers,
        vigor: nextVigor,
        tvg: nextTvg,
        strain: nextStrain,
        dp: nextDp,
        ap: nextAp,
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
        vigor: nextVigor,
        tvg: nextTvg,
        vigorMax: vMax,
        strain: nextStrain,
        strainMax: sMax,
        dp: nextDp,
        dpMax: dMax,
        ap: nextAp,
        apMax: aMax,
        updatedAt,
      };

      const nextVitalsMap = new Map(vitalsByCharIdRef.current);
      nextVitalsMap.set(entityId, nextSnap);
      setVitalsByCharId(nextVitalsMap);

      await syncCanvasTokenVitals(nextVitalsMap, true);

      await saveAndMirrorCharacter({
        characterId: entityId,
        data: nextData,
        updatedAt,
      });

      await sendEphemeralBroadcast(
        `char-sync:${entityId}`,
        'sheet:patch',
        {
          senderId: clientSessionIdRef.current,
          patch: { trackers: nextTrackers },
        },
        localSenderTokenRef.current
      );

      if (scenePartyId) {
        const vitalsPayload: PartyVitalsSyncPayload = {
          character_id: entityId,
          name: nextChar.name,
          vigor: nextVigor,
          tvg: nextTvg,
          vigorMax: vMax,
          strain: nextStrain,
          strainMax: sMax,
          dp: nextDp,
          dpMax: dMax,
          ap: nextAp,
          apMax: aMax,
          updated_at: updatedAt,
        };
        await sendEphemeralBroadcast(
          `party-sync:${scenePartyId}`,
          'party:vitals',
          vitalsPayload,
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
    await syncCanvasTokenVitals(vitalsByCharIdRef.current, true);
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
  };
}
