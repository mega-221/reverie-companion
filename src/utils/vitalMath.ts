import { apMax, dpMax, strainMax, vigorMax } from '../calc';
import type {
  Character,
  CompendiumEntry,
  CustomNpc,
  PartyNpcVitalsSyncPayload,
  PartyVitalsSyncPayload,
} from '../types';
import { safeCharacterData } from './characterSync';

export type AdjustableVitalKey = 'vigor' | 'tvg' | 'strain' | 'dp' | 'ap' | 'acc';

export type VitalTrackersState = {
  vigor: number;
  tvg: number;
  strain: number;
  dp: number;
  ap: number;
  acc?: number;
};

export type VitalTrackersLimits = {
  vigorMax: number;
  strainMax: number;
  dpMax: number;
  endurance?: number;
};

export type VitalAdjustmentOutcome = VitalTrackersState & {
  crossedStrainLimit: boolean;
  triggeredStrainOverload: boolean;
};

/**
 * Single authoritative vital & strain tracker rule:
 * - Negative Vigor changes consume Temporary Vigor (TVG) first before lowering Vigor (down to -vigorMax).
 * - Strain is clamped to [0, 2 * strainMax]. Reaching 2 * strainMax triggers Strain Overload:
 *   excess Vigor above (1 + Endurance) drops (draining TVG first), and Strain resets to strainMax.
 * - Destiny (dp) is clamped to [0, dpMax].
 * - Armour (ap) is clamped to >= 0 (allows temporary over-max bonuses such as Brace).
 */
export function applyVitalTrackerDelta(
  current: VitalTrackersState,
  limits: VitalTrackersLimits,
  key: AdjustableVitalKey,
  delta: number
): VitalAdjustmentOutcome {
  const safeVMax = Math.max(1, limits.vigorMax);
  const safeSMax = Math.max(1, limits.strainMax);
  const safeDMax = Math.max(0, limits.dpMax);
  const endurance = Math.max(0, limits.endurance ?? 0);

  const curVigor = current.vigor ?? safeVMax;
  const curTvg = Math.max(0, current.tvg ?? 0);
  const curStrain = Math.max(0, current.strain ?? 0);
  const curDp = Math.max(0, current.dp ?? 0);
  const curAp = Math.max(0, current.ap ?? 0);
  const curAcc = current.acc ?? 0;

  let nextVigor = curVigor;
  let nextTvg = curTvg;
  let nextStrain = curStrain;
  let nextDp = curDp;
  let nextAp = curAp;
  let nextAcc = curAcc;
  let crossedStrainLimit = false;
  let triggeredStrainOverload = false;

  if (key === 'vigor') {
    const tvgAbsorbed = delta < 0 ? Math.min(curTvg, -delta) : 0;
    nextTvg = Math.max(0, curTvg - tvgAbsorbed);
    const adjusted = delta + tvgAbsorbed;
    nextVigor = Math.max(-safeVMax, Math.min(safeVMax, curVigor + adjusted));
  } else if (key === 'tvg') {
    nextTvg = Math.max(0, curTvg + delta);
  } else if (key === 'strain') {
    const overloadMax = safeSMax * 2;
    const rawNext = Math.max(0, Math.min(overloadMax, curStrain + delta));
    crossedStrainLimit = curStrain < safeSMax && rawNext >= safeSMax;

    if (delta > 0 && rawNext >= overloadMax) {
      triggeredStrainOverload = true;
      const targetVigor = 1 + endurance;
      const vigorLoss = Math.max(0, curVigor - targetVigor);
      const tvgLoss = Math.min(curTvg, vigorLoss);
      nextVigor = Math.max(-safeVMax, curVigor - (vigorLoss - tvgLoss));
      nextTvg = Math.max(0, curTvg - tvgLoss);
      nextStrain = safeSMax;
    } else {
      nextStrain = rawNext;
    }
  } else if (key === 'dp') {
    nextDp = Math.max(0, Math.min(safeDMax, curDp + delta));
  } else if (key === 'ap') {
    nextAp = Math.max(0, curAp + delta);
  } else if (key === 'acc') {
    nextAcc = curAcc + delta;
  }

  return {
    vigor: nextVigor,
    tvg: nextTvg,
    strain: nextStrain,
    dp: nextDp,
    ap: nextAp,
    acc: nextAcc,
    crossedStrainLimit,
    triggeredStrainOverload,
  };
}

export function buildCharacterVitalsPayload(
  char: Character,
  getEntryByName?: (name: string) => CompendiumEntry | undefined,
  updatedAt?: string
): PartyVitalsSyncPayload {
  const safe = safeCharacterData(char.data);
  return {
    character_id: char.id,
    name: char.name,
    vigor: safe.trackers.vigor,
    tvg: Math.max(0, safe.trackers.tvg || 0),
    vigorMax: vigorMax(safe),
    strain: safe.trackers.strain,
    strainMax: strainMax(safe),
    dp: safe.trackers.dp,
    dpMax: dpMax(safe),
    ap: safe.trackers.ap ?? 0,
    apMax: apMax(safe, getEntryByName),
    updated_at: updatedAt || char.updated_at || new Date().toISOString(),
  };
}

export function buildNpcVitalsPayload(
  partyId: string,
  npc: CustomNpc
): PartyNpcVitalsSyncPayload {
  const t = npc.trackers ?? {
    vigor: npc.stats.vigorMax,
    tvg: 0,
    strain: 0,
    dp: npc.stats.dpMax,
    ap: npc.stats.apMax,
  };
  return {
    npc_id: npc.id,
    party_id: partyId,
    name: npc.name,
    vigor: t.vigor,
    tvg: Math.max(0, t.tvg),
    vigorMax: Math.max(1, npc.stats.vigorMax),
    strain: t.strain,
    strainMax: Math.max(1, npc.stats.strainMax),
    dp: t.dp,
    dpMax: Math.max(0, npc.stats.dpMax),
    ap: t.ap,
    apMax: Math.max(0, npc.stats.apMax),
    updated_at: npc.updatedAt || new Date().toISOString(),
  };
}
