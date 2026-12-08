import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from './supabase';
import type {
  AllowedEditor,
  Character,
  CharacterData,
  PartyMessage,
  PartyNotificationPayload,
} from './types';
import { useCompendium } from './CompendiumContext';
import { 
  ORIGIN_EFFECTS, ORIGIN_CHOICES, CORE_SKILLS, SPECIAL_SKILL_ATTRIBUTES, 
  getMinSkillRank, SKILL_XP_COSTS, getMaxAttribute, 
  getMaxAttributePoints, getSpentAttributePoints,
  type Tab, type LevelUpTarget 
} from './components/sheet/utils';
import { getCoreSkillAttribute } from './constants/reverie';
import {
  isTextInputPatch,
  normalizeCharacter,
  saveAndMirrorCharacter,
} from './utils/characterSync';
import { createCharacterSheetExport } from './utils/characterSheetTransfer';
import {
  addTransferredItemToData,
  executePartyTransferAction,
  getLeaderGiftAckForUser,
  getLeaderGiftAckKey,
  postPartyTransferAck,
} from './utils/itemTransfer';
import { applyVitalTrackerDelta, buildCharacterVitalsPayload } from './utils/vitalMath';
import { vigorMax, strainMax, dpMax, apMax } from './calc';
import {
  getMaxAccessibleAbilityRank,
  isSkillInspired,
  getSkillMaxRank,
  getSpendableXp,
  type AbilityPickTask,
} from './components/sheet/progression/progressionData';
import { sendEphemeralBroadcast, useVisibilityRealtime } from './hooks/useVisibilityRealtime';
import { useAutoSaveSetting, getAutoSaveDelayMs } from './hooks/useAutoSaveSetting';
import { useBodyScrollLock } from './hooks/useBodyScrollLock';
import { useTheme } from './theme/ThemeContext';
import { resolveDynamicConvictionThemeId } from './theme/themes';

import Header, { type DragSkillTarget } from './components/sheet/Header';
import GameplaySection from './components/sheet/GameplaySection';
import NarrativeSection from './components/sheet/NarrativeSection';
import ProgressionSection from './components/sheet/ProgressionSection';
import Footer from './components/sheet/Footer';
import SettingsModal from './components/SettingsModal';
import PrintCharacterSheet from './components/sheet/PrintCharacterSheet';
import PartyNotificationPopup from './components/party/PartyNotificationPopup';
import PartyDateTransitionPopup, { type PartyDateTransition } from './components/party/PartyDateTransitionPopup';
import { normalizeCalendarDate } from './reverieCalendar';
import { CrisisModal } from './components/sheet/narrative/ConvictionsCard';
import {
  applyDestinyToSession,
  buildConvictionCheckSession,
  buildRollLogEntry,
  buildSkillRollSession,
  computeRollOutcome,
  exertDieInSession,
  getExertStrainCost,
  serializeRollLog,
  type ActiveRollSession,
} from './utils/diceRoller';

const InventoryModal = lazy(() => import('./components/sheet/modals/InventoryModal'));
const LevelUpModal = lazy(() => import('./components/sheet/modals/Modals').then((m) => ({ default: m.LevelUpModal })));
const OriginModal = lazy(() => import('./components/sheet/modals/Modals').then((m) => ({ default: m.OriginModal })));
const ClassModal = lazy(() => import('./components/sheet/modals/Modals').then((m) => ({ default: m.ClassModal })));
const SpecialSkillModal = lazy(() => import('./components/sheet/modals/Modals').then((m) => ({ default: m.SpecialSkillModal })));
const AbilityModal = lazy(() => import('./components/sheet/modals/Modals').then((m) => ({ default: m.AbilityModal })));
const PathModal = lazy(() => import('./components/sheet/modals/Modals').then((m) => ({ default: m.PathModal })));
const DisciplineModal = lazy(() => import('./components/sheet/modals/Modals').then((m) => ({ default: m.DisciplineModal })));
const DiceRollerModal = lazy(() => import('./components/sheet/dice/DiceRollerModal'));
const DiscoRollOverlay = lazy(() => import('./components/sheet/dice/DiscoRollOverlay'));
const StrainConvictionPromptModal = lazy(() => import('./components/sheet/dice/StrainConvictionPromptModal'));

export default function CharacterSheet({
  id,
  onBack,
  onNavigateToRules,
  currentUserId,
  currentUserEmail = '',
  currentUsername = '',
  onUsernameUpdated,
  partyId,
  readOnly = false,
  initialCharacter,
  registerNavigationGuard,
}: {
  id: string;
  onBack: () => void;
  onNavigateToRules?: (chapterId: string, sectionId: string) => void;
  currentUserId?: string;
  currentUserEmail?: string;
  currentUsername?: string;
  onUsernameUpdated?: (newUsername: string) => void;
  partyId?: string;
  readOnly?: boolean;
  initialCharacter?: Character;
  registerNavigationGuard?: (guard: ((proceed: () => void) => boolean) | null) => void;
}) {
  const { getAbilities, getEntryByName, loading: compendiumLoading } = useCompendium();
  const { setOverrideThemeId } = useTheme();
  const [autoSaveMode] = useAutoSaveSetting();
  const autoSaveModeRef = useRef(autoSaveMode);
  autoSaveModeRef.current = autoSaveMode;

  const [char, setChar] = useState<Character | null>(null);
  const [isAuthoritativeDbChar, setIsAuthoritativeDbChar] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<
    | { type: 'back' }
    | { type: 'rules'; chapterId: string; sectionId: string }
    | { type: 'custom'; proceed: () => void }
    | null
  >(null);
  const [activeTab, setActiveTab] = useState<Tab>('gameplay');
  const [isSheetSettingsOpen, setIsSheetSettingsOpen] = useState(false);
  const [notificationQueue, setNotificationQueue] = useState<PartyNotificationPayload[]>([]);
  const [dateTransition, setDateTransition] = useState<PartyDateTransition | null>(null);

  useBodyScrollLock(Boolean(pendingNavigation));

  const [pulseState, setPulseState] = useState<'none' | 'active' | 'fading'>('none');

  const [levelUpTarget, setLevelUpTarget] = useState<LevelUpTarget | null>(null);
  const [isOriginModalOpen, setIsOriginModalOpen] = useState(false);
  const [isClassModalOpen, setIsClassModalOpen] = useState(false);
  const [isPathModalOpen, setIsPathModalOpen] = useState(false);
  const [isDisciplineModalOpen, setIsDisciplineModalOpen] = useState(false);
  const [modalDisciplineIndex, setModalDisciplineIndex] = useState<number | null>(null);
  const [isSpecialSkillModalOpen, setIsSpecialSkillModalOpen] = useState(false);
  const [modalSpecialSkillIndex, setModalSpecialSkillIndex] = useState<number | null>(null);
  const [isAbilityModalOpen, setIsAbilityModalOpen] = useState(false);
  const [modalAbilityIndex, setModalAbilityIndex] = useState<number | null>(null);
  const [abilityPickQueue, setAbilityPickQueue] = useState<AbilityPickTask[]>([]);
  const [abilityPickTotal, setAbilityPickTotal] = useState(0);
  const [isInventoryModalOpen, setIsInventoryModalOpen] = useState(false);
  const [isCrisisNotifOpen, setIsCrisisNotifOpen] = useState(false);
  const [crisisLockedSlot, setCrisisLockedSlot] = useState<number | null>(null);
  const [isDiceRollerOpen, setIsDiceRollerOpen] = useState(false);
  const [activeRollSession, setActiveRollSession] = useState<ActiveRollSession | null>(null);
  const [dragHoverSkill, setDragHoverSkill] = useState<DragSkillTarget | null>(null);
  const [isStrainConvictionPromptOpen, setIsStrainConvictionPromptOpen] = useState(false);

  const pendingStrainCrisisCheckRef = useRef(false);
  const clientSessionIdRef = useRef(crypto.randomUUID());
  const charRef = useRef<Character | null>(null);
  const dirtyRef = useRef(false);
  const effectiveReadOnlyRef = useRef(true);
  const sharedPartyIdsRef = useRef<string[]>(partyId ? [partyId] : []);

  const debounceSaveTimerRef = useRef<number | null>(null);
  const textBroadcastTimerRef = useRef<number | null>(null);
  const pendingTextPatchRef = useRef<Partial<CharacterData>>({});

  const isOwner = Boolean(char && currentUserId && char.user_id === currentUserId);
  const allowedEditors: AllowedEditor[] =
    char?.allowed_editors ?? char?.data?.allowedEditors ?? [];
  const isAllowedEditor = Boolean(
    char && currentUserId && allowedEditors.some(ed => ed.user_id === currentUserId)
  );
  const canEdit = Boolean(
    char &&
    isAuthoritativeDbChar &&
    (isOwner || isAllowedEditor || (!currentUserId && !readOnly))
  );
  const effectiveReadOnly = !canEdit;
  effectiveReadOnlyRef.current = effectiveReadOnly;

  const clearSyncTimers = useCallback(() => {
    if (debounceSaveTimerRef.current !== null) {
      window.clearTimeout(debounceSaveTimerRef.current);
      debounceSaveTimerRef.current = null;
    }
    if (textBroadcastTimerRef.current !== null) {
      window.clearTimeout(textBroadcastTimerRef.current);
      textBroadcastTimerRef.current = null;
    }
    pendingTextPatchRef.current = {};
  }, []);

  const buildPatchedCharacter = useCallback(
    (prev: Character, p: Partial<CharacterData>, preserveTrackersExact = false): Character => {
      const merged: CharacterData = { ...prev.data, ...p };

      if (!p.trackers && !preserveTrackersExact) {
        const prevVigorMax = vigorMax(prev.data);
        const nextVigorMax = vigorMax(merged);
        const deltaVigorMax = nextVigorMax - prevVigorMax;

        const prevDpMax = dpMax(prev.data);
        const nextDpMax = dpMax(merged);
        const deltaDpMax = nextDpMax - prevDpMax;

        const prevArmourId = prev.data.equipment?.armour || '';
        const nextArmourId = merged.equipment?.armour || '';
        const equippedNewArmour = Boolean(nextArmourId && nextArmourId !== prevArmourId);
        const prevApMax = apMax(prev.data, getEntryByName);
        const nextApMax = apMax(merged, getEntryByName);
        const deltaApMax = nextApMax - prevApMax;

        if (deltaVigorMax !== 0 || deltaDpMax !== 0 || deltaApMax !== 0 || equippedNewArmour) {
          const nextVigor =
            deltaVigorMax !== 0
              ? Math.max(
                  -nextVigorMax,
                  Math.min(nextVigorMax, merged.trackers.vigor + deltaVigorMax)
                )
              : merged.trackers.vigor;

          const nextDp =
            deltaDpMax !== 0
              ? Math.max(0, Math.min(nextDpMax, merged.trackers.dp + deltaDpMax))
              : merged.trackers.dp;

          const nextAp = equippedNewArmour
            ? nextApMax
            : deltaApMax !== 0
            ? Math.max(0, (merged.trackers.ap ?? 0) + deltaApMax)
            : merged.trackers.ap;

          merged.trackers = {
            ...merged.trackers,
            vigor: nextVigor,
            dp: nextDp,
            ap: nextAp,
            apInitialized:
              equippedNewArmour || deltaApMax !== 0 ? true : merged.trackers.apInitialized,
          };
        }
      }

      return {
        ...prev,
        data: {
          ...merged,
          progression: {
            ...merged.progression,
            spendableXp: getSpendableXp(merged),
          },
        },
      };
    },
    [getEntryByName]
  );

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    dirtyRef.current = false;
    setHasUnsavedChanges(false);
    setSaved(false);
    clearSyncTimers();

    sharedPartyIdsRef.current = partyId ? [partyId] : [];

    async function loadSharedPartyMembership() {
      const { data: rows } = await supabase
        .from('party_characters')
        .select('party_id')
        .eq('character_id', id);

      if (cancelled || !rows) return;
      const ids = new Set<string>(partyId ? [partyId] : []);
      for (const r of rows as any[]) {
        if (r.party_id) ids.add(r.party_id);
      }
      sharedPartyIdsRef.current = Array.from(ids);
    }

    async function loadCharacter() {
      loadSharedPartyMembership();

      const { data: liveChar } = await supabase
        .from('characters')
        .select('*')
        .eq('id', id)
        .single();

      if (cancelled) return;

      if (liveChar) {
        const normalized = normalizeCharacter(liveChar as Character, getEntryByName);
        charRef.current = normalized;
        setChar(normalized);
        setIsAuthoritativeDbChar(true);
        return;
      }

      if (initialCharacter && initialCharacter.id === id) {
        const normalized = normalizeCharacter(initialCharacter, getEntryByName);
        charRef.current = normalized;
        setChar(normalized);
        setIsAuthoritativeDbChar(false);
        return;
      }

      if (partyId) {
        const { data: sharedRow, error: sharedErr } = await supabase
          .from('party_characters')
          .select('*')
          .eq('party_id', partyId)
          .eq('character_id', id)
          .single();

        if (cancelled) return;

        if (sharedRow && !sharedErr) {
          const snapshotChar: Character = {
            id: sharedRow.character_id,
            user_id: sharedRow.user_id,
            name: sharedRow.character_name || 'Unnamed Character',
            data: sharedRow.character_data || {},
            allowed_editors: Array.isArray(sharedRow.character_data?.allowedEditors)
              ? sharedRow.character_data.allowedEditors
              : [],
            created_at: sharedRow.created_at,
            updated_at: sharedRow.created_at,
          };
          const normalized = normalizeCharacter(snapshotChar, getEntryByName);
          charRef.current = normalized;
          setChar(normalized);
          setIsAuthoritativeDbChar(false);
          return;
        }
      }

      setLoadError('Character not found or you do not have permission to view it.');
    }

    loadCharacter();

    return () => {
      cancelled = true;
      clearSyncTimers();
    };
  }, [id, partyId, initialCharacter, clearSyncTimers]);

  const persistCharacterToDb = useCallback(async (target: Character): Promise<boolean> => {
    if (!target || effectiveReadOnlyRef.current) return false;
    setSaving(true);
    setSaveError(null);
    const { error } = await saveAndMirrorCharacter({
      characterId: target.id,
      name: target.name,
      data: target.data,
    });

    if (!error) {
      dirtyRef.current = false;
      setHasUnsavedChanges(false);
      setSaveError(null);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2000);
    } else {
      setSaveError(error.message || 'Failed to save changes to the database.');
    }

    setSaving(false);
    return !error;
  }, []);

  const { broadcast } = useVisibilityRealtime({
    channelName: id ? `char-sync:${id}` : null,
    enabled: Boolean(id && char),
    broadcastHandlers: {
      'sheet:patch': (payload) => {
        if (!payload || payload.senderId === clientSessionIdRef.current || !charRef.current) return;

        let nextChar = charRef.current;
        if (payload.patch && typeof payload.patch === 'object') {
          nextChar = buildPatchedCharacter(nextChar, payload.patch as Partial<CharacterData>, true);
        } else if (payload.data) {
          nextChar = normalizeCharacter(
            { ...nextChar, data: payload.data as CharacterData },
            getEntryByName
          );
        }
        if (typeof payload.name === 'string') {
          nextChar = { ...nextChar, name: payload.name };
        }

        charRef.current = nextChar;
        setChar(nextChar);
        // Receiving tab does NOT own the save timer or mark dirty
      },
      'sheet:permissions': (payload) => {
        if (!payload || payload.senderId === clientSessionIdRef.current || !charRef.current) return;
        const nextEditors = Array.isArray(payload.allowed_editors) ? payload.allowed_editors : [];
        const updated: Character = {
          ...charRef.current,
          allowed_editors: nextEditors,
          data: {
            ...charRef.current.data,
            allowedEditors: nextEditors,
          },
        };
        charRef.current = updated;
        setChar(updated);
      },
      'party:notify': async (payload: PartyNotificationPayload) => {
        if (!payload?.id || !currentUserId || !Array.isArray(payload.targetUserIds)) return;
        if (!payload.targetUserIds.includes(currentUserId)) return;

        let belongsToParty =
          Boolean(partyId && payload.partyId === partyId) ||
          sharedPartyIdsRef.current.includes(payload.partyId);

        if (!belongsToParty && payload.partyId) {
          const { data: membershipRow } = await supabase
            .from('party_characters')
            .select('party_id')
            .eq('character_id', id)
            .eq('party_id', payload.partyId)
            .maybeSingle();
          if (membershipRow?.party_id) {
            sharedPartyIdsRef.current = Array.from(new Set([...sharedPartyIdsRef.current, membershipRow.party_id]));
            belongsToParty = true;
          }
        }

        if (!belongsToParty) return;

        setNotificationQueue(prev => {
          if (prev.some(n => n.id === payload.id)) return prev;
          return [...prev, payload];
        });
      },
    },
    onBeforeHide: () => {
      if (textBroadcastTimerRef.current !== null && Object.keys(pendingTextPatchRef.current).length > 0) {
        window.clearTimeout(textBroadcastTimerRef.current);
        textBroadcastTimerRef.current = null;
        broadcast('sheet:patch', {
          senderId: clientSessionIdRef.current,
          patch: pendingTextPatchRef.current,
        });
        pendingTextPatchRef.current = {};
      }
      if (debounceSaveTimerRef.current !== null) {
        window.clearTimeout(debounceSaveTimerRef.current);
        debounceSaveTimerRef.current = null;
      }
      if (
        autoSaveModeRef.current !== 'off' &&
        dirtyRef.current &&
        charRef.current &&
        !effectiveReadOnlyRef.current
      ) {
        persistCharacterToDb(charRef.current);
      }
    },
    onResumeFromHidden: async () => {
      const { data: sharedRows } = await supabase
        .from('party_characters')
        .select('party_id')
        .eq('character_id', id);
      if (sharedRows) {
        const ids = new Set<string>(partyId ? [partyId] : []);
        for (const r of sharedRows as any[]) {
          if (r.party_id) ids.add(r.party_id);
        }
        sharedPartyIdsRef.current = Array.from(ids);
      }

      if (dirtyRef.current) return;
      const { data: fresh } = await supabase
        .from('characters')
        .select('*')
        .eq('id', id)
        .single();
      if (fresh) {
        const normalized = normalizeCharacter(fresh as Character, getEntryByName);
        charRef.current = normalized;
        setChar(normalized);
        setIsAuthoritativeDbChar(true);
      }
    },
  });

  const activePartyId = partyId || sharedPartyIdsRef.current[0];
  useVisibilityRealtime({
    channelName: activePartyId ? `party-sync:${activePartyId}` : null,
    enabled: Boolean(activePartyId && char),
    broadcastHandlers: {
      'party:calendar': (payload) => {
        if (!payload?.calendar_date) return;
        const nextDate = normalizeCalendarDate(payload.calendar_date);
        const prevSource = payload.previous_date;
        if (prevSource) {
          const prevDate = normalizeCalendarDate(prevSource);
          if (
            prevDate.day !== nextDate.day ||
            prevDate.monthIndex !== nextDate.monthIndex ||
            prevDate.year !== nextDate.year
          ) {
            setDateTransition({
              id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
              previousDate: prevDate,
              nextDate,
            });
          }
        }
      },
      'party:notify': async (payload: PartyNotificationPayload) => {
        if (!payload?.id || !currentUserId || !Array.isArray(payload.targetUserIds)) return;
        if (!payload.targetUserIds.includes(currentUserId)) return;
        setNotificationQueue(prev => {
          if (prev.some(n => n.id === payload.id)) return prev;
          return [...prev, payload];
        });
      },
    },
  });

  const emitPartyVitalsIfChanged = useCallback(
    (prevChar: Character | null, nextChar: Character, force = false) => {
      const partyIds = sharedPartyIdsRef.current;
      if (partyIds.length === 0) return;

      const nextVMax = vigorMax(nextChar.data);
      const nextSMax = strainMax(nextChar.data);
      const nextDMax = dpMax(nextChar.data);
      const nextAMax = apMax(nextChar.data, getEntryByName);

      const nextV = nextChar.data.trackers.vigor;
      const nextTvg = nextChar.data.trackers.tvg;
      const nextS = nextChar.data.trackers.strain;
      const nextD = nextChar.data.trackers.dp;
      const nextA = nextChar.data.trackers.ap ?? 0;

      if (!force && prevChar) {
        const prevVMax = vigorMax(prevChar.data);
        const prevSMax = strainMax(prevChar.data);
        const prevDMax = dpMax(prevChar.data);
        const prevAMax = apMax(prevChar.data, getEntryByName);

        const unchanged =
          prevChar.name === nextChar.name &&
          prevChar.data.trackers.vigor === nextV &&
          prevChar.data.trackers.tvg === nextTvg &&
          prevVMax === nextVMax &&
          prevChar.data.trackers.strain === nextS &&
          prevSMax === nextSMax &&
          prevChar.data.trackers.dp === nextD &&
          prevDMax === nextDMax &&
          (prevChar.data.trackers.ap ?? 0) === nextA &&
          prevAMax === nextAMax;

        if (unchanged) return;
      }

      const payload = buildCharacterVitalsPayload(nextChar, getEntryByName);

      for (const pid of partyIds) {
        sendEphemeralBroadcast(`party-sync:${pid}`, 'party:vitals', payload);
      }
    },
    [getEntryByName]
  );

  const emitPatchBroadcast = useCallback(
    (deltaPatch: Partial<CharacterData>, isText: boolean) => {
      if (!isText) {
        // Flush any buffered text patch together with this immediate discrete click
        let combined = deltaPatch;
        if (textBroadcastTimerRef.current !== null) {
          window.clearTimeout(textBroadcastTimerRef.current);
          textBroadcastTimerRef.current = null;
          combined = { ...pendingTextPatchRef.current, ...deltaPatch };
          pendingTextPatchRef.current = {};
        }
        broadcast('sheet:patch', {
          senderId: clientSessionIdRef.current,
          patch: combined,
        });
        return;
      }

      // Throttle text input typing to ~400ms
      pendingTextPatchRef.current = {
        ...pendingTextPatchRef.current,
        ...deltaPatch,
      };
      if (textBroadcastTimerRef.current === null) {
        textBroadcastTimerRef.current = window.setTimeout(() => {
          textBroadcastTimerRef.current = null;
          const patchToSend = pendingTextPatchRef.current;
          pendingTextPatchRef.current = {};
          if (Object.keys(patchToSend).length === 0) return;
          broadcast('sheet:patch', {
            senderId: clientSessionIdRef.current,
            patch: patchToSend,
          });
        }, 400);
      }
    },
    [broadcast]
  );

  const scheduleDebouncedSave = useCallback(
    (target: Character) => {
      if (debounceSaveTimerRef.current !== null) {
        window.clearTimeout(debounceSaveTimerRef.current);
        debounceSaveTimerRef.current = null;
      }
      const delayMs = getAutoSaveDelayMs(autoSaveModeRef.current);
      if (delayMs === null) return;
      debounceSaveTimerRef.current = window.setTimeout(() => {
        debounceSaveTimerRef.current = null;
        if (dirtyRef.current && charRef.current && !effectiveReadOnlyRef.current) {
          persistCharacterToDb(charRef.current);
        } else if (dirtyRef.current && !effectiveReadOnlyRef.current) {
          persistCharacterToDb(target);
        }
      }, delayMs);
    },
    [persistCharacterToDb]
  );

  useEffect(() => {
    if (autoSaveMode === 'off') {
      if (debounceSaveTimerRef.current !== null) {
        window.clearTimeout(debounceSaveTimerRef.current);
        debounceSaveTimerRef.current = null;
      }
      return;
    }
    if (dirtyRef.current && charRef.current && !effectiveReadOnlyRef.current) {
      scheduleDebouncedSave(charRef.current);
    }
  }, [autoSaveMode, scheduleDebouncedSave]);

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (!registerNavigationGuard) return;
    registerNavigationGuard((proceed) => {
      if (!effectiveReadOnlyRef.current && dirtyRef.current) {
        setPendingNavigation({ type: 'custom', proceed });
        return false;
      }
      return true;
    });
    return () => {
      registerNavigationGuard(null);
    };
  }, [registerNavigationGuard]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!effectiveReadOnlyRef.current && charRef.current) {
          if (debounceSaveTimerRef.current !== null) {
            window.clearTimeout(debounceSaveTimerRef.current);
            debounceSaveTimerRef.current = null;
          }
          void persistCharacterToDb(charRef.current);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [persistCharacterToDb]);

  const dynamicSheetThemeId = char?.data?.dynamicTheme
    ? resolveDynamicConvictionThemeId(char.data.convictions)
    : null;

  useEffect(() => {
    setOverrideThemeId(dynamicSheetThemeId);
  }, [dynamicSheetThemeId, setOverrideThemeId]);

  useEffect(() => {
    return () => {
      setOverrideThemeId(null);
    };
  }, [setOverrideThemeId]);

  useEffect(() => {
    if (compendiumLoading || !char) return;
    const targetMaxAp = apMax(char.data, getEntryByName);
    if (!char.data.trackers.apInitialized && (char.data.trackers.ap ?? 0) === 0 && targetMaxAp > 0) {
      setChar(prev => {
        if (!prev) return prev;
        if (prev.data.trackers.apInitialized || (prev.data.trackers.ap ?? 0) !== 0) return prev;
        const next: Character = {
          ...prev,
          data: {
            ...prev.data,
            trackers: {
              ...prev.data.trackers,
              ap: targetMaxAp,
              apInitialized: true,
            },
          },
        };
        charRef.current = next;
        return next;
      });
    }
  }, [compendiumLoading, char?.id]);

  if (loadError) {
    return (
      <div className="w-full min-h-screen rev-canvas flex flex-col items-center justify-center p-6 text-center gap-4">
        <p className="text-red-400 text-lg">{loadError}</p>
        <button
          onClick={onBack}
          className="px-4 py-2 rev-btn-secondary font-bold text-sm"
        >
          ← Back
        </button>
      </div>
    );
  }

  if (!char) {
    return (
      <p className="text-gray-400 p-8 text-center text-xl h-screen flex items-center justify-center rev-canvas">
        Loading character...
      </p>
    );
  }

  const baseStrainMax = strainMax(char.data);
  const isCritical = char.data.trackers.strain > baseStrainMax || char.data.trackers.vigor < 1;
  const showFilter = isCritical || pulseState !== 'none';

  function patch(p: Partial<CharacterData>) {
    if (effectiveReadOnly || !charRef.current) return;
    const prevChar = charRef.current;
    const nextChar = buildPatchedCharacter(prevChar, p, false);

    // Build exact delta patch (includes any derived trackers / progression updates)
    const deltaPatch: Partial<CharacterData> = {};
    for (const key of Object.keys(p) as Array<keyof CharacterData>) {
      (deltaPatch as any)[key] = nextChar.data[key];
    }
    if (nextChar.data.trackers !== prevChar.data.trackers) {
      deltaPatch.trackers = nextChar.data.trackers;
    }
    if (nextChar.data.progression !== prevChar.data.progression) {
      deltaPatch.progression = nextChar.data.progression;
    }

    const isText = isTextInputPatch(p, prevChar.data);

    charRef.current = nextChar;
    setChar(nextChar);
    dirtyRef.current = true;
    setSaved(false);
    setHasUnsavedChanges(true);

    emitPatchBroadcast(deltaPatch, isText);
    emitPartyVitalsIfChanged(prevChar, nextChar);
    scheduleDebouncedSave(nextChar);
  }

  function updateTracker(key: 'vigor' | 'tvg' | 'strain' | 'dp' | 'ap' | 'acc', amount: number) {
    if (effectiveReadOnly || !charRef.current) return;
    const currentChar = charRef.current;
    const outcome = applyVitalTrackerDelta(
      currentChar.data.trackers,
      {
        vigorMax: vigorMax(currentChar.data),
        strainMax: strainMax(currentChar.data),
        dpMax: dpMax(currentChar.data),
        endurance: currentChar.data.skills.Endurance || 0,
      },
      key,
      amount
    );

    if (outcome.triggeredStrainOverload) {
      setPulseState('active');
      patch({
        trackers: {
          ...currentChar.data.trackers,
          vigor: outcome.vigor,
          tvg: outcome.tvg,
          strain: outcome.strain,
        },
      });

      setTimeout(() => setPulseState('fading'), 2000);
      setTimeout(() => setPulseState('none'), 3000);
    } else {
      patch({
        trackers: {
          ...currentChar.data.trackers,
          vigor: outcome.vigor,
          tvg: outcome.tvg,
          strain: outcome.strain,
          dp: outcome.dp,
          ap: outcome.ap,
          acc: outcome.acc ?? currentChar.data.trackers.acc,
          ...(key === 'ap' ? { apInitialized: true } : {}),
        },
      });
    }

    if (outcome.crossedStrainLimit && canEdit) {
      if (activeRollSession) {
        if (activeRollSession.category !== 'strain_crisis_check') {
          pendingStrainCrisisCheckRef.current = true;
        }
      } else {
        setIsStrainConvictionPromptOpen(true);
      }
    }
  }

  function handleDropSkillRoll(target: DragSkillTarget) {
    if (!charRef.current) return;
    const session = buildSkillRollSession({
      char: charRef.current,
      skillName: target.name,
      kind: target.kind,
      getEntryByName,
      targetValue: undefined,
    });
    setActiveRollSession(session);
  }

  function handleExertDie(dieId: string) {
    if (!activeRollSession || effectiveReadOnly || !charRef.current) return;
    const currentChar = charRef.current;
    const sLimit = strainMax(currentChar.data);
    const currentStrain = currentChar.data.trackers.strain;
    if (currentStrain > sLimit) return;

    const cost = getExertStrainCost(currentChar.data);
    updateTracker('strain', cost);
    setActiveRollSession((prev) => (prev ? exertDieInSession(prev, dieId, cost) : null));
  }

  function handleSpendDestiny(conviction: { name: string; season: string; rank: number }) {
    if (!activeRollSession || effectiveReadOnly || !charRef.current) return;
    if (activeRollSession.destinyApplied) return;
    const currentDp = charRef.current.data.trackers.dp ?? 0;
    if (currentDp < 1) return;

    updateTracker('dp', -1);
    setActiveRollSession((prev) => (prev ? applyDestinyToSession(prev, conviction) : null));
  }

  function handleAcceptRoll(acceptedSession: ActiveRollSession, restoreVigor?: boolean, restoreStrain?: boolean) {
    setActiveRollSession(null);

    const currentChar = charRef.current || char;
    if (!effectiveReadOnly && currentChar) {
      if (restoreVigor) {
        const curVig = currentChar.data.trackers.vigor || 0;
        const maxVig = vigorMax(currentChar.data);
        const nextVig = Math.min(maxVig, curVig + 3);
        const diff = nextVig - curVig;
        if (diff > 0) updateTracker('vigor', diff);
      }
      if (restoreStrain) {
        updateTracker('strain', -3);
      }

      const entry = buildRollLogEntry(currentChar, acceptedSession);
      const serialized = serializeRollLog(entry);
      const logAuthorId = currentUserId || currentChar.user_id;
      const logUsername = currentUsername || currentChar.name || 'Adventurer';

      (async () => {
        let targetPartyIds = [...sharedPartyIdsRef.current];
        if (targetPartyIds.length === 0) {
          const { data: rows } = await supabase
            .from('party_characters')
            .select('party_id')
            .eq('character_id', currentChar.id);
          if (rows) {
            const ids = new Set<string>(partyId ? [partyId] : []);
            for (const r of rows as any[]) {
              if (r.party_id) ids.add(r.party_id);
            }
            sharedPartyIdsRef.current = Array.from(ids);
            targetPartyIds = [...sharedPartyIdsRef.current];
          }
        }
        for (const pid of targetPartyIds) {
          const msg: PartyMessage = {
            id: crypto.randomUUID(),
            party_id: pid,
            user_id: logAuthorId,
            username: logUsername,
            content: serialized,
            created_at: new Date().toISOString(),
          };
          sendEphemeralBroadcast(`party-sync:${pid}`, 'party:chat', msg);
          await supabase.from('party_messages').insert(msg);
        }
      })();
    }

    if (acceptedSession.category === 'strain_crisis_check') {
      const outcome = computeRollOutcome(acceptedSession);
      if (outcome.outcomeTone === 'failure' && canEdit) {
        setCrisisLockedSlot(
          typeof acceptedSession.testedConvictionIndex === 'number'
            ? acceptedSession.testedConvictionIndex
            : null
        );
        setIsCrisisNotifOpen(true);
      }
      pendingStrainCrisisCheckRef.current = false;
    } else if (pendingStrainCrisisCheckRef.current && canEdit) {
      pendingStrainCrisisCheckRef.current = false;
      setIsStrainConvictionPromptOpen(true);
    }
  }

  async function save(): Promise<boolean> {
    if (effectiveReadOnly || !charRef.current) return false;
    if (debounceSaveTimerRef.current !== null) {
      window.clearTimeout(debounceSaveTimerRef.current);
      debounceSaveTimerRef.current = null;
    }
    return persistCharacterToDb(charRef.current);
  }

  function handleRequestBack() {
    if (effectiveReadOnly || !hasUnsavedChanges) {
      onBack();
    } else {
      setPendingNavigation({ type: 'back' });
    }
  }

  function handleRequestOpenRules(chapterId: string, sectionId: string) {
    if (effectiveReadOnly || !hasUnsavedChanges) {
      onNavigateToRules?.(chapterId, sectionId);
    } else {
      setPendingNavigation({ type: 'rules', chapterId, sectionId });
    }
  }

  function applyOrigin(originName: string, choices: Record<string, string>) {
    if (!charRef.current) return;
    const currentChar = charRef.current;
    const oldOriginName = currentChar.data.identity.origin;
    let newSkills = { ...currentChar.data.skills };
    let newSpecialSkills = [...(currentChar.data.specialSkills || [])];
    let newInspirations = [...(currentChar.data.identity.inspirations || [])];
    let newAbilities = [...(currentChar.data.abilities || [])];

    if (oldOriginName && oldOriginName !== originName) {
      const oldEffects = ORIGIN_EFFECTS[oldOriginName];
      if (oldEffects) {
        if (oldEffects.starting) Object.entries(oldEffects.starting).forEach(([skill, rank]) => { newSkills[skill] = Math.max(0, (newSkills[skill] || 0) - rank); newSpecialSkills = newSpecialSkills.filter(s => s.name !== skill); });
        if (oldEffects.inspiration) oldEffects.inspiration.forEach(insp => { newInspirations = newInspirations.filter(i => i !== insp); });
        if (oldEffects.specialAbilities) oldEffects.specialAbilities.forEach(disc => { const abilitiesToRemove = getAbilities().filter(a => a.data.source === disc && (a.data.class_rank || 0) <= 1); newAbilities = newAbilities.filter(ab => !abilitiesToRemove.find(x => x.name === ab.name)); });
      }
      const oldChoices = currentChar.data.identity.originChoices || {};
      Object.entries(oldChoices).forEach(([choiceId, skillName]) => {
        const choice = ORIGIN_CHOICES[oldOriginName]?.find(c => c.id === choiceId);
        if (choice) {
          if (choice.type === 'inspiration') newInspirations = newInspirations.filter(i => i !== skillName);
          else if (choice.type === 'starting') { newSkills[skillName] = Math.max(0, (newSkills[skillName] || 0) - (choice.rank || 0)); newSpecialSkills = newSpecialSkills.filter(s => s.name !== skillName); }
        }
      });
    }

    const effects = ORIGIN_EFFECTS[originName];
    if (effects) {
      if (effects.starting) Object.entries(effects.starting).forEach(([skill, rank]) => {
        if (CORE_SKILLS.includes(skill)) newSkills[skill] = Math.max(newSkills[skill] || 0, rank);
        else {
          const existing = newSpecialSkills.find(s => s.name === skill);
          if (existing) existing.rank = Math.max(existing.rank, rank);
          else newSpecialSkills.push({ name: skill, rank, attribute: SPECIAL_SKILL_ATTRIBUTES[skill] || 'grt' });
        }
      });
      if (effects.inspiration) effects.inspiration.forEach(insp => { if (!newInspirations.includes(insp)) newInspirations.push(insp); });
      if (effects.specialAbilities) effects.specialAbilities.forEach(disc => {
        const abilitiesToAdd = getAbilities().filter(a => a.data.source === disc && (a.data.class_rank || 0) <= 1);
        abilitiesToAdd.forEach(ab => { if (newAbilities.length < 6 && !newAbilities.find(x => x.name === ab.name)) newAbilities.push({ name: ab.name, equipped: true }); });
      });
    }

    if (choices) Object.entries(choices).forEach(([choiceId, skillName]) => {
      const choice = ORIGIN_CHOICES[originName]?.find(c => c.id === choiceId);
      if (choice) {
        if (choice.type === 'inspiration') { if (!newInspirations.includes(skillName)) newInspirations.push(skillName); }
        else if (choice.type === 'starting') {
          if (CORE_SKILLS.includes(skillName)) newSkills[skillName] = Math.max(newSkills[skillName] || 0, choice.rank || 0);
          else {
            const existing = newSpecialSkills.find(s => s.name === skillName);
            if (existing) existing.rank = Math.max(existing.rank, choice.rank || 0);
            else newSpecialSkills.push({ name: skillName, rank: choice.rank || 0, attribute: SPECIAL_SKILL_ATTRIBUTES[skillName] || 'grt' });
          }
        }
      }
    });

    patch({ identity: { ...currentChar.data.identity, origin: originName, inspirations: newInspirations, originChoices: choices }, skills: newSkills, specialSkills: newSpecialSkills, abilities: newAbilities });
  }

  const handleAdvance = () => {
    if (!char || !levelUpTarget) return;
    const currentSpendable = getSpendableXp(char.data);

    if (levelUpTarget.type === 'attribute') {
      const current = char.data.attributes[levelUpTarget.key];
      const max = getMaxAttribute(char.data.progression.tier);
      const availablePts = getMaxAttributePoints(char.data.progression.tier) - getSpentAttributePoints(char.data.attributes);

      if (current < max && availablePts > 0) {
        patch({ attributes: { ...char.data.attributes, [levelUpTarget.key]: current + 1 } });
      }
    } else if (levelUpTarget.type === 'skill') {
      const current = char.data.skills[levelUpTarget.key] ?? 0;
      const attr = getCoreSkillAttribute(levelUpTarget.key);
      const originMin = getMinSkillRank(levelUpTarget.key, char);
      const max = getSkillMaxRank(levelUpTarget.key, char.data.attributes[attr], originMin, char.data);
      if (current < max) {
        let cost = SKILL_XP_COSTS[current];
        const isInspired = isSkillInspired(levelUpTarget.key, char.data);
        if (isInspired) cost = Math.max(0, cost - 1);

        if (currentSpendable >= cost) {
          patch({
            skills: { ...char.data.skills, [levelUpTarget.key]: current + 1 },
          });
        }
      }
    } else if (levelUpTarget.type === 'specialSkill') {
      const skill = char.data.specialSkills[levelUpTarget.index];
      const compendiumAttr = getEntryByName(skill.name)?.data?.attribute;
      const attr = (compendiumAttr || skill.attribute || 'grt') as keyof typeof char.data.attributes;
      const originMin = getMinSkillRank(skill.name, char);
      const max = getSkillMaxRank(skill.name, char.data.attributes[attr], originMin, char.data);
      if (skill.rank < max) {
        let cost = SKILL_XP_COSTS[skill.rank];
        const isInspired = isSkillInspired(skill.name, char.data);
        if (isInspired) cost = Math.max(0, cost - 1);

        if (currentSpendable >= cost) {
          const next = [...char.data.specialSkills]; next[levelUpTarget.index] = { ...next[levelUpTarget.index], rank: skill.rank + 1 };
          patch({ specialSkills: next });
        }
      }
    }
  };

  const handleRegress = () => {
    if (!char || !levelUpTarget) return;

    if (levelUpTarget.type === 'attribute') {
      const current = char.data.attributes[levelUpTarget.key];
      if (current > 1) patch({ attributes: { ...char.data.attributes, [levelUpTarget.key]: current - 1 } });
    } else if (levelUpTarget.type === 'skill') {
      const current = char.data.skills[levelUpTarget.key] ?? 0;
      const min = getMinSkillRank(levelUpTarget.key, char);
      if (current > min) {
        patch({
          skills: { ...char.data.skills, [levelUpTarget.key]: current - 1 },
        });
      }
    } else if (levelUpTarget.type === 'specialSkill') {
      const skill = char.data.specialSkills[levelUpTarget.index];
      const min = getMinSkillRank(skill.name, char);
      if (skill.rank > min) {
        const next = [...char.data.specialSkills]; next[levelUpTarget.index] = { ...next[levelUpTarget.index], rank: skill.rank - 1 };
        patch({ specialSkills: next });
      }
    }
  };

  return (
    <>
      <PartyDateTransitionPopup
        transition={dateTransition}
        onDismiss={() => setDateTransition(null)}
      />

      <PartyNotificationPopup
        notification={notificationQueue[0] || null}
        queueCount={notificationQueue.length}
        giveTargets={canEdit ? [{ id: char.id, name: char.name || 'Unnamed Character' }] : []}
        onRespondGive={async (notif, accepted) => {
          if (!canEdit || !charRef.current) return;

          if (notif.grantResource === 'item' && notif.grantItem) {
            const actorUserId = currentUserId || charRef.current.user_id;
            const actorName = currentUsername || charRef.current.name || 'Player';
            if (notif.leaderGiftOfferId && notif.partyId) {
              const existingAck = await getLeaderGiftAckForUser({
                partyId: notif.partyId,
                giftId: notif.leaderGiftOfferId,
                recipientUserId: actorUserId,
              });
              if (existingAck) {
                if (accepted) {
                  throw new Error('You have already responded to this item gift.');
                }
                return;
              }
            }

            if (!accepted) {
              if (notif.leaderGiftOfferId && notif.partyId) {
                await postPartyTransferAck({
                  partyId: notif.partyId,
                  offerId: getLeaderGiftAckKey(notif.leaderGiftOfferId, actorUserId),
                  action: 'returned',
                  actorUserId,
                  actorName,
                });
              }
              return;
            }

            const qty = Math.max(1, Math.trunc(notif.grantAmount || notif.grantItem.qty || 1));
            const { patch: itemPatch } = addTransferredItemToData(charRef.current.data, {
              ...notif.grantItem,
              qty,
            });
            patch(itemPatch);

            if (debounceSaveTimerRef.current !== null) {
              window.clearTimeout(debounceSaveTimerRef.current);
              debounceSaveTimerRef.current = null;
            }
            if (charRef.current) {
              await persistCharacterToDb(charRef.current);
            }
            if (notif.leaderGiftOfferId && notif.partyId) {
              await postPartyTransferAck({
                partyId: notif.partyId,
                offerId: getLeaderGiftAckKey(notif.leaderGiftOfferId, actorUserId),
                action: 'claimed',
                actorUserId,
                actorName,
              });
            }
            return;
          }

          if (!accepted) return;
          const amount = Math.max(1, Math.trunc(notif.grantAmount || 0));
          if (amount <= 0) return;

          if (notif.grantResource === 'xp') {
            patch({
              progression: {
                ...charRef.current.data.progression,
                xp: (charRef.current.data.progression.xp ?? 0) + amount,
              },
            });
          } else if (notif.grantResource === 'dp') {
            patch({
              trackers: {
                ...charRef.current.data.trackers,
                dp: Math.max(0, (charRef.current.data.trackers.dp ?? 0) + amount),
              },
            });
          }

          if (debounceSaveTimerRef.current !== null) {
            window.clearTimeout(debounceSaveTimerRef.current);
            debounceSaveTimerRef.current = null;
          }
          if (charRef.current) {
            await persistCharacterToDb(charRef.current);
          }
        }}
        onRespondCrisis={(_notif, accepted) => {
          if (!accepted || !canEdit) return;
          setCrisisLockedSlot(null);
          setIsCrisisNotifOpen(true);
        }}
        onRespondItemTransfer={async (notif, accepted) => {
          if (!notif.itemTransfer) return;
          const actorUserId = currentUserId || char.user_id;
          const res = await executePartyTransferAction({
            offer: notif.itemTransfer,
            action: accepted ? 'claim' : 'return',
            actorUserId,
            actorUsername: currentUsername || char.name || 'Player',
            getEntryByName,
          });
          if (!res.ok) {
            throw new Error(res.error || 'Could not process item transfer.');
          }
          if (accepted && res.updatedChar && charRef.current && res.updatedChar.id === charRef.current.id) {
            const normalized = normalizeCharacter(res.updatedChar, getEntryByName);
            charRef.current = normalized;
            setChar(normalized);
            dirtyRef.current = false;
            setHasUnsavedChanges(false);
          }
        }}
        onInitiateRoll={(skillName, cl) => {
          if (!charRef.current) return;
          const kind = CORE_SKILLS.includes(skillName) ? 'core' : 'special';
          const session = buildSkillRollSession({
            char: charRef.current,
            skillName,
            kind,
            getEntryByName,
            targetValue: cl,
          });
          setActiveRollSession(session);
        }}
        onDismiss={(notifId) => {
          setNotificationQueue(prev => prev.filter(n => n.id !== notifId));
        }}
      />

      {pulseState !== 'none' && (
        <div className={`fixed inset-0 z-[100] pointer-events-none backdrop-blur-[2px] bg-cyan-950/10 transition-opacity duration-1000 ease-in-out ${
          pulseState === 'fading' ? 'opacity-0' : 'opacity-100'
        }`}>
          <div className="absolute inset-0 shadow-[inset_0_0_150px_rgba(34,211,238,0.5)] critical-heartbeat" />
        </div>
      )}

      <PrintCharacterSheet char={char} />

      <div className="rev-print-hide">
        <Header
          char={char}
          onBack={handleRequestBack}
          onSave={save}
          saving={saving}
          saved={saved}
          hasUnsavedChanges={hasUnsavedChanges}
          updateTracker={updateTracker}
          showPulse={pulseState !== 'none'}
          readOnly={effectiveReadOnly}
          onOpenSettings={() => setIsSheetSettingsOpen(true)}
          onOpenInRules={onNavigateToRules ? handleRequestOpenRules : undefined}
          onOpenDiceRoller={() => setIsDiceRollerOpen(true)}
          onDragHoverSkill={setDragHoverSkill}
          onDropSkillRoll={handleDropSkillRoll}
        />

        {saveError && (
          <div className="w-full px-4 sm:px-6 pt-3 rev-canvas">
            <div
              role="alert"
              className="sheet-panel-red p-3 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              style={{ color: 'var(--rev-accent-text)' }}
            >
              <span>Save failed: {saveError}</span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void save()}
                  className="px-3 py-1 rev-btn-primary text-xs font-bold disabled:opacity-50"
                >
                  {saving ? 'Retrying...' : 'Retry Save'}
                </button>
                <button
                  type="button"
                  onClick={() => setSaveError(null)}
                  className="px-2.5 py-1 rev-btn-secondary text-xs font-bold"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

        <div className={`min-h-screen rev-canvas rev-sheet-root pb-20 font-sans transition-all duration-1000 ${showFilter ? 'grayscale-[60%] contrast-[1.1]' : ''}`}>
          <main className="w-full px-4 sm:px-6 pt-6 relative z-10">
          {activeTab === 'gameplay' && (
            <GameplaySection
              char={char}
              patch={patch}
              updateTracker={updateTracker}
              setLevelUpTarget={setLevelUpTarget}
              setIsClassModalOpen={setIsClassModalOpen}
              setIsPathModalOpen={setIsPathModalOpen}
              setIsDisciplineModalOpen={setIsDisciplineModalOpen}
              setModalDisciplineIndex={setModalDisciplineIndex}
              setIsSpecialSkillModalOpen={setIsSpecialSkillModalOpen}
              setModalSpecialSkillIndex={setModalSpecialSkillIndex}
              setIsAbilityModalOpen={setIsAbilityModalOpen}
              setModalAbilityIndex={setModalAbilityIndex}
              onOpenInventory={() => setIsInventoryModalOpen(true)}
              dragHoverSkill={dragHoverSkill}
            />
          )}

          {activeTab === 'narrative' && <NarrativeSection char={char} patch={patch} openOriginModal={() => setIsOriginModalOpen(true)} onRemoveOrigin={() => applyOrigin('', {})} />}

          {activeTab === 'progression' && (
            <ProgressionSection
              char={char}
              patch={patch}
              onQueueAbilityPicks={(tasks) => {
                if (tasks.length === 0) return;
                setAbilityPickQueue(tasks);
                setAbilityPickTotal(tasks.length);
              }}
            />
          )}
        </main>
      </div>

      {/* Modals rendered OUTSIDE the filtered wrapper so fixed positioning is viewport-relative */}
      <Suspense fallback={null}>
      <LevelUpModal char={char} levelUpTarget={levelUpTarget} setLevelUpTarget={setLevelUpTarget} handleAdvance={handleAdvance} handleRegress={handleRegress} />
      <OriginModal char={char} isOpen={isOriginModalOpen} onClose={() => setIsOriginModalOpen(false)} applyOrigin={applyOrigin} />
      <ClassModal char={char} isOpen={isClassModalOpen} onClose={() => setIsClassModalOpen(false)} patch={patch} />
      <SpecialSkillModal char={char} isOpen={isSpecialSkillModalOpen} onClose={() => setIsSpecialSkillModalOpen(false)} patch={patch} modalIndex={modalSpecialSkillIndex} />
      <AbilityModal
        char={char}
        isOpen={isAbilityModalOpen}
        onClose={() => setIsAbilityModalOpen(false)}
        patch={patch}
        modalIndex={modalAbilityIndex}
        guidedQueue={abilityPickQueue}
        guidedTotal={abilityPickTotal}
        onGuidedSelect={(abilityName) => {
          patch({
            abilities: [...char.data.abilities, { name: abilityName, equipped: false }],
          });
          setAbilityPickQueue(prev => {
            const next = prev.slice(1);
            if (next.length === 0) setAbilityPickTotal(0);
            return next;
          });
        }}
        onGuidedSkip={() => {
          setAbilityPickQueue(prev => {
            const next = prev.slice(1);
            if (next.length === 0) setAbilityPickTotal(0);
            return next;
          });
        }}
        onGuidedSkipAll={() => {
          setAbilityPickQueue([]);
          setAbilityPickTotal(0);
        }}
      />
      <InventoryModal
        char={char}
        isOpen={isInventoryModalOpen}
        onClose={() => setIsInventoryModalOpen(false)}
        patch={patch}
        currentUserId={currentUserId}
        currentUsername={currentUsername}
        readOnly={effectiveReadOnly}
        onTransferPersist={async (patchData) => {
          if (effectiveReadOnly || !charRef.current) return false;
          const prevChar = charRef.current;
          const nextChar = buildPatchedCharacter(prevChar, patchData, false);
          charRef.current = nextChar;
          setChar(nextChar);
          if (debounceSaveTimerRef.current !== null) {
            window.clearTimeout(debounceSaveTimerRef.current);
            debounceSaveTimerRef.current = null;
          }
          broadcast('sheet:patch', {
            senderId: clientSessionIdRef.current,
            patch: patchData,
          });
          emitPartyVitalsIfChanged(prevChar, nextChar);
          return persistCharacterToDb(nextChar);
        }}
      />
      <DiceRollerModal
        isOpen={isDiceRollerOpen}
        onClose={() => setIsDiceRollerOpen(false)}
        char={char}
        onStartRoll={(session) => setActiveRollSession(session)}
      />
      {activeRollSession && (
        <DiscoRollOverlay
          session={activeRollSession}
          charName={char.name || 'Unnamed Character'}
          currentStrain={char.data.trackers.strain}
          strainMaxVal={baseStrainMax}
          exertStrainCost={getExertStrainCost(char.data)}
          currentDp={char.data.trackers.dp}
          namedConvictions={char.data.convictions.filter((c) => c.name?.trim())}
          readOnly={effectiveReadOnly}
          onExertDie={handleExertDie}
          onSpendDestiny={handleSpendDestiny}
          onAccept={(session, vigor, strain) => handleAcceptRoll(session, vigor, strain)}
        />
      )}
      {isStrainConvictionPromptOpen && canEdit && (
        <StrainConvictionPromptModal
          currentStrain={char.data.trackers.strain}
          strainMaxVal={baseStrainMax}
          convictions={char.data.convictions
            .map((c, slotIndex) => ({ ...c, slotIndex }))
            .filter((c) => c.name?.trim())}
          onSelectConviction={(conviction) => {
            setIsStrainConvictionPromptOpen(false);
            setActiveRollSession(
              buildConvictionCheckSession({
                conviction,
                targetCl: 18,
                isStrainCrisis: true,
              })
            );
          }}
        />
      )}
      {isCrisisNotifOpen && canEdit && (
        <CrisisModal
          char={char}
          patch={patch}
          lockedSlotIndex={crisisLockedSlot}
          onClose={() => {
            setIsCrisisNotifOpen(false);
            setCrisisLockedSlot(null);
          }}
        />
      )}

      {currentUserId && (
        <SettingsModal
          isOpen={isSheetSettingsOpen}
          onClose={() => setIsSheetSettingsOpen(false)}
          userId={currentUserId}
          userEmail={currentUserEmail}
          currentUsername={currentUsername}
          onUsernameUpdated={(nextName) => onUsernameUpdated?.(nextName)}
          sheetConfig={{
            char,
            ownerId: char.user_id,
            isOwner,
            onPrint: () => window.print(),
            onExport: () => {
              const currentCharacter = charRef.current;
              if (!currentCharacter) throw new Error('Character data is not loaded.');

              const payload = createCharacterSheetExport(currentCharacter);
              const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
              const objectUrl = URL.createObjectURL(blob);
              try {
                const link = document.createElement('a');
                const safeName = payload.character.name
                  .trim()
                  .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
                  .replace(/\s+/g, '-');
                link.href = objectUrl;
                link.download = `${safeName || 'character'}.json`;
                link.click();
              } finally {
                window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
              }
            },
            onSettingsSaved: ({ editors, dynamicTheme }) => {
              if (!charRef.current) return;
              const updated: Character = {
                ...charRef.current,
                allowed_editors: editors,
                data: {
                  ...charRef.current.data,
                  allowedEditors: editors,
                  dynamicTheme,
                },
              };
              charRef.current = updated;
              setChar(updated);
              broadcast('sheet:permissions', {
                senderId: clientSessionIdRef.current,
                allowed_editors: editors,
              });
              broadcast('sheet:patch', {
                senderId: clientSessionIdRef.current,
                patch: { dynamicTheme },
              });
            },
          }}
        />
      )}

      <PathModal char={char} isOpen={isPathModalOpen} onClose={() => setIsPathModalOpen(false)} patch={patch} classData={getEntryByName(char.data.identity.className)} />
      <DisciplineModal
        char={char}
        isOpen={isDisciplineModalOpen}
        onClose={() => setIsDisciplineModalOpen(false)}
        patch={patch}
        modalIndex={modalDisciplineIndex}
        onDisciplineSelected={(discName: string) => {
          const maxRank = getMaxAccessibleAbilityRank(char.data.progression.tier);
          const allAbilities = getAbilities();
          const ownedNames = new Set((char.data.abilities || []).map(a => a.name));
          const tasks: AbilityPickTask[] = [];

          const ownedRank0 = (char.data.abilities || []).filter(ab => {
            const entry = getEntryByName(ab.name);
            return entry?.data?.source === discName && Number(entry?.data?.class_rank ?? 0) === 0;
          }).length;
          const availRank0 = allAbilities.filter(
            ab => ab.data?.source === discName && Number(ab.data?.class_rank ?? 0) === 0 && !ownedNames.has(ab.name)
          ).length;
          const rank0ToPick = Math.min(availRank0, Math.max(0, 2 - ownedRank0));
          for (let k = 0; k < rank0ToPick; k++) {
            tasks.push({
              discipline: discName,
              rank: 0,
              promptDetail:
                rank0ToPick > 1
                  ? `Select Rank 0 ability from ${discName} (${k + 1} of ${rank0ToPick}).`
                  : `Select 1 Rank 0 ability from ${discName}.`,
            });
          }

          for (let rank = 1; rank <= maxRank; rank++) {
            const ownedAtRank = (char.data.abilities || []).filter(ab => {
              const entry = getEntryByName(ab.name);
              return entry?.data?.source === discName && Number(entry?.data?.class_rank ?? 0) === rank;
            }).length;
            const availAtRank = allAbilities.filter(
              ab => ab.data?.source === discName && Number(ab.data?.class_rank ?? 0) === rank && !ownedNames.has(ab.name)
            ).length;
            if (ownedAtRank < 1 && availAtRank > 0) {
              tasks.push({
                discipline: discName,
                rank,
                promptDetail: `Select 1 Rank ${rank} ability from ${discName}.`,
              });
            }
          }

          if (tasks.length > 0) {
            setAbilityPickQueue(tasks);
            setAbilityPickTotal(tasks.length);
          }
        }}
      />
      </Suspense>

      <Footer activeTab={activeTab} setActiveTab={setActiveTab} showFilter={showFilter} />
      </div>

      {pendingNavigation && createPortal(
        (() => {
          const isRulesNav = pendingNavigation.type === 'rules';
          const completePendingNavigation = () => {
            const nav = pendingNavigation;
            setPendingNavigation(null);
            if (nav.type === 'rules') {
              onNavigateToRules?.(nav.chapterId, nav.sectionId);
            } else if (nav.type === 'custom') {
              nav.proceed();
            } else {
              onBack();
            }
          };
          return (
            <div
              className="fixed inset-0 z-[300] rev-backdrop flex items-center justify-center p-4"
              onClick={() => setPendingNavigation(null)}
            >
              <div
                role="dialog"
                aria-modal="true"
                className="sheet-modal max-w-sm animate-in zoom-in-95 duration-150"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex justify-between items-center p-4 border-b border-gray-700 bg-black/20 shrink-0">
                  <h3 className="font-bold text-lg text-gray-200 truncate pr-2">Unsaved Changes</h3>
                  <button
                    type="button"
                    onClick={() => setPendingNavigation(null)}
                    className="rev-icon-btn rev-icon-btn-edit text-xl"
                    aria-label="Close"
                  >
                    ×
                  </button>
                </div>

                <div className="p-5 flex flex-col gap-5">
                  <p className="text-sm text-gray-300 leading-relaxed">
                    You have unsaved changes on <strong className="text-gray-100">{char.name || 'this character'}</strong>. Would you like to save before {isRulesNav ? 'opening the rules' : 'exiting'}?
                  </p>

                  <div className="flex flex-col gap-2 w-full">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={async () => {
                        const ok = await save();
                        if (ok) {
                          completePendingNavigation();
                        }
                      }}
                      className="rev-btn-primary w-full py-2.5 px-4 rounded-lg font-bold text-sm shadow-sm disabled:opacity-50"
                    >
                      {saving ? 'Saving...' : isRulesNav ? 'Save & Open Rules' : 'Save & Exit'}
                    </button>
                    <div className="flex gap-2 w-full">
                      <button
                        type="button"
                        onClick={() => setPendingNavigation(null)}
                        className="flex-1 py-2 px-3 rounded-lg font-bold text-sm border border-gray-600 text-gray-300 bg-gray-800 hover:bg-gray-700 transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          dirtyRef.current = false;
                          setHasUnsavedChanges(false);
                          completePendingNavigation();
                        }}
                        className="rev-btn-danger flex-1 py-2 px-3 rounded-lg font-bold text-sm"
                      >
                        {isRulesNav ? 'Discard & Open Rules' : 'Discard & Exit'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })(),
        document.body
      )}
    </>
  );
}