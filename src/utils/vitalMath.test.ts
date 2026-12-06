import { describe, expect, it } from 'vitest';
import { defaultCharacterData } from '../defaults';
import type { Character } from '../types';
import { createPartyNpc } from './npcStorage';
import {
  applyVitalTrackerDelta,
  buildCharacterVitalsPayload,
  buildNpcVitalsPayload,
} from './vitalMath';

describe('applyVitalTrackerDelta', () => {
  it('consumes Temporary Vigor before reducing Vigor and clamps to [-vigorMax, vigorMax]', () => {
    const afterDmg = applyVitalTrackerDelta(
      { vigor: 6, tvg: 2, strain: 0, dp: 1, ap: 0 },
      { vigorMax: 6, strainMax: 6, dpMax: 2, endurance: 1 },
      'vigor',
      -5
    );
    expect(afterDmg.tvg).toBe(0);
    expect(afterDmg.vigor).toBe(3);

    const fatalClamp = applyVitalTrackerDelta(
      { vigor: -4, tvg: 0, strain: 0, dp: 1, ap: 0 },
      { vigorMax: 6, strainMax: 6, dpMax: 2, endurance: 1 },
      'vigor',
      -10
    );
    expect(fatalClamp.vigor).toBe(-6);
  });

  it('triggers Strain Overload at 2 * strainMax, dropping Vigor (TVG first) and resetting Strain', () => {
    const crossed = applyVitalTrackerDelta(
      { vigor: 6, tvg: 0, strain: 4, dp: 1, ap: 0 },
      { vigorMax: 6, strainMax: 5, dpMax: 2, endurance: 1 },
      'strain',
      2
    );
    expect(crossed.crossedStrainLimit).toBe(true);
    expect(crossed.triggeredStrainOverload).toBe(false);
    expect(crossed.strain).toBe(6);

    const overload = applyVitalTrackerDelta(
      { vigor: 6, tvg: 2, strain: 9, dp: 1, ap: 0 },
      { vigorMax: 6, strainMax: 5, dpMax: 2, endurance: 1 },
      'strain',
      1
    );
    expect(overload.triggeredStrainOverload).toBe(true);
    expect(overload.strain).toBe(5);
    // targetVigor = 1 + endurance(1) = 2; vigorLoss = 6 - 2 = 4; tvg absorbs 2 -> vigor drops 2 to 4
    expect(overload.tvg).toBe(0);
    expect(overload.vigor).toBe(4);
  });

  it('clamps Destiny to [0, dpMax] and Armour to >= 0', () => {
    const dpUp = applyVitalTrackerDelta(
      { vigor: 5, tvg: 0, strain: 0, dp: 2, ap: 1 },
      { vigorMax: 5, strainMax: 5, dpMax: 2, endurance: 0 },
      'dp',
      3
    );
    expect(dpUp.dp).toBe(2);

    const apDown = applyVitalTrackerDelta(
      { vigor: 5, tvg: 0, strain: 0, dp: 2, ap: 1 },
      { vigorMax: 5, strainMax: 5, dpMax: 2, endurance: 0 },
      'ap',
      -4
    );
    expect(apDown.ap).toBe(0);
  });
});

describe('vitals payloads', () => {
  it('builds consistent party:vitals and party:npc-vitals payloads', () => {
    const data = defaultCharacterData();
    data.trackers.vigor = 4;
    data.trackers.tvg = 2;
    data.trackers.strain = 3;
    data.trackers.dp = 1;
    data.trackers.ap = 2;

    const char: Character = {
      id: 'char-test',
      user_id: 'user-test',
      name: 'Lyra',
      data,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-02T00:00:00Z',
    };

    const pcPayload = buildCharacterVitalsPayload(char);
    expect(pcPayload).toMatchObject({
      character_id: 'char-test',
      name: 'Lyra',
      vigor: 4,
      tvg: 2,
      strain: 3,
      dp: 1,
      ap: 2,
    });

    const npc = createPartyNpc('party-99', {
      name: 'Moss Hound',
      stats: {
        vigorMax: 8,
        strainMax: 5,
        dpMax: 1,
        apMax: 2,
        eva: 11,
        acc: 1,
        mov: 5,
        acpMax: 3,
        reactionMax: 1,
        moveActionsMax: 1,
        resists: '',
        armourName: 'Hide',
      },
      trackers: { vigor: 6, tvg: 1, strain: 4, dp: 0, ap: 1 },
    });
    const npcPayload = buildNpcVitalsPayload('party-99', npc);
    expect(npcPayload).toMatchObject({
      npc_id: npc.id,
      party_id: 'party-99',
      name: 'Moss Hound',
      vigor: 6,
      tvg: 1,
      vigorMax: 8,
      strain: 4,
      strainMax: 5,
      dp: 0,
      dpMax: 1,
      ap: 1,
      apMax: 2,
    });
  });
});
