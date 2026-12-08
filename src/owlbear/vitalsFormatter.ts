import { apMax, dpMax, strainMax, vigorMax } from '../calc';
import type {
  Character,
  CombatEncounterState,
  CompendiumEntry,
  ConstructSpec,
  CustomNpc,
  InventoryItem,
  PartyNpcVitalsSyncPayload,
  PartyVitalsSyncPayload,
} from '../types';
import { safeCharacterData } from '../utils/characterSync';
import { isCombatantActiveInTurn } from '../utils/combatMath';
import { buildConstructEntityId, getConstructState } from '../utils/constructs';
import { ensureNpcTrackers } from '../utils/npcStorage';
import type {
  CombatTokenOutline,
  ObrVitalsSnapshot,
  TokenCharacterLink,
  VitalKind,
  VitalsBarPosition,
} from './types';

export type FormattedSegment = {
  filled: boolean;
  color: string;
  isTemporary?: boolean;
  isOverflow?: boolean;
};

export type FormattedVitalBar = {
  kind: VitalKind;
  label: string;
  shortLabel: string;
  current: number;
  max: number;
  tvg: number;
  totalBars: number;
  titleColor: string;
  segmentColor: string;
  valueColor: string;
  valueText: string;
  useContinuousFallback: boolean;
  fillRatio: number;
  overflowRatio: number;
  tvgRatio: number;
  segments: FormattedSegment[];
};

export const UNFILLED_SEGMENT_HEX = '#374151';
export const TVG_SEGMENT_HEX = '#76a5af';
export const OBR_CANVAS_LABEL_FONT = 'Cinzel, Georgia, serif';
export const OBR_CANVAS_VALUE_FONT = 'Lora, Georgia, serif';

export function extractVitalsFromCharacter(
  char: Character,
  getEntryByName?: (name: string) => CompendiumEntry | undefined
): ObrVitalsSnapshot {
  const data = safeCharacterData(char.data);
  const vMax = vigorMax(data);
  const sMax = strainMax(data);
  const dMax = dpMax(data);
  const aMax = apMax(data, getEntryByName);

  const rawVigor = data.trackers.vigor ?? 0;
  const storedTvg = Math.max(0, data.trackers.tvg ?? 0);
  const legacyOverflow = Math.max(0, rawVigor - vMax);

  return {
    characterId: char.id,
    entityKind: 'character',
    name: char.name || 'Unnamed Character',
    vigor: Math.min(vMax, rawVigor),
    tvg: Math.max(storedTvg, legacyOverflow),
    vigorMax: vMax,
    strain: data.trackers.strain ?? 0,
    strainMax: sMax,
    dp: data.trackers.dp ?? 0,
    dpMax: dMax,
    ap: data.trackers.ap ?? 0,
    apMax: aMax,
    updatedAt: char.updated_at || new Date().toISOString(),
  };
}

export function extractVitalsFromNpc(npc: CustomNpc): ObrVitalsSnapshot {
  const ensured = ensureNpcTrackers(npc);
  const t = ensured.trackers!;
  const vMax = Math.max(1, ensured.stats.vigorMax);

  return {
    characterId: ensured.id,
    entityKind: 'npc',
    name: ensured.name || 'Unnamed Creature',
    vigor: Math.min(vMax, t.vigor),
    tvg: Math.max(0, t.tvg),
    vigorMax: vMax,
    strain: t.strain,
    strainMax: Math.max(1, ensured.stats.strainMax),
    dp: t.dp,
    dpMax: Math.max(0, ensured.stats.dpMax),
    ap: t.ap,
    apMax: Math.max(0, ensured.stats.apMax),
    updatedAt: ensured.updatedAt || new Date().toISOString(),
  };
}

export function extractVitalsFromConstruct(
  char: Character,
  item: InventoryItem,
  spec: ConstructSpec,
  entityId: string
): ObrVitalsSnapshot {
  const cState = getConstructState(item, spec);
  const vMax = Math.max(1, spec.vigorMax);

  return {
    characterId: entityId,
    entityKind: 'construct',
    name: item.customName || item.name,
    vigor: Math.min(vMax, cState.vigor),
    tvg: Math.max(0, cState.tvg),
    vigorMax: vMax,
    strain: 0,
    strainMax: 0,
    dp: 0,
    dpMax: 0,
    ap: Math.max(0, cState.ap),
    apMax: Math.max(0, spec.apMax),
    updatedAt: char.updated_at || new Date().toISOString(),
  };
}

export function applyPartyVitalsPayload(
  prev: ObrVitalsSnapshot | undefined,
  payload: PartyVitalsSyncPayload
): ObrVitalsSnapshot {
  const safeVMax = Math.max(1, payload.vigorMax);
  const overflow = Math.max(0, payload.vigor - safeVMax);
  const tvg = Math.max(0, payload.tvg ?? overflow);

  return {
    characterId: payload.character_id,
    entityKind: 'character',
    name: typeof payload.name === 'string' && payload.name.trim() ? payload.name : prev?.name || 'Unnamed Character',
    vigor: Math.min(safeVMax, payload.vigor),
    tvg,
    vigorMax: safeVMax,
    strain: payload.strain,
    strainMax: Math.max(1, payload.strainMax),
    dp: payload.dp,
    dpMax: Math.max(1, payload.dpMax),
    ap: payload.ap,
    apMax: Math.max(0, payload.apMax),
    updatedAt: payload.updated_at || new Date().toISOString(),
  };
}

export function applyPartyNpcVitalsPayload(
  prev: ObrVitalsSnapshot | undefined,
  payload: PartyNpcVitalsSyncPayload
): ObrVitalsSnapshot {
  const safeVMax = Math.max(1, payload.vigorMax);
  const overflow = Math.max(0, payload.vigor - safeVMax);
  const tvg = Math.max(0, payload.tvg ?? overflow);

  return {
    characterId: payload.npc_id,
    entityKind: 'npc',
    name: typeof payload.name === 'string' && payload.name.trim() ? payload.name : prev?.name || 'Unnamed Creature',
    vigor: Math.min(safeVMax, payload.vigor),
    tvg,
    vigorMax: safeVMax,
    strain: payload.strain,
    strainMax: Math.max(1, payload.strainMax),
    dp: payload.dp,
    dpMax: Math.max(0, payload.dpMax),
    ap: payload.ap,
    apMax: Math.max(0, payload.apMax),
    updatedAt: payload.updated_at || new Date().toISOString(),
  };
}

/**
 * Formats a single vital bar using the exact color thresholds, TVG extension,
 * negative Vigor right-to-left wound fill, Strain purple overload, and Destiny
 * gold-to-cyan thresholds from VitalsCard.tsx & CompactVitalMeter.tsx.
 */
export function formatVitalBar(
  kind: VitalKind,
  current: number,
  max: number,
  tvg = 0
): FormattedVitalBar {
  const isVigor = kind === 'vigor';
  const isStrain = kind === 'strain';
  const isDestiny = kind === 'dp';
  const safeMax = Math.max(1, max);

  const legacyOverflow = isVigor ? Math.max(0, current - safeMax) : 0;
  const effectiveTvg = isVigor ? Math.max(0, Math.max(tvg, legacyOverflow)) : 0;
  const hasTvg = effectiveTvg > 0;

  let titleColor = '#f5f5f4';
  let segmentColor = '#ef4444';

  if (isVigor) {
    segmentColor = '#ef4444';
    if (hasTvg) {
      titleColor = TVG_SEGMENT_HEX;
    } else if (current <= -safeMax) {
      titleColor = '#9ca3af';
      segmentColor = '#000000';
    } else if (current <= 0) {
      titleColor = '#ef4444';
      segmentColor = '#991b1b';
    } else if (current <= safeMax / 2) {
      titleColor = '#f87171';
    } else {
      titleColor = '#f5f5f4';
    }
  } else if (isStrain) {
    segmentColor = '#3b82f6';
    if (current >= safeMax * 2) {
      titleColor = '#c084fc';
      segmentColor = '#9333ea';
    } else if (current >= safeMax) {
      titleColor = '#60a5fa';
    } else {
      titleColor = '#f5f5f4';
    }
  } else if (isDestiny) {
    segmentColor = '#eab308';
    if (current >= safeMax) {
      titleColor = '#22d3ee';
      segmentColor = '#06b6d4';
    } else if (current >= safeMax / 2) {
      titleColor = '#facc15';
    } else {
      titleColor = '#f5f5f4';
    }
  } else {
    // Armour Points (AP)
    if (current < max) {
      titleColor = '#fbbf24';
      segmentColor = '#fbbf24';
    } else if (current > max) {
      titleColor = '#67e8f9';
      segmentColor = '#22d3ee';
    } else {
      titleColor = '#f5f5f4';
      segmentColor = '#06b6d4';
    }
  }

  const totalBars = isVigor
    ? Math.max(current, safeMax + effectiveTvg)
    : safeMax;

  const useContinuousFallback = totalBars > 24;
  const segments: FormattedSegment[] = [];

  if (!useContinuousFallback) {
    for (let i = 0; i < totalBars; i++) {
      let filled = false;
      let isTemporary = false;
      let isOverflow = false;

      if (isVigor && i >= safeMax) {
        isTemporary = true;
        filled = i < safeMax + effectiveTvg;
      } else if (isVigor && current < 0) {
        filled = i >= safeMax + current;
      } else {
        filled = i < current;
        if (isStrain && i < current - safeMax) {
          isOverflow = true;
        }
      }

      let color = UNFILLED_SEGMENT_HEX;
      if (filled) {
        if (isTemporary) {
          color = TVG_SEGMENT_HEX;
        } else if (isOverflow) {
          color = current >= safeMax * 2 ? '#9333ea' : '#a855f7';
        } else {
          color = segmentColor;
        }
      }

      segments.push({ filled, color, isTemporary, isOverflow });
    }
  }

  const label =
    kind === 'vigor'
      ? 'Vigor'
      : kind === 'strain'
        ? 'Strain'
        : kind === 'dp'
          ? 'Destiny'
          : 'Armour';

  const shortLabel =
    kind === 'vigor'
      ? 'VG'
      : kind === 'strain'
        ? 'SN'
        : kind === 'dp'
          ? 'DP'
          : 'AP';

  const valueText =
    isVigor && effectiveTvg > 0
      ? `${current + effectiveTvg}/${max}`
      : `${current}/${max}`;

  const valueColor = current < 0 ? '#ef4444' : '#f5f5f4';
  const fillRatio = Math.max(0, Math.min(1, current / safeMax));
  const overflowRatio =
    isStrain && current > safeMax
      ? Math.max(0, Math.min(1, (current - safeMax) / safeMax))
      : 0;
  const tvgRatio = isVigor && totalBars > 0 ? effectiveTvg / totalBars : 0;

  return {
    kind,
    label,
    shortLabel,
    current,
    max,
    tvg: effectiveTvg,
    totalBars,
    titleColor,
    segmentColor,
    valueColor,
    valueText,
    useContinuousFallback,
    fillRatio,
    overflowRatio,
    tvgRatio,
    segments,
  };
}

export function formatAllVitalsForToken(
  snapshot: ObrVitalsSnapshot,
  showAp: boolean
): FormattedVitalBar[] {
  const isConstruct = snapshot.entityKind === 'construct';
  const bars: FormattedVitalBar[] = [
    formatVitalBar('vigor', snapshot.vigor, snapshot.vigorMax, snapshot.tvg),
  ];

  if (!isConstruct && snapshot.strainMax > 0) {
    bars.push(formatVitalBar('strain', snapshot.strain, snapshot.strainMax));
  }
  if (!isConstruct && snapshot.dpMax > 0) {
    bars.push(formatVitalBar('dp', snapshot.dp, snapshot.dpMax));
  }

  if (showAp && (snapshot.apMax > 0 || snapshot.ap > 0)) {
    bars.push(formatVitalBar('ap', snapshot.ap, Math.max(1, snapshot.apMax)));
  }

  return bars;
}

export function formatCanvasVitalsForToken(
  snapshot: ObrVitalsSnapshot
): FormattedVitalBar[] {
  const isConstruct = snapshot.entityKind === 'construct';
  const bars: FormattedVitalBar[] = [
    formatVitalBar('vigor', snapshot.vigor, snapshot.vigorMax, snapshot.tvg),
  ];
  if (!isConstruct && snapshot.strainMax > 0) {
    bars.push(formatVitalBar('strain', snapshot.strain, snapshot.strainMax));
  }
  return bars;
}

export type FormattedApCounter = {
  value: number;
  max: number;
  labelText: string;
  textColor: string;
  borderColor: string;
};

export function formatApCornerCounter(
  snapshot: ObrVitalsSnapshot
): FormattedApCounter {
  const max = Math.max(0, snapshot.apMax);
  const value = snapshot.ap;

  let textColor = '#f5f5f4';
  let borderColor = '#06b6d4';

  if (value < max) {
    textColor = '#fbbf24';
    borderColor = '#fbbf24';
  } else if (value > max) {
    textColor = '#67e8f9';
    borderColor = '#22d3ee';
  }

  return {
    value,
    max,
    labelText: `AP ${value}`,
    textColor,
    borderColor,
  };
}

export function computeCombatOutlineMap(
  encounter: CombatEncounterState | null | undefined
): Map<string, CombatTokenOutline> {
  const result = new Map<string, CombatTokenOutline>();
  if (!encounter || !encounter.active || !Array.isArray(encounter.combatants)) {
    return result;
  }

  for (const c of encounter.combatants) {
    const entityId =
      c.kind === 'pc'
        ? c.sourceCharacterId
        : c.kind === 'construct' && c.ownerCharacterId && c.constructItemId
          ? buildConstructEntityId(c.ownerCharacterId, c.constructItemId)
          : c.sourceNpcId;
    if (!entityId) continue;

    const nextOutline: CombatTokenOutline =
      isCombatantActiveInTurn(encounter, c)
        ? 'active'
        : !c.hasActed
          ? 'pending'
          : 'none';

    const existing = result.get(entityId);
    if (
      !existing ||
      nextOutline === 'active' ||
      (nextOutline === 'pending' && existing === 'none')
    ) {
      result.set(entityId, nextOutline);
    }
  }

  return result;
}

export function computeVitalsSignature(
  snapshot: ObrVitalsSnapshot | null | undefined,
  link: TokenCharacterLink,
  boundsKey: string,
  themeKey = '',
  effectivePosition: VitalsBarPosition = link.position,
  combatOutline: CombatTokenOutline = 'none'
): string {
  return [
    snapshot?.characterId ?? link.characterId,
    snapshot?.entityKind ?? link.entityKind,
    snapshot?.vigor ?? 0,
    snapshot?.tvg ?? 0,
    snapshot?.vigorMax ?? 0,
    snapshot?.strain ?? 0,
    snapshot?.strainMax ?? 0,
    snapshot?.ap ?? 0,
    snapshot?.apMax ?? 0,
    snapshot ? 1 : 0,
    link.showVitals ? 1 : 0,
    link.showAp ? 1 : 0,
    effectivePosition,
    combatOutline,
    boundsKey,
    themeKey,
    'v6',
  ].join('|');
}
