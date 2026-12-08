import { describe, expect, it } from 'vitest';
import { defaultCharacterData } from '../defaults';
import type { Character } from '../types';
import { createPartyNpc } from '../utils/npcStorage';
import {
  DRAGONFLY_CONSTRUCT_SPEC,
  buildConstructEntityId,
  buildConstructInventoryItem,
} from '../utils/constructs';
import type { CombatEncounterState } from '../types';
import {
  OBR_CANVAS_LABEL_FONT,
  OBR_CANVAS_VALUE_FONT,
  TVG_SEGMENT_HEX,
  UNFILLED_SEGMENT_HEX,
  applyPartyNpcVitalsPayload,
  applyPartyVitalsPayload,
  computeCombatOutlineMap,
  computeVitalsSignature,
  extractVitalsFromCharacter,
  extractVitalsFromConstruct,
  extractVitalsFromNpc,
  formatAllVitalsForToken,
  formatApCornerCounter,
  formatCanvasVitalsForToken,
  formatVitalBar,
} from './vitalsFormatter';

describe('vitalsFormatter', () => {
  it('formats standard Vigor with TVG extensions and combined total valueText', () => {
    const bar = formatVitalBar('vigor', 5, 6, 2);
    expect(bar.shortLabel).toBe('VG');
    expect(bar.titleColor).toBe(TVG_SEGMENT_HEX);
    expect(bar.valueText).toBe('7/6');
    expect(bar.totalBars).toBe(8);
    expect(bar.segments.slice(0, 5).every((s) => s.filled && s.color === '#ef4444')).toBe(true);
    expect(bar.segments[5]).toEqual({
      filled: false,
      color: UNFILLED_SEGMENT_HEX,
      isTemporary: false,
      isOverflow: false,
    });
    expect(bar.segments.slice(6, 8).every((s) => s.filled && s.isTemporary && s.color === TVG_SEGMENT_HEX)).toBe(true);
  });

  it('fills negative Vigor from right to left in dark red / black wound depth', () => {
    const wounded = formatVitalBar('vigor', -2, 6, 0);
    expect(wounded.valueColor).toBe('#ef4444');
    expect(wounded.segments.slice(0, 4).every((s) => !s.filled)).toBe(true);
    expect(wounded.segments.slice(4, 6).every((s) => s.filled && s.color === '#991b1b')).toBe(true);

    const fatal = formatVitalBar('vigor', -6, 6, 0);
    expect(fatal.segments.every((s) => s.filled && s.color === '#000000')).toBe(true);
  });

  it('formats Strain overflow from left to right in purple without adding extra bars', () => {
    const over = formatVitalBar('strain', 8, 6);
    expect(over.shortLabel).toBe('SN');
    expect(over.titleColor).toBe('#60a5fa');
    expect(over.totalBars).toBe(6);
    expect(over.segments).toHaveLength(6);
    expect(over.segments.slice(0, 2).every((s) => s.filled && s.isOverflow && s.color === '#a855f7')).toBe(true);
    expect(over.segments.slice(2, 6).every((s) => s.filled && !s.isOverflow && s.color === '#3b82f6')).toBe(true);

    const doubleOver = formatVitalBar('strain', 12, 6);
    expect(doubleOver.titleColor).toBe('#c084fc');
    expect(doubleOver.totalBars).toBe(6);
    expect(doubleOver.segments.every((s) => s.filled && s.color === '#9333ea')).toBe(true);

    const continuousOver = formatVitalBar('strain', 35, 30);
    expect(continuousOver.useContinuousFallback).toBe(true);
    expect(continuousOver.totalBars).toBe(30);
    expect(continuousOver.fillRatio).toBe(1);
    expect(continuousOver.overflowRatio).toBeCloseTo(5 / 30);
  });

  it('transitions Destiny from gold to cyan when full', () => {
    const half = formatVitalBar('dp', 1, 2);
    expect(half.titleColor).toBe('#facc15');
    expect(half.segments[0].color).toBe('#eab308');

    const full = formatVitalBar('dp', 2, 2);
    expect(full.titleColor).toBe('#22d3ee');
    expect(full.segments.every((s) => s.filled && s.color === '#06b6d4')).toBe(true);
  });

  it('extracts character vitals, keeps DP in breakdown, and excludes DP/AP bars from canvas bars', () => {
    const data = defaultCharacterData();
    data.trackers.vigor = 4;
    data.trackers.tvg = 1;
    data.trackers.strain = 2;
    data.trackers.dp = 1;

    const char: Character = {
      id: 'char-1',
      user_id: 'user-1',
      name: 'Kaelen',
      data,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    const extracted = extractVitalsFromCharacter(char);
    expect(extracted.vigor).toBe(4);
    expect(extracted.tvg).toBe(1);
    expect(extracted.vigorMax).toBe(5);

    const merged = applyPartyVitalsPayload(extracted, {
      character_id: 'char-1',
      name: 'Kaelen',
      vigor: 3,
      tvg: 0,
      vigorMax: 5,
      strain: 6,
      strainMax: 5,
      dp: 2,
      dpMax: 2,
      ap: 1,
      apMax: 2,
      updated_at: '2026-01-02T00:00:00Z',
    });

    const breakdownBars = formatAllVitalsForToken(merged, true);
    expect(breakdownBars.map((b) => b.shortLabel)).toEqual(['VG', 'SN', 'DP', 'AP']);

    const canvasBars = formatCanvasVitalsForToken(merged);
    expect(canvasBars.map((b) => b.shortLabel)).toEqual(['VG', 'SN']);

    const apCounter = formatApCornerCounter(merged);
    expect(apCounter.labelText).toBe('AP 1');
    expect(apCounter.borderColor).toBe('#fbbf24');
  });

  it('extracts party NPC vitals and merges party:npc-vitals payloads', () => {
    const npc = createPartyNpc('party-1', {
      name: 'Warden Construct',
      stats: {
        vigorMax: 10,
        strainMax: 6,
        dpMax: 1,
        apMax: 3,
        eva: 12,
        acc: 2,
        mov: 4,
        acpMax: 3,
        reactionMax: 1,
        moveActionsMax: 1,
        resists: '',
        armourName: 'Plate',
      },
    });
    const extracted = extractVitalsFromNpc(npc);
    expect(extracted.entityKind).toBe('npc');
    expect(extracted.vigor).toBe(10);
    expect(extracted.ap).toBe(3);

    const updated = applyPartyNpcVitalsPayload(extracted, {
      npc_id: npc.id,
      party_id: 'party-1',
      name: 'Warden Construct',
      vigor: 4,
      tvg: 2,
      vigorMax: 10,
      strain: 3,
      strainMax: 6,
      dp: 0,
      dpMax: 1,
      ap: 1,
      apMax: 3,
      updated_at: '2026-01-02T00:00:00Z',
    });
    expect(updated.vigor).toBe(4);
    expect(updated.tvg).toBe(2);
    expect(updated.ap).toBe(1);
  });

  it('uses app serif fonts on OBR canvas elements and invalidates signatures on theme change', () => {
    expect(OBR_CANVAS_LABEL_FONT).toContain('Cinzel');
    expect(OBR_CANVAS_VALUE_FONT).toContain('Lora');

    const snapshot = extractVitalsFromNpc(createPartyNpc('party-1', { name: 'Scout' }));
    const link = {
      characterId: snapshot.characterId,
      characterName: snapshot.name,
      entityKind: 'npc' as const,
      showVitals: true,
      showAp: true,
      position: 'bottom' as const,
      updatedAt: '',
    };

    const sigLight = computeVitalsSignature(snapshot, link, '150x150@150', 'theme-a');
    const sigDark = computeVitalsSignature(snapshot, link, '150x150@150', 'theme-b');
    expect(sigLight).not.toBe(sigDark);

    const sigActive = computeVitalsSignature(snapshot, link, '150x150@150', 'theme-a', 'bottom', 'active');
    expect(sigLight).not.toBe(sigActive);
  });

  it('computes active (green), pending (cyan), and none outlines from active combat state including owner-activated constructs', () => {
    const encounter = {
      id: 'combat-1',
      active: true,
      round: 1,
      activeSide: 'ally',
      activeCombatantId: 'comb-pc-1',
      combatants: [
        { id: 'comb-pc-1', kind: 'pc', sourceCharacterId: 'char-1', hasActed: false },
        {
          id: 'comb-con-1',
          kind: 'construct',
          ownerCharacterId: 'char-1',
          constructItemId: 'df-1',
          hasActed: false,
        },
        { id: 'comb-pc-2', kind: 'pc', sourceCharacterId: 'char-2', hasActed: true },
        { id: 'comb-npc-1', kind: 'npc', sourceNpcId: 'npc-1', hasActed: false },
      ],
      logs: [],
      updatedAt: '2026-01-01T00:00:00Z',
    } as unknown as CombatEncounterState;

    const map = computeCombatOutlineMap(encounter);
    expect(map.get('char-1')).toBe('active');
    expect(map.get(buildConstructEntityId('char-1', 'df-1'))).toBe('active');
    expect(map.get('char-2')).toBe('none');
    expect(map.get('npc-1')).toBe('pending');

    const inactive = computeCombatOutlineMap({ ...encounter, active: false });
    expect(inactive.size).toBe(0);
  });

  it('extracts equipped construct vitals (VG + default 1 AP) and omits SN/DP bars', () => {
    const data = defaultCharacterData();
    const dfItem = buildConstructInventoryItem(DRAGONFLY_CONSTRUCT_SPEC, { id: 'df-item-1' });
    data.items = [dfItem];
    data.equipment.extra = ['df-item-1'];

    const char: Character = {
      id: 'char-owner',
      user_id: 'user-1',
      name: 'Lyra',
      data,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    const entityId = buildConstructEntityId(char.id, dfItem.id);
    const snapshot = extractVitalsFromConstruct(char, dfItem, DRAGONFLY_CONSTRUCT_SPEC, entityId);
    expect(snapshot.entityKind).toBe('construct');
    expect(snapshot.vigor).toBe(8);
    expect(snapshot.vigorMax).toBe(8);
    expect(snapshot.ap).toBe(1);
    expect(snapshot.apMax).toBe(1);
    expect(snapshot.strainMax).toBe(0);
    expect(snapshot.dpMax).toBe(0);

    expect(formatCanvasVitalsForToken(snapshot).map((b) => b.shortLabel)).toEqual(['VG']);
    expect(formatAllVitalsForToken(snapshot, true).map((b) => b.shortLabel)).toEqual(['VG', 'AP']);
    expect(formatApCornerCounter(snapshot).labelText).toBe('AP 1');
  });
});
