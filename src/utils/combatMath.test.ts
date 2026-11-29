import { describe, expect, it } from 'vitest';
import type { Combatant } from '../types';
import { calculateCombatAttackModifiers, isOffTurnCombatAbility } from './combatMath';

describe('combat attack modifier totals', () => {
  it('allows only instant and reaction speeds outside the active actor turn', () => {
    expect(isOffTurnCombatAbility('|')).toBe(true);
    expect(isOffTurnCombatAbility('|/>')).toBe(true);
    expect(isOffTurnCombatAbility('<')).toBe(true);
    expect(isOffTurnCombatAbility('>')).toBe(false);
    expect(isOffTurnCombatAbility('>>')).toBe(false);
  });

  it('combines accuracy, damage, ranged, status, armour, and custom modifiers', () => {
    const attacker: Pick<Combatant, 'acc' | 'armourPenalty' | 'statuses'> = {
      acc: 4,
      armourPenalty: 1,
      statuses: [
        { key: 'stun', stacks: 2 },
        { key: 'blind', stacks: 1 },
        { key: 'feeble', stacks: 1 },
      ],
    };

    const modifiers = calculateCombatAttackModifiers({
      attacker,
      ability: { acc: '-2', dmg: '+3' },
      isRanged: true,
      flankingExtraEnemies: 2,
      rangedModifier: -3,
      extraAcc: 1.9,
      extraDmg: 2.8,
    });

    expect(modifiers.totalAccMod).toBe(-9);
    expect(modifiers.totalDmgMod).toBe(4);
    expect(modifiers.statusPenalty).toBe(10);
    expect(modifiers.extraAcc).toBe(1);
    expect(modifiers.extraDmg).toBe(2);
  });

  it('does not apply the blind penalty to non-ranged attacks', () => {
    const modifiers = calculateCombatAttackModifiers({
      attacker: {
        acc: 1,
        armourPenalty: 0,
        statuses: [{ key: 'blind' }],
      },
      ability: null,
    });

    expect(modifiers.totalAccMod).toBe(1);
  });
});
