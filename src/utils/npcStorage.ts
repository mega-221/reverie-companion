import type { CustomNpc } from '../types';
import { supabase } from '../supabase';
import { normalizeFolderName } from './folderOrganizer';
import {
  acquireSharedChannel,
  sendSharedOrEphemeralBroadcast,
} from './realtimeChannelManager';

const STORAGE_KEY_PREFIX = 'reverie_npcs_v1_';
const SYNCED_FLAG_PREFIX = 'reverie_npcs_synced_v1_';
const PENDING_UPSERT_PREFIX = 'reverie_npcs_pending_upsert_v1_';
const PENDING_DELETE_PREFIX = 'reverie_npcs_pending_delete_v1_';

function storageKey(userId: string): string {
  return `${STORAGE_KEY_PREFIX}${userId || 'local'}`;
}

function readIdSet(prefix: string, userId: string): Set<string> {
  if (typeof window === 'undefined' || !userId) return new Set();
  try {
    const raw = window.localStorage.getItem(`${prefix}${userId}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((v): v is string => typeof v === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function writeIdSet(prefix: string, userId: string, ids: Set<string>): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    if (ids.size === 0) {
      window.localStorage.removeItem(`${prefix}${userId}`);
    } else {
      window.localStorage.setItem(`${prefix}${userId}`, JSON.stringify(Array.from(ids)));
    }
  } catch {
    // ignore storage errors
  }
}

function hasCompletedCloudSync(userId: string): boolean {
  if (typeof window === 'undefined' || !userId) return false;
  try {
    return window.localStorage.getItem(`${SYNCED_FLAG_PREFIX}${userId}`) === '1';
  } catch {
    return false;
  }
}

function markCompletedCloudSync(userId: string): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(`${SYNCED_FLAG_PREFIX}${userId}`, '1');
  } catch {
    // ignore storage errors
  }
}

export function markNpcsPendingUpload(userId: string, ids: string[]): void {
  if (!userId || ids.length === 0) return;
  const pendingUpserts = readIdSet(PENDING_UPSERT_PREFIX, userId);
  const pendingDeletes = readIdSet(PENDING_DELETE_PREFIX, userId);
  for (const id of ids) {
    if (!id) continue;
    pendingUpserts.add(id);
    pendingDeletes.delete(id);
  }
  writeIdSet(PENDING_UPSERT_PREFIX, userId, pendingUpserts);
  writeIdSet(PENDING_DELETE_PREFIX, userId, pendingDeletes);
}

function clearNpcsPendingUpload(userId: string, ids: string[]): void {
  if (!userId || ids.length === 0) return;
  const pendingUpserts = readIdSet(PENDING_UPSERT_PREFIX, userId);
  for (const id of ids) {
    pendingUpserts.delete(id);
  }
  writeIdSet(PENDING_UPSERT_PREFIX, userId, pendingUpserts);
}

function markNpcPendingDelete(userId: string, id: string): void {
  if (!userId || !id) return;
  const pendingUpserts = readIdSet(PENDING_UPSERT_PREFIX, userId);
  const pendingDeletes = readIdSet(PENDING_DELETE_PREFIX, userId);
  pendingUpserts.delete(id);
  pendingDeletes.add(id);
  writeIdSet(PENDING_UPSERT_PREFIX, userId, pendingUpserts);
  writeIdSet(PENDING_DELETE_PREFIX, userId, pendingDeletes);
}

function clearNpcPendingDelete(userId: string, id: string): void {
  if (!userId || !id) return;
  const pendingDeletes = readIdSet(PENDING_DELETE_PREFIX, userId);
  pendingDeletes.delete(id);
  writeIdSet(PENDING_DELETE_PREFIX, userId, pendingDeletes);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Produces a numbered instance name from an NPC template name (e.g. "Goblin 1", "Goblin 2")
 * so multiple instanced creatures created from the same template stay distinguishable.
 */
export function getNumberedNpcInstanceName(
  templateName: string,
  existingNames: string[]
): string {
  const trimmed = templateName.trim() || 'New Creature';
  const base = trimmed.replace(/\s+\d+$/, '').trim() || trimmed;
  const pattern = new RegExp(`^${escapeRegExp(base)}\\s+(\\d+)$`, 'i');
  const usedNumbers = new Set<number>();

  for (const existing of existingNames) {
    const match = existing.trim().match(pattern);
    if (!match) continue;
    const num = Number.parseInt(match[1], 10);
    if (Number.isFinite(num) && num > 0) {
      usedNumbers.add(num);
    }
  }

  let next = 1;
  while (usedNumbers.has(next)) {
    next += 1;
  }
  return `${base} ${next}`;
}

export type NpcCloudSyncStatus = 'synced' | 'local-only' | 'error';

function isMissingNpcTableError(message?: string, code?: string): boolean {
  const msg = (message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

export const NPC_TABLE_SQL = `CREATE TABLE IF NOT EXISTS public.npcs (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS npcs_user_id_updated_at_idx ON public.npcs (user_id, updated_at DESC);
ALTER TABLE public.npcs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users manage own npcs" ON public.npcs;
CREATE POLICY "Users manage own npcs" ON public.npcs
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);`;

export const PARTY_NPCS_COLUMN_SQL = `ALTER TABLE public.parties
ADD COLUMN IF NOT EXISTS npcs jsonb DEFAULT '[]'::jsonb;`;

function isMissingPartyNpcsColumnError(message?: string, code?: string): boolean {
  const msg = (message || '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    (msg.includes('npcs') && (msg.includes('column') || msg.includes('schema cache')))
  );
}

/**
 * Strips party-instance fields so account templates stored on the user's account
 * hold only canonical creature stats, abilities, and equipment.
 */
export function toAccountNpcTemplate(npc: Partial<CustomNpc>): CustomNpc {
  const normalized = normalizeNpc(npc);
  return {
    ...normalized,
    partyId: undefined,
    trackers: undefined,
  };
}

export function createBlankNpc(): CustomNpc {
  const now = new Date().toISOString();
  return {
    id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `npc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: 'New Creature',
    role: 'Humanoid Enemy',
    className: '',
    path: '',
    tier: 1,
    classRank: 1,
    notes: '',
    stats: {
      vigorMax: 6,
      strainMax: 6,
      dpMax: 2,
      apMax: 0,
      eva: 10,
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
    items: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function normalizeNpc(raw: Partial<CustomNpc>): CustomNpc {
  const blank = createBlankNpc();
  const normalizedStats = {
    ...blank.stats,
    ...(raw.stats || {}),
    vigorMax: Math.max(1, Number(raw.stats?.vigorMax ?? blank.stats.vigorMax) || 1),
    strainMax: Math.max(0, Number(raw.stats?.strainMax ?? blank.stats.strainMax) || 0),
    dpMax: Math.max(0, Number(raw.stats?.dpMax ?? blank.stats.dpMax) || 0),
    apMax: Math.max(0, Number(raw.stats?.apMax ?? 0) || 0),
    eva: Number.isFinite(Number(raw.stats?.eva)) ? Number(raw.stats?.eva) : 10,
    acc: Number.isFinite(Number(raw.stats?.acc)) ? Number(raw.stats?.acc) : 0,
    mov: Math.max(0, Number(raw.stats?.mov ?? 4) || 0),
    acpMax: normalizeResourceCount(raw.stats?.acpMax, blank.stats.acpMax),
    reactionMax: normalizeResourceCount(raw.stats?.reactionMax, blank.stats.reactionMax),
    moveActionsMax: normalizeResourceCount(raw.stats?.moveActionsMax, blank.stats.moveActionsMax),
    resists: typeof raw.stats?.resists === 'string' ? raw.stats.resists : '',
    armourName: typeof raw.stats?.armourName === 'string' ? raw.stats.armourName : '',
  };

  const partyId = typeof raw.partyId === 'string' && raw.partyId.trim() ? raw.partyId.trim() : undefined;
  const rawTrackers = raw.trackers;
  const normalizedTrackers = rawTrackers && typeof rawTrackers === 'object'
    ? {
        vigor: Number.isFinite(Number(rawTrackers.vigor))
          ? Math.max(-normalizedStats.vigorMax, Math.min(normalizedStats.vigorMax, Number(rawTrackers.vigor)))
          : normalizedStats.vigorMax,
        tvg: Number.isFinite(Number(rawTrackers.tvg)) ? Math.max(0, Number(rawTrackers.tvg)) : 0,
        strain: Number.isFinite(Number(rawTrackers.strain))
          ? Math.max(0, Math.min(Math.max(1, normalizedStats.strainMax) * 2, Number(rawTrackers.strain)))
          : 0,
        dp: Number.isFinite(Number(rawTrackers.dp))
          ? Math.max(0, Math.min(Math.max(0, normalizedStats.dpMax), Number(rawTrackers.dp)))
          : normalizedStats.dpMax,
        ap: Number.isFinite(Number(rawTrackers.ap)) ? Math.max(0, Number(rawTrackers.ap)) : normalizedStats.apMax,
      }
    : undefined;

  return {
    ...blank,
    ...raw,
    id: typeof raw.id === 'string' && raw.id ? raw.id : blank.id,
    partyId,
    folder: normalizeFolderName(raw.folder),
    defaultInstanceFolder: normalizeFolderName(raw.defaultInstanceFolder),
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : 'Unnamed Creature',
    role: typeof raw.role === 'string' ? raw.role : '',
    className: typeof raw.className === 'string' ? raw.className : '',
    path: typeof raw.path === 'string' ? raw.path : '',
    tier: Number.isFinite(Number(raw.tier)) ? Math.max(0, Number(raw.tier)) : 1,
    classRank: Number.isFinite(Number(raw.classRank)) ? Math.max(0, Number(raw.classRank)) : 1,
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    stats: normalizedStats,
    trackers: normalizedTrackers,
    attributes: {
      grt: Number.isFinite(Number(raw.attributes?.grt)) ? Number(raw.attributes?.grt) : 1,
      ref: Number.isFinite(Number(raw.attributes?.ref)) ? Number(raw.attributes?.ref) : 1,
      int: Number.isFinite(Number(raw.attributes?.int)) ? Number(raw.attributes?.int) : 1,
      psy: Number.isFinite(Number(raw.attributes?.psy)) ? Number(raw.attributes?.psy) : 1,
    },
    skills: raw.skills && typeof raw.skills === 'object' ? { ...raw.skills } : {},
    convictions: Array.isArray(raw.convictions) ? raw.convictions : [],
    failings: Array.isArray(raw.failings) ? raw.failings : [],
    abilities: Array.isArray(raw.abilities) ? raw.abilities : [],
    items: Array.isArray(raw.items) ? raw.items : [],
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : blank.createdAt,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : blank.updatedAt,
  };
}

function normalizeResourceCount(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(12, Math.trunc(parsed))) : fallback;
}

export function parseNpcImportJson(text: string): CustomNpc[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('The selected file is not valid JSON.');
  }

  const rawArray = Array.isArray(parsed) ? parsed : [parsed];
  if (rawArray.length === 0) {
    throw new Error('The JSON file does not contain any NPC entries.');
  }

  const imported: CustomNpc[] = [];
  for (let i = 0; i < rawArray.length; i++) {
    const item = rawArray[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`Invalid NPC entry at index ${i}. Expected an object.`);
    }
    const candidate = item as Record<string, unknown>;
    const hasNpcShape =
      typeof candidate.name === 'string' ||
      (candidate.stats !== undefined && typeof candidate.stats === 'object') ||
      (candidate.attributes !== undefined && typeof candidate.attributes === 'object');
    if (!hasNpcShape) {
      throw new Error(`Entry ${i + 1} does not look like a Reverie NPC/creature.`);
    }

    imported.push(
      normalizeNpc({
        ...(candidate as Partial<CustomNpc>),
        id:
          typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `npc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      })
    );
  }

  return imported;
}

export function mergeNpcLists(local: CustomNpc[], remote: CustomNpc[]): CustomNpc[] {
  const byId = new Map<string, CustomNpc>();
  for (const item of local) {
    byId.set(item.id, normalizeNpc(item));
  }
  for (const item of remote) {
    const normalized = normalizeNpc(item);
    const existing = byId.get(normalized.id);
    if (!existing) {
      byId.set(normalized.id, normalized);
      continue;
    }
    const existingTime = Date.parse(existing.updatedAt || existing.createdAt || '') || 0;
    const remoteTime = Date.parse(normalized.updatedAt || normalized.createdAt || '') || 0;
    byId.set(normalized.id, remoteTime >= existingTime ? normalized : existing);
  }
  return Array.from(byId.values()).sort((a, b) => {
    const ta = Date.parse(a.updatedAt || a.createdAt || '') || 0;
    const tb = Date.parse(b.updatedAt || b.createdAt || '') || 0;
    return tb - ta;
  });
}

export function loadNpcs(userId: string): CustomNpc[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => normalizeNpc(item));
  } catch {
    return [];
  }
}

export function saveNpcs(userId: string, npcs: CustomNpc[]): { ok: boolean; error?: string } {
  if (typeof window === 'undefined') return { ok: true };
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(npcs));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not save NPCs to browser storage.',
    };
  }
}

export function upsertNpc(userId: string, npc: CustomNpc): CustomNpc[] {
  const list = loadNpcs(userId);
  const now = new Date().toISOString();
  const nextNpc = toAccountNpcTemplate({ ...npc, updatedAt: now });
  const idx = list.findIndex((n) => n.id === nextNpc.id);
  const nextList = idx >= 0
    ? list.map((n, i) => (i === idx ? nextNpc : n))
    : [nextNpc, ...list];
  saveNpcs(userId, nextList);
  markNpcsPendingUpload(userId, [nextNpc.id]);
  return nextList;
}

export function deleteNpc(userId: string, id: string): CustomNpc[] {
  const nextList = loadNpcs(userId).filter((n) => n.id !== id);
  saveNpcs(userId, nextList);
  markNpcPendingDelete(userId, id);
  return nextList;
}

export function duplicateNpc(userId: string, id: string): { list: CustomNpc[]; copy: CustomNpc | null } {
  const list = loadNpcs(userId);
  const src = list.find((n) => n.id === id);
  if (!src) return { list, copy: null };
  const now = new Date().toISOString();
  const copy = normalizeNpc({
    ...src,
    id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `npc-${Date.now()}`,
    name: `${src.name} (Copy)`,
    createdAt: now,
    updatedAt: now,
  });
  const nextList = [copy, ...list];
  saveNpcs(userId, nextList);
  markNpcsPendingUpload(userId, [copy.id]);
  return { list: nextList, copy };
}

export function reconcileCloudAndLocalNpcs(params: {
  local: CustomNpc[];
  remote: CustomNpc[];
  pendingUpsertIds: Set<string>;
  pendingDeleteIds: Set<string>;
  hadPriorCloudSync: boolean;
}): {
  merged: CustomNpc[];
  toUpload: CustomNpc[];
} {
  const personalLocal = params.local.filter((n) => !n.partyId && !params.pendingDeleteIds.has(n.id));
  const cleanRemote = params.remote
    .map((n) => toAccountNpcTemplate(n))
    .filter((n) => !params.pendingDeleteIds.has(n.id));

  const remoteIds = new Set(cleanRemote.map((n) => n.id));
  const localForMerge = params.hadPriorCloudSync
    ? personalLocal.filter((n) => remoteIds.has(n.id) || params.pendingUpsertIds.has(n.id))
    : personalLocal;

  const merged = mergeNpcLists(localForMerge, cleanRemote);
  const mergedById = new Map(merged.map((n) => [n.id, n]));
  const toUpload = localForMerge
    .filter((n) => !remoteIds.has(n.id) || params.pendingUpsertIds.has(n.id))
    .map((n) => mergedById.get(n.id) || n);

  return { merged, toUpload };
}

export type NpcCloudLoadResult = {
  npcs: CustomNpc[];
  status: NpcCloudSyncStatus;
  missingNpcTable?: boolean;
  error?: string;
};

export async function syncLoadNpcsFromCloud(userId: string): Promise<NpcCloudLoadResult> {
  const local = loadNpcs(userId);
  if (!userId) {
    return { npcs: local, status: 'local-only' };
  }

  try {
    const { data, error } = await supabase
      .from('npcs')
      .select('id, user_id, name, data, created_at, updated_at')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });

    if (error) {
      if (isMissingNpcTableError(error.message, error.code)) {
        return {
          npcs: local,
          status: 'local-only',
          missingNpcTable: true,
          error: 'Supabase public.npcs table is missing. Run the SQL setup to sync personal NPC templates to your account and Owlbear Rodeo.',
        };
      }
      return { npcs: local, status: 'error', error: error.message };
    }

    const remoteNpcs: CustomNpc[] = (data || [])
      .map((row: {
        id: string;
        name?: string;
        data?: Partial<CustomNpc>;
        created_at?: string;
        updated_at?: string;
      }) =>
        toAccountNpcTemplate({
          ...(row.data && typeof row.data === 'object' ? row.data : {}),
          id: row.id,
          name: row.name || row.data?.name,
          createdAt: row.created_at || row.data?.createdAt,
          updatedAt: row.updated_at || row.data?.updatedAt,
        })
      );

    const pendingUpsertIds = readIdSet(PENDING_UPSERT_PREFIX, userId);
    const pendingDeleteIds = readIdSet(PENDING_DELETE_PREFIX, userId);

    for (const delId of pendingDeleteIds) {
      await syncDeleteNpcFromCloud(userId, delId);
    }

    const { merged, toUpload } = reconcileCloudAndLocalNpcs({
      local,
      remote: remoteNpcs,
      pendingUpsertIds,
      pendingDeleteIds: readIdSet(PENDING_DELETE_PREFIX, userId),
      hadPriorCloudSync: hasCompletedCloudSync(userId),
    });

    saveNpcs(userId, merged);
    markCompletedCloudSync(userId);

    if (toUpload.length > 0) {
      await syncBatchUpsertNpcsToCloud(userId, toUpload);
    }

    return { npcs: merged, status: 'synced' };
  } catch (err) {
    return {
      npcs: local,
      status: 'error',
      error: err instanceof Error ? err.message : 'Failed to sync NPCs from cloud.',
    };
  }
}

export async function notifyAccountNpcTemplatesChanged(
  userId: string,
  action: 'upsert' | 'delete' = 'upsert',
  npcId?: string
): Promise<void> {
  if (!userId) return;
  await sendSharedOrEphemeralBroadcast(`npc-templates:${userId}`, 'npcs:changed', {
    user_id: userId,
    action,
    npc_id: npcId,
    updated_at: new Date().toISOString(),
  });
}

export function subscribeAccountNpcTemplates(
  userId: string,
  onNpcsLoaded: (npcs: CustomNpc[], meta?: Pick<NpcCloudLoadResult, 'status' | 'missingNpcTable' | 'error'>) => void
): () => void {
  if (!userId) return () => {};
  let disposed = false;

  const refresh = async (deletedId?: string) => {
    if (deletedId) {
      const next = loadNpcs(userId).filter((n) => n.id !== deletedId);
      saveNpcs(userId, next);
      clearNpcsPendingUpload(userId, [deletedId]);
      clearNpcPendingDelete(userId, deletedId);
    }
    const res = await syncLoadNpcsFromCloud(userId);
    if (!disposed) {
      onNpcsLoaded(res.npcs, {
        status: res.status,
        missingNpcTable: res.missingNpcTable,
        error: res.error,
      });
    }
  };

  // Pure Broadcast + visibility/focus channel (avoids postgres_changes publication mismatch errors)
  const channelHandle = acquireSharedChannel({
    channelName: `npc-templates:${userId}`,
    getBroadcastHandlers: () => ({
      'npcs:changed': (payload: { action?: string; npc_id?: string }) => {
        const deletedId = payload?.action === 'delete' ? payload.npc_id : undefined;
        void refresh(deletedId);
      },
    }),
  });

  const handleStorage = (event: StorageEvent) => {
    if (event.key === storageKey(userId) && !disposed) {
      onNpcsLoaded(loadNpcs(userId));
    }
  };

  const handleFocus = () => {
    void refresh();
  };

  const handleVisibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      void refresh();
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', handleFocus);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility);
  }

  return () => {
    disposed = true;
    channelHandle.release();
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', handleFocus);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility);
    }
  };
}

export async function syncUpsertNpcToCloud(
  userId: string,
  npc: CustomNpc
): Promise<{ status: NpcCloudSyncStatus; missingNpcTable?: boolean; error?: string }> {
  if (!userId) return { status: 'local-only' };
  try {
    const normalized = toAccountNpcTemplate(npc);
    const { error } = await supabase.from('npcs').upsert({
      id: normalized.id,
      user_id: userId,
      name: normalized.name,
      data: normalized,
      created_at: normalized.createdAt,
      updated_at: normalized.updatedAt,
    });

    if (error) {
      if (isMissingNpcTableError(error.message, error.code)) {
        void notifyAccountNpcTemplatesChanged(userId, 'upsert', normalized.id);
        return {
          status: 'local-only',
          missingNpcTable: true,
          error: 'Supabase public.npcs table is missing. Run the SQL setup to sync personal NPC templates.',
        };
      }
      return { status: 'error', error: error.message };
    }
    clearNpcsPendingUpload(userId, [normalized.id]);
    clearNpcPendingDelete(userId, normalized.id);
    markCompletedCloudSync(userId);
    void notifyAccountNpcTemplatesChanged(userId, 'upsert', normalized.id);
    return { status: 'synced' };
  } catch (err) {
    return {
      status: 'error',
      error: err instanceof Error ? err.message : 'Failed to save NPC to cloud.',
    };
  }
}

export async function syncBatchUpsertNpcsToCloud(
  userId: string,
  npcs: CustomNpc[]
): Promise<{ status: NpcCloudSyncStatus; missingNpcTable?: boolean; error?: string }> {
  if (!userId || npcs.length === 0) return { status: userId ? 'synced' : 'local-only' };
  try {
    const normalizedList = npcs.map((n) => toAccountNpcTemplate(n));
    const rows = normalizedList.map((normalized) => ({
      id: normalized.id,
      user_id: userId,
      name: normalized.name,
      data: normalized,
      created_at: normalized.createdAt,
      updated_at: normalized.updatedAt,
    }));
    const { error } = await supabase.from('npcs').upsert(rows);
    if (error) {
      if (isMissingNpcTableError(error.message, error.code)) {
        void notifyAccountNpcTemplatesChanged(userId, 'upsert');
        return {
          status: 'local-only',
          missingNpcTable: true,
          error: 'Supabase public.npcs table is missing. Run the SQL setup to sync personal NPC templates.',
        };
      }
      return { status: 'error', error: error.message };
    }
    clearNpcsPendingUpload(userId, normalizedList.map((n) => n.id));
    markCompletedCloudSync(userId);
    void notifyAccountNpcTemplatesChanged(userId, 'upsert');
    return { status: 'synced' };
  } catch (err) {
    return {
      status: 'error',
      error: err instanceof Error ? err.message : 'Failed to upload NPCs to cloud.',
    };
  }
}

export async function syncDeleteNpcFromCloud(
  userId: string,
  id: string
): Promise<{ status: NpcCloudSyncStatus; missingNpcTable?: boolean; error?: string }> {
  if (!userId) return { status: 'local-only' };
  try {
    const { error } = await supabase
      .from('npcs')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);
    if (error) {
      if (isMissingNpcTableError(error.message, error.code)) {
        void notifyAccountNpcTemplatesChanged(userId, 'delete', id);
        return {
          status: 'local-only',
          missingNpcTable: true,
          error: 'Supabase public.npcs table is missing. Run the SQL setup to sync personal NPC deletions.',
        };
      }
      return { status: 'error', error: error.message };
    }
    clearNpcsPendingUpload(userId, [id]);
    clearNpcPendingDelete(userId, id);
    markCompletedCloudSync(userId);
    void notifyAccountNpcTemplatesChanged(userId, 'delete', id);
    return { status: 'synced' };
  } catch (err) {
    return {
      status: 'error',
      error: err instanceof Error ? err.message : 'Failed to delete NPC from cloud.',
    };
  }
}

const PARTY_NPC_STORAGE_PREFIX = 'reverie_party_npcs_v1_';

function partyNpcStorageKey(partyId: string): string {
  return `${PARTY_NPC_STORAGE_PREFIX}${partyId}`;
}

export function ensureNpcTrackers(npc: Partial<CustomNpc>): CustomNpc {
  const normalized = normalizeNpc(npc);
  if (normalized.trackers) return normalized;
  return {
    ...normalized,
    trackers: {
      vigor: normalized.stats.vigorMax,
      tvg: 0,
      strain: 0,
      dp: normalized.stats.dpMax,
      ap: normalized.stats.apMax,
    },
  };
}

export function createPartyNpc(partyId: string, template?: Partial<CustomNpc>): CustomNpc {
  const now = new Date().toISOString();
  const base = createBlankNpc();
  const sourceTemplateId = template?.templateId || (!template?.partyId && template?.id ? template.id : undefined);
  const resolvedInstanceFolder = normalizeFolderName(
    template?.defaultInstanceFolder ?? template?.folder
  );
  const merged = normalizeNpc({
    ...base,
    ...template,
    id:
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `pnpc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    partyId,
    templateId: sourceTemplateId,
    folder: resolvedInstanceFolder,
    defaultInstanceFolder: undefined,
    createdAt: now,
    updatedAt: now,
  });
  return ensureNpcTrackers({
    ...merged,
    trackers: template?.trackers
      ? template.trackers
      : {
          vigor: merged.stats.vigorMax,
          tvg: 0,
          strain: 0,
          dp: merged.stats.dpMax,
          ap: merged.stats.apMax,
        },
  });
}

export function loadPartyNpcs(partyId: string): CustomNpc[] {
  if (typeof window === 'undefined' || !partyId) return [];
  try {
    const raw = window.localStorage.getItem(partyNpcStorageKey(partyId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => ensureNpcTrackers({ ...item, partyId }));
  } catch {
    return [];
  }
}

export function savePartyNpcs(partyId: string, npcs: CustomNpc[]): { ok: boolean; error?: string } {
  if (typeof window === 'undefined' || !partyId) return { ok: true };
  try {
    const normalized = npcs.map((n) => ensureNpcTrackers({ ...n, partyId }));
    window.localStorage.setItem(partyNpcStorageKey(partyId), JSON.stringify(normalized));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not save party NPCs to browser storage.',
    };
  }
}

export type PartyNpcLoadResult = {
  npcs: CustomNpc[];
  status: NpcCloudSyncStatus;
  missingPartyColumn?: boolean;
  error?: string;
};

export async function syncLoadPartyNpcsFromCloud(
  userId: string,
  partyId: string
): Promise<PartyNpcLoadResult> {
  const local = loadPartyNpcs(partyId);
  if (!userId || !partyId) {
    return { npcs: local, status: 'local-only' };
  }

  try {
    const { data, error } = await supabase
      .from('parties')
      .select('npcs, owner_id')
      .eq('id', partyId)
      .maybeSingle();

    if (error) {
      if (isMissingPartyNpcsColumnError(error.message, error.code)) {
        return {
          npcs: local,
          status: 'local-only',
          missingPartyColumn: true,
          error: 'Supabase parties.npcs column is missing. Run the SQL fix to persist party NPC instances in the cloud.',
        };
      }
      return { npcs: local, status: 'error', error: error.message };
    }

    const rawList = Array.isArray(data?.npcs) ? (data.npcs as Partial<CustomNpc>[]) : [];
    let partyNpcs: CustomNpc[] = rawList.map((item) =>
      ensureNpcTrackers({ ...item, partyId })
    );

    // One-time migration from legacy npcs rows tagged with partyId
    if (partyNpcs.length === 0 && (data?.npcs === null || data?.npcs === undefined) && data?.owner_id === userId) {
      const { data: legacyRows } = await supabase
        .from('npcs')
        .select('id, name, data, created_at, updated_at')
        .eq('user_id', userId);

      const legacyPartyNpcs: CustomNpc[] = (legacyRows || [])
        .map((row: {
          id: string;
          name?: string;
          data?: Partial<CustomNpc>;
          created_at?: string;
          updated_at?: string;
        }) =>
          ensureNpcTrackers({
            ...(row.data && typeof row.data === 'object' ? row.data : {}),
            id: row.id,
            name: row.name || row.data?.name,
            createdAt: row.created_at || row.data?.createdAt,
            updatedAt: row.updated_at || row.data?.updatedAt,
          })
        )
        .filter((n) => n.partyId === partyId);

      const seeded = mergeNpcLists(local, legacyPartyNpcs).map((n) =>
        ensureNpcTrackers({ ...n, partyId })
      );
      if (seeded.length > 0) {
        partyNpcs = seeded;
        await supabase.from('parties').update({ npcs: seeded }).eq('id', partyId);
      }
    }

    savePartyNpcs(partyId, partyNpcs);
    return { npcs: partyNpcs, status: 'synced' };
  } catch (err) {
    return {
      npcs: local,
      status: 'error',
      error: err instanceof Error ? err.message : 'Failed to load party NPC instances from cloud.',
    };
  }
}

export async function syncUpsertPartyNpcToCloud(
  userId: string,
  partyId: string,
  npc: CustomNpc
): Promise<{ status: NpcCloudSyncStatus; missingPartyColumn?: boolean; error?: string }> {
  const withParty = ensureNpcTrackers({ ...npc, partyId });
  const existingLocal = loadPartyNpcs(partyId);
  const localIdx = existingLocal.findIndex((n) => n.id === withParty.id);
  const nextLocal =
    localIdx >= 0
      ? existingLocal.map((n, i) => (i === localIdx ? withParty : n))
      : [withParty, ...existingLocal];
  savePartyNpcs(partyId, nextLocal);

  if (!userId || !partyId) return { status: 'local-only' };

  try {
    const { data: currentRow, error: readErr } = await supabase
      .from('parties')
      .select('npcs')
      .eq('id', partyId)
      .maybeSingle();

    if (readErr) {
      if (isMissingPartyNpcsColumnError(readErr.message, readErr.code)) {
        return {
          status: 'local-only',
          missingPartyColumn: true,
          error: 'Supabase parties.npcs column is missing. Run the SQL fix to persist party NPC instances in the cloud.',
        };
      }
      return { status: 'error', error: readErr.message };
    }

    const remoteList = Array.isArray(currentRow?.npcs)
      ? (currentRow.npcs as Partial<CustomNpc>[]).map((item) =>
          ensureNpcTrackers({ ...item, partyId })
        )
      : [];
    const idx = remoteList.findIndex((n) => n.id === withParty.id);
    const nextRemote =
      idx >= 0
        ? remoteList.map((n, i) => (i === idx ? withParty : n))
        : [withParty, ...remoteList];

    const { error: writeErr } = await supabase
      .from('parties')
      .update({ npcs: nextRemote })
      .eq('id', partyId);

    if (writeErr) {
      if (isMissingPartyNpcsColumnError(writeErr.message, writeErr.code)) {
        return {
          status: 'local-only',
          missingPartyColumn: true,
          error: 'Supabase parties.npcs column is missing. Run the SQL fix to persist party NPC instances in the cloud.',
        };
      }
      return { status: 'error', error: writeErr.message };
    }

    savePartyNpcs(partyId, nextRemote);
    return { status: 'synced' };
  } catch (err) {
    return {
      status: 'error',
      error: err instanceof Error ? err.message : 'Failed to save party NPC instance to cloud.',
    };
  }
}

export async function syncDeletePartyNpcFromCloud(
  userId: string,
  partyId: string,
  npcId: string
): Promise<{ status: NpcCloudSyncStatus; missingPartyColumn?: boolean; error?: string }> {
  const nextLocal = loadPartyNpcs(partyId).filter((n) => n.id !== npcId);
  savePartyNpcs(partyId, nextLocal);

  if (!userId || !partyId) return { status: 'local-only' };

  try {
    const { data: currentRow, error: readErr } = await supabase
      .from('parties')
      .select('npcs')
      .eq('id', partyId)
      .maybeSingle();

    if (readErr) {
      if (isMissingPartyNpcsColumnError(readErr.message, readErr.code)) {
        return {
          status: 'local-only',
          missingPartyColumn: true,
          error: 'Supabase parties.npcs column is missing. Run the SQL fix to persist party NPC deletions in the cloud.',
        };
      }
      return { status: 'error', error: readErr.message };
    }

    const remoteList = Array.isArray(currentRow?.npcs)
      ? (currentRow.npcs as Partial<CustomNpc>[])
          .map((item) => ensureNpcTrackers({ ...item, partyId }))
          .filter((n) => n.id !== npcId)
      : nextLocal;

    const { error: writeErr } = await supabase
      .from('parties')
      .update({ npcs: remoteList })
      .eq('id', partyId);

    if (writeErr) {
      if (isMissingPartyNpcsColumnError(writeErr.message, writeErr.code)) {
        return {
          status: 'local-only',
          missingPartyColumn: true,
          error: 'Supabase parties.npcs column is missing. Run the SQL fix to persist party NPC deletions in the cloud.',
        };
      }
      return { status: 'error', error: writeErr.message };
    }

    savePartyNpcs(partyId, remoteList);
    return { status: 'synced' };
  } catch (err) {
    return {
      status: 'error',
      error: err instanceof Error ? err.message : 'Failed to delete party NPC instance from cloud.',
    };
  }
}

