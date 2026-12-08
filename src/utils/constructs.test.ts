import { describe, expect, it } from 'vitest';
import type { Character } from '../types';
import { defaultCharacterData } from '../defaults';
import {
  BUILTIN_CONSTRUCT_ENTRIES,
  DRAGONFLY_CONSTRUCT_SPEC,
  adjustConstructState,
  buildConstructEntityId,
  buildConstructInventoryItem,
  createInitialConstructState,
  getConstructSpec,
  getConstructState,
  getEquippedConstructs,
  isConstructItem,
  parseConstructEntityId,
  updateCharacterConstructVital,
} from './constructs';

describe('constructs', () => {
  it('defines Dragonfly Construct with exact stats, Flamethrower ability, full Armour AP, and spent ACP by default', () => {
    expect(DRAGONFLY_CONSTRUCT_SPEC).toEqual({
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
    });

    const initial = createInitialConstructState(DRAGONFLY_CONSTRUCT_SPEC);
    expect(initial).toEqual({
      vigor: 8,
      tvg: 0,
      ap: 1,
      acp: 0,
    });

    expect(BUILTIN_CONSTRUCT_ENTRIES.some((e) => e.name === 'Dragonfly Construct' && e.type === 'item')).toBe(true);
    expect(isConstructItem('Dragonfly Construct')).toBe(true);
    expect(getConstructSpec('Dragonfly Construct')?.eva).toBe(12);
    expect(getConstructSpec('Dragonfly Construct')?.range).toBe('C');
  });

  it('tracks VG, TVG overflow damage absorption, Armour AP, and Echo ACP granting/spending', () => {
    const item = buildConstructInventoryItem(DRAGONFLY_CONSTRUCT_SPEC, { id: 'df-1' });
    expect(getConstructState(item, DRAGONFLY_CONSTRUCT_SPEC)).toEqual({
      vigor: 8,
      tvg: 0,
      ap: 1,
      acp: 0,
    });

    const withTvg = adjustConstructState(
      getConstructState(item, DRAGONFLY_CONSTRUCT_SPEC),
      DRAGONFLY_CONSTRUCT_SPEC,
      'tvg',
      2
    );
    expect(withTvg.tvg).toBe(2);

    // Damage consumes TVG first before Vigor
    const afterHit = adjustConstructState(withTvg, DRAGONFLY_CONSTRUCT_SPEC, 'vigor', -3);
    expect(afterHit).toEqual({ vigor: 7, tvg: 0, ap: 1, acp: 0 });

    // Break Armour AP
    const brokenAp = adjustConstructState(afterHit, DRAGONFLY_CONSTRUCT_SPEC, 'ap', -1);
    expect(brokenAp.ap).toBe(0);

    // Granting ACP via Echo ability and spending back down
    const grantedAcp = adjustConstructState(brokenAp, DRAGONFLY_CONSTRUCT_SPEC, 'acp', 2);
    expect(grantedAcp.acp).toBe(2);
    const spentAcp = adjustConstructState(grantedAcp, DRAGONFLY_CONSTRUCT_SPEC, 'acp', -5);
    expect(spentAcp.acp).toBe(0);
  });

  it('migrates legacy constructState missing acp field with full Armour AP and 0 ACP', () => {
    const legacyItem = buildConstructInventoryItem(DRAGONFLY_CONSTRUCT_SPEC, {
      id: 'df-legacy',
      constructState: { vigor: 6, tvg: 1, ap: 0 } as unknown as {
        vigor: number;
        tvg: number;
        ap: number;
        acp: number;
      },
    });
    expect(getConstructState(legacyItem, DRAGONFLY_CONSTRUCT_SPEC)).toEqual({
      vigor: 6,
      tvg: 1,
      ap: 1,
      acp: 0,
    });
  });

  it('discovers equipped constructs and updates per-instance vitals on CharacterData', () => {
    const dfItem = buildConstructInventoryItem(DRAGONFLY_CONSTRUCT_SPEC, { id: 'construct-item-1' });
    const data = defaultCharacterData();
    data.items = [dfItem];
    data.equipment.extra = ['construct-item-1'];

    const char: Character = {
      id: 'char-123',
      user_id: 'user-1',
      name: 'Kael',
      data,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    };

    const equipped = getEquippedConstructs(char);
    expect(equipped).toHaveLength(1);
    expect(equipped[0].entityId).toBe(buildConstructEntityId('char-123', 'construct-item-1'));
    expect(equipped[0].state).toEqual({ vigor: 8, tvg: 0, ap: 1, acp: 0 });

    expect(parseConstructEntityId(equipped[0].entityId)).toEqual({
      ownerCharId: 'char-123',
      itemId: 'construct-item-1',
    });

    const acpGranted = updateCharacterConstructVital(char.data, 'construct-item-1', 'acp', 1);
    expect(acpGranted?.nextState.acp).toBe(1);
    expect(acpGranted?.nextItems[0].constructState?.acp).toBe(1);

    const damaged = updateCharacterConstructVital(
      { ...char.data, items: acpGranted!.nextItems },
      'construct-item-1',
      'vigor',
      -2
    );
    expect(damaged?.nextState).toEqual({ vigor: 6, tvg: 0, ap: 1, acp: 1 });
  });
});
