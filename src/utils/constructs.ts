import type {
  Character,
  CharacterData,
  CompendiumEntry,
  ConstructAbility,
  ConstructSpec,
  ConstructState,
  InventoryItem,
} from '../types';
import { applyVitalTrackerDelta } from './vitalMath';

export const DRAGONFLY_CONSTRUCT_SPEC: ConstructSpec = {
  name: 'Dragonfly Construct',
  eva: 12,
  apMax: 1,
  vigorMax: 8,
  dmg: '1',
  range: 'C',
  mov: 4,
  burden: 0,
  acpMax: 3,
  abilities: [
    {
      name: 'Flamethrower',
      type: 'Ranged Attack',
      range: 'C',
      speed: '>',
      snCost: 0,
      dmg: '+0',
      acc: '+0',
      effect: 'Targets a 2x2 tile area. Inflict Burn 2.',
    },
  ],
};

export const CONSTRUCT_SPECS: ConstructSpec[] = [DRAGONFLY_CONSTRUCT_SPEC];

const CONSTRUCT_SPEC_BY_NAME = new Map<string, ConstructSpec>(
  CONSTRUCT_SPECS.map((spec) => [spec.name.toLowerCase(), spec])
);

function mergeConstructWithBuiltin(rawSpec: ConstructSpec): ConstructSpec {
  const builtin = CONSTRUCT_SPEC_BY_NAME.get(rawSpec.name.trim().toLowerCase());
  const acpMax = Math.max(1, rawSpec.acpMax ?? builtin?.acpMax ?? 3);
  const range = rawSpec.range || builtin?.range || 'C';
  const abilities = (rawSpec.abilities || []).map((ab) => {
    const builtinAb = builtin?.abilities.find(
      (b) => b.name.trim().toLowerCase() === ab.name.trim().toLowerCase()
    );
    return {
      ...ab,
      range: ab.range || builtinAb?.range || range,
      speed: ab.speed || builtinAb?.speed || '>',
    };
  });
  return {
    ...rawSpec,
    range,
    acpMax,
    abilities,
  };
}

export const BUILTIN_CONSTRUCT_ENTRIES: CompendiumEntry[] = CONSTRUCT_SPECS.map((spec) => ({
  id: `builtin-construct-${spec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
  type: 'item',
  name: spec.name,
  data: {
    category: 'equipment',
    subtype: 'Construct',
    isConstruct: true,
    eva: String(spec.eva),
    apMax: spec.apMax,
    vigorMax: spec.vigorMax,
    dmg: spec.dmg,
    range: spec.range || 'C',
    mov: spec.mov,
    burden: spec.burden,
    acpMax: spec.acpMax ?? 3,
    constructStats: spec,
    abilities: spec.abilities,
    effect: `Construct (EVA ${spec.eva}, AP ${spec.apMax}, ${spec.vigorMax} VG, ${spec.dmg} DMG, Range ${spec.range || 'C'}, ${spec.mov} tiles movement).`,
  },
}));

export function createInitialConstructState(spec: ConstructSpec): ConstructState {
  // AP = Armour Points (starts full); ACP = Action Points (starts spent at 0 until granted via Echo abilities)
  return {
    vigor: Math.max(1, spec.vigorMax),
    tvg: 0,
    ap: Math.max(0, spec.apMax),
    acp: 0,
  };
}

export function getConstructSpec(
  itemOrName: InventoryItem | CompendiumEntry | string | null | undefined,
  getEntryByName?: (name: string) => CompendiumEntry | undefined
): ConstructSpec | null {
  if (!itemOrName) return null;

  if (typeof itemOrName === 'string') {
    const builtin = CONSTRUCT_SPEC_BY_NAME.get(itemOrName.trim().toLowerCase());
    if (builtin) return builtin;
    const dbEntry = getEntryByName?.(itemOrName);
    if (dbEntry) return getConstructSpec(dbEntry);
    return null;
  }

  // CompendiumEntry shape
  if ('data' in itemOrName && itemOrName.data) {
    const data = itemOrName.data;
    if (data.constructStats && typeof data.constructStats === 'object') {
      return mergeConstructWithBuiltin(data.constructStats as ConstructSpec);
    }
    const subtype = String(data.subtype || '').toLowerCase();
    if (data.isConstruct || subtype === 'construct') {
      return mergeConstructWithBuiltin({
        name: itemOrName.name,
        eva: Number(data.eva ?? 10) || 10,
        apMax: Math.max(0, Number(data.apMax ?? data.ap ?? 1) || 0),
        vigorMax: Math.max(1, Number(data.vigorMax ?? 1) || 1),
        dmg: String(data.dmg ?? '1'),
        range: typeof data.range === 'string' && data.range.trim() ? data.range.trim() : 'C',
        mov: Math.max(0, Number(data.mov ?? 4) || 0),
        burden: Number(data.burden ?? 0) || 0,
        acpMax: Math.max(1, Number(data.acpMax ?? 3) || 3),
        abilities: Array.isArray(data.abilities) ? (data.abilities as ConstructAbility[]) : [],
      });
    }
    return CONSTRUCT_SPEC_BY_NAME.get(itemOrName.name.trim().toLowerCase()) ?? null;
  }

  // InventoryItem shape
  const item = itemOrName as InventoryItem;
  if (item.constructStats) {
    return mergeConstructWithBuiltin(item.constructStats);
  }
  const byName = CONSTRUCT_SPEC_BY_NAME.get(item.name.trim().toLowerCase());
  if (byName) return byName;

  const dbEntry = getEntryByName?.(item.name);
  if (dbEntry) {
    return getConstructSpec(dbEntry);
  }

  return null;
}

export function isConstructItem(
  itemOrEntry: InventoryItem | CompendiumEntry | string | null | undefined,
  getEntryByName?: (name: string) => CompendiumEntry | undefined
): boolean {
  return getConstructSpec(itemOrEntry, getEntryByName) !== null;
}

export function getConstructState(
  item: InventoryItem | null | undefined,
  spec: ConstructSpec
): ConstructState {
  const raw = item?.constructState;
  const maxVg = Math.max(1, spec.vigorMax);
  const maxAp = Math.max(0, spec.apMax);
  const maxAcp = Math.max(3, spec.acpMax ?? 3);

  if (!raw || typeof raw !== 'object') {
    return createInitialConstructState(spec);
  }

  const rawVg = typeof raw.vigor === 'number' && Number.isFinite(raw.vigor) ? raw.vigor : maxVg;
  const rawTvg = typeof raw.tvg === 'number' && Number.isFinite(raw.tvg) ? Math.max(0, raw.tvg) : 0;
  // Migrate legacy constructState records that lacked the separate `acp` field so Armour AP initializes full
  const hasAcpField = typeof raw.acp === 'number' && Number.isFinite(raw.acp);
  const rawAp = hasAcpField
    ? (typeof raw.ap === 'number' && Number.isFinite(raw.ap) ? Math.max(0, raw.ap) : maxAp)
    : maxAp;
  const rawAcp = hasAcpField ? Math.max(0, Math.min(maxAcp, raw.acp as number)) : 0;

  return {
    vigor: Math.max(-maxVg, Math.min(maxVg, rawVg)),
    tvg: rawTvg,
    ap: rawAp,
    acp: rawAcp,
  };
}

export function adjustConstructState(
  current: ConstructState,
  spec: ConstructSpec,
  key: 'vigor' | 'tvg' | 'ap' | 'acp',
  delta: number
): ConstructState {
  const maxAcp = Math.max(3, spec.acpMax ?? 3);
  const currentAcp = Math.max(0, Math.min(maxAcp, current.acp ?? 0));

  if (key === 'acp') {
    return {
      vigor: current.vigor,
      tvg: current.tvg,
      ap: current.ap,
      acp: Math.max(0, Math.min(maxAcp, currentAcp + delta)),
    };
  }

  const outcome = applyVitalTrackerDelta(
    {
      vigor: current.vigor,
      tvg: current.tvg,
      strain: 0,
      dp: 0,
      ap: current.ap,
    },
    {
      vigorMax: Math.max(1, spec.vigorMax),
      strainMax: 1,
      dpMax: 0,
      endurance: 0,
    },
    key,
    delta
  );

  return {
    vigor: outcome.vigor,
    tvg: outcome.tvg,
    ap: outcome.ap,
    acp: currentAcp,
  };
}

export function buildConstructInventoryItem(
  spec: ConstructSpec,
  overrides?: Partial<InventoryItem>
): InventoryItem {
  return {
    id: overrides?.id || crypto.randomUUID(),
    name: spec.name,
    qty: overrides?.qty ?? 1,
    category: 'equipment',
    subtype: 'Construct',
    burden: spec.burden,
    dmg: spec.dmg,
    range: spec.range || 'C',
    isConstruct: true,
    constructStats: spec,
    constructState: overrides?.constructState ?? createInitialConstructState(spec),
    ...overrides,
  };
}

export const CONSTRUCT_ENTITY_PREFIX = 'construct:';

export function buildConstructEntityId(ownerCharId: string, itemId: string): string {
  return `${CONSTRUCT_ENTITY_PREFIX}${ownerCharId}:${itemId}`;
}

export function parseConstructEntityId(
  entityId: string
): { ownerCharId: string; itemId: string } | null {
  if (!entityId || !entityId.startsWith(CONSTRUCT_ENTITY_PREFIX)) return null;
  const rest = entityId.slice(CONSTRUCT_ENTITY_PREFIX.length);
  const sepIdx = rest.indexOf(':');
  if (sepIdx <= 0 || sepIdx >= rest.length - 1) return null;
  const ownerCharId = rest.slice(0, sepIdx);
  const itemId = rest.slice(sepIdx + 1);
  if (!ownerCharId || !itemId) return null;
  return { ownerCharId, itemId };
}

export type EquippedConstructEntry = {
  entityId: string;
  ownerCharacterId: string;
  ownerCharacterName: string;
  slotKind: 'extra' | 'mainHand' | 'offHand';
  extraIndex?: number;
  item: InventoryItem;
  spec: ConstructSpec;
  state: ConstructState;
};

export function getEquippedConstructs(
  char: Character,
  getEntryByName?: (name: string) => CompendiumEntry | undefined
): EquippedConstructEntry[] {
  const data = char.data;
  if (!data?.equipment) return [];

  const results: EquippedConstructEntry[] = [];
  const seenItemIds = new Set<string>();

  const tryAddSlot = (
    itemId: string | undefined,
    slotKind: 'extra' | 'mainHand' | 'offHand',
    extraIndex?: number
  ) => {
    if (!itemId || seenItemIds.has(itemId)) return;
    const item =
      data.items?.find((i) => i.id === itemId) ||
      data.possessions?.find((i) => i.id === itemId);
    if (!item) return;
    const spec = getConstructSpec(item, getEntryByName);
    if (!spec) return;
    seenItemIds.add(itemId);
    results.push({
      entityId: buildConstructEntityId(char.id, item.id),
      ownerCharacterId: char.id,
      ownerCharacterName: char.name || 'Unnamed Character',
      slotKind,
      extraIndex,
      item,
      spec,
      state: getConstructState(item, spec),
    });
  };

  (data.equipment.extra || []).forEach((id, idx) => tryAddSlot(id, 'extra', idx));
  tryAddSlot(data.equipment.mainHand, 'mainHand');
  tryAddSlot(data.equipment.offHand, 'offHand');

  return results;
}

export function updateCharacterConstructVital(
  data: CharacterData,
  itemId: string,
  key: 'vigor' | 'tvg' | 'ap' | 'acp',
  delta: number,
  getEntryByName?: (name: string) => CompendiumEntry | undefined
): {
  nextItems: InventoryItem[];
  nextState: ConstructState;
  spec: ConstructSpec;
  updatedItem: InventoryItem;
} | null {
  const idx = (data.items || []).findIndex((i) => i.id === itemId);
  if (idx < 0) return null;
  const item = data.items[idx];
  const spec = getConstructSpec(item, getEntryByName);
  if (!spec) return null;

  const current = getConstructState(item, spec);
  const nextState = adjustConstructState(current, spec, key, delta);
  const updatedItem: InventoryItem = {
    ...item,
    isConstruct: true,
    category: item.category || 'equipment',
    subtype: item.subtype || 'Construct',
    range: item.range || spec.range || 'C',
    constructStats: spec,
    constructState: nextState,
  };

  const nextItems = [...data.items];
  nextItems[idx] = updatedItem;

  return { nextItems, nextState, spec, updatedItem };
}
