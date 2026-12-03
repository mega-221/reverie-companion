import type { CustomNpc } from '../types';
import { supabase } from '../supabase';

const STORAGE_KEY_PREFIX = 'reverie_npcs_v1_';

function storageKey(userId: string): string {
  return `${STORAGE_KEY_PREFIX}${userId || 'local'}`;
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
  const nextNpc = normalizeNpc({ ...npc, updatedAt: now });
  const idx = list.findIndex((n) => n.id === nextNpc.id);
  const nextList = idx >= 0
    ? list.map((n, i) => (i === idx ? nextNpc : n))
    : [nextNpc, ...list];
  saveNpcs(userId, nextList);
  return nextList;
}

export function deleteNpc(userId: string, id: string): CustomNpc[] {
  const nextList = loadNpcs(userId).filter((n) => n.id !== id);
  saveNpcs(userId, nextList);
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
  return { list: nextList, copy };
}

export async function syncLoadNpcsFromCloud(userId: string): Promise<{
  npcs: CustomNpc[];
  status: NpcCloudSyncStatus;
  error?: string;
}> {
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
        return { npcs: local, status: 'local-only' };
      }
      return { npcs: local, status: 'error', error: error.message };
    }

    const remoteNpcs: CustomNpc[] = (data || [])
      .map((row: any) =>
        normalizeNpc({
          ...(row.data && typeof row.data === 'object' ? row.data : {}),
          id: row.id,
          name: row.name || row.data?.name,
          createdAt: row.created_at || row.data?.createdAt,
          updatedAt: row.updated_at || row.data?.updatedAt,
        })
      )
      .filter((n) => !n.partyId);

    const personalLocal = local.filter((n) => !n.partyId);
    const merged = mergeNpcLists(personalLocal, remoteNpcs);
    saveNpcs(userId, merged);

    // Push any local-only NPCs up to cloud
    const remoteIds = new Set(remoteNpcs.map((n) => n.id));
    const localOnly = merged.filter((n) => !remoteIds.has(n.id));
    if (localOnly.length > 0) {
      await syncBatchUpsertNpcsToCloud(userId, localOnly);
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

export async function syncUpsertNpcToCloud(
  userId: string,
  npc: CustomNpc
): Promise<{ status: NpcCloudSyncStatus; error?: string }> {
  if (!userId) return { status: 'local-only' };
  try {
    const normalized = normalizeNpc(npc);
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
        return { status: 'local-only' };
      }
      return { status: 'error', error: error.message };
    }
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
): Promise<{ status: NpcCloudSyncStatus; error?: string }> {
  if (!userId || npcs.length === 0) return { status: 'local-only' };
  try {
    const rows = npcs.map((n) => {
      const normalized = normalizeNpc(n);
      return {
        id: normalized.id,
        user_id: userId,
        name: normalized.name,
        data: normalized,
        created_at: normalized.createdAt,
        updated_at: normalized.updatedAt,
      };
    });
    const { error } = await supabase.from('npcs').upsert(rows);
    if (error) {
      if (isMissingNpcTableError(error.message, error.code)) {
        return { status: 'local-only' };
      }
      return { status: 'error', error: error.message };
    }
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
): Promise<{ status: NpcCloudSyncStatus; error?: string }> {
  if (!userId) return { status: 'local-only' };
  try {
    const { error } = await supabase
      .from('npcs')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);
    if (error) {
      if (isMissingNpcTableError(error.message, error.code)) {
        return { status: 'local-only' };
      }
      return { status: 'error', error: error.message };
    }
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
  const merged = normalizeNpc({
    ...base,
    ...template,
    id:
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `pnpc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    partyId,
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

export async function syncLoadPartyNpcsFromCloud(
  userId: string,
  partyId: string
): Promise<{ npcs: CustomNpc[]; status: NpcCloudSyncStatus; error?: string }> {
  const local = loadPartyNpcs(partyId);
  if (!userId || !partyId) {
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
        return { npcs: local, status: 'local-only' };
      }
      return { npcs: local, status: 'error', error: error.message };
    }

    const remotePartyNpcs: CustomNpc[] = (data || [])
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

    const merged = mergeNpcLists(local, remotePartyNpcs).map((n) =>
      ensureNpcTrackers({ ...n, partyId })
    );
    savePartyNpcs(partyId, merged);

    const remoteIds = new Set(remotePartyNpcs.map((n) => n.id));
    const localOnly = merged.filter((n) => !remoteIds.has(n.id));
    if (localOnly.length > 0) {
      await syncBatchUpsertNpcsToCloud(userId, localOnly);
    }

    return { npcs: merged, status: 'synced' };
  } catch (err) {
    return {
      npcs: local,
      status: 'error',
      error: err instanceof Error ? err.message : 'Failed to load party NPC storage from cloud.',
    };
  }
}

export async function syncUpsertPartyNpcToCloud(
  userId: string,
  partyId: string,
  npc: CustomNpc
): Promise<{ status: NpcCloudSyncStatus; error?: string }> {
  const withParty = ensureNpcTrackers({ ...npc, partyId });
  const existing = loadPartyNpcs(partyId);
  const idx = existing.findIndex((n) => n.id === withParty.id);
  const nextList =
    idx >= 0
      ? existing.map((n, i) => (i === idx ? withParty : n))
      : [withParty, ...existing];
  savePartyNpcs(partyId, nextList);
  return syncUpsertNpcToCloud(userId, withParty);
}

export async function syncDeletePartyNpcFromCloud(
  userId: string,
  partyId: string,
  npcId: string
): Promise<{ status: NpcCloudSyncStatus; error?: string }> {
  const nextList = loadPartyNpcs(partyId).filter((n) => n.id !== npcId);
  savePartyNpcs(partyId, nextList);
  return syncDeleteNpcFromCloud(userId, npcId);
}

