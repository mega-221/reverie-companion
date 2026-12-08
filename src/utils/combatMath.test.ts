import { describe, expect, it } from 'vitest';
import type { Character, Combatant } from '../types';
import { defaultCharacterData } from '../defaults';
import {
  DEFAULT_BASIC_COMBAT_ABILITIES,
  buildCombatantFromCharacter,
  buildCombatantFromConstruct,
  buildCombatantFromNpc,
  calculateCombatAttackModifiers,
  doesConstructHaveOwnerInEncounter,
  getBasicCombatAbilities,
  isCombatantActiveInTurn,
  isOffTurnCombatAbility,
} from './combatMath';
import {
  DRAGONFLY_CONSTRUCT_SPEC,
  buildConstructInventoryItem,
  getEquippedConstructs,
} from './constructs';
import { createBlankNpc, createPartyNpc } from './npcStorage';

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

describe('NPC basic abilities', () => {
  it('populates every NPC combatant with all 7 Basic abilities instead of a generic Strike/Standard Attack', () => {
    const npc = createBlankNpc();
    const combatant = buildCombatantFromNpc(npc, 'enemy');
    const basicNames = combatant.abilities
      .filter((ab) => ab.sourceKind === 'basic')
      .map((ab) => ab.name);

    expect(getBasicCombatAbilities()).toHaveLength(DEFAULT_BASIC_COMBAT_ABILITIES.length);
    expect(basicNames).toEqual([
      'Cautious Attack',
      'Reckless Attack',
      'Dodge',
      'Brace',
      'Reload/Switch',
      'Interact/Consumable',
      'Dash',
    ]);
    expect(basicNames).not.toContain('Strike');
    expect(basicNames).not.toContain('Standard Attack');
  });

  it('links sourceNpcId only for persistent Party NPC Storage instances and omits it for personal templates', () => {
    const personalTemplate = { ...createBlankNpc(), id: 'tpl-1', name: 'Goblin Scout' };
    const quickCombatant = buildCombatantFromNpc(personalTemplate, 'enemy');
    expect(quickCombatant.sourceNpcId).toBeUndefined();

    const partyNpc = createPartyNpc('party-1', { name: 'Sir Garrick' });
    const linkedCombatant = buildCombatantFromNpc(partyNpc, 'ally');
    expect(linkedCombatant.sourceNpcId).toBe(partyNpc.id);
  });
});

describe('Construct combat integration', () => {
  it('builds Dragonfly Construct with AP 1/1, ACP 0/3, Range C, Flamethrower attack, and activates during owner turn', () => {
    const data = defaultCharacterData();
    const dfItem = buildConstructInventoryItem(DRAGONFLY_CONSTRUCT_SPEC, { id: 'df-combat-1' });
    data.items = [dfItem];
    data.equipment.extra = ['df-combat-1'];

    const owner: Character = {
      id: 'owner-1',
      user_id: 'user-1',
      name: 'Lyra',
      data,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    const equipped = getEquippedConstructs(owner);
    expect(equipped).toHaveLength(1);

    const pcCombatant = buildCombatantFromCharacter(
      owner,
      'ally',
      () => undefined,
      () => []
    );
    const constructCombatant = buildCombatantFromConstruct(owner, equipped[0], 'ally', () => []);

    expect(constructCombatant.kind).toBe('construct');
    expect(constructCombatant.sourceCharacterId).toBeUndefined();
    expect(constructCombatant.ownerCharacterId).toBe('owner-1');
    expect(constructCombatant.constructItemId).toBe('df-combat-1');
    expect(constructCombatant.ap).toBe(1);
    expect(constructCombatant.apMax).toBe(1);
    expect(constructCombatant.acpRemaining).toBe(0);
    expect(constructCombatant.acpMax).toBe(3);
    expect(constructCombatant.range).toBe('C');
    expect(constructCombatant.eva).toBe(12);
    expect(constructCombatant.mov).toBe(4);

    const flamethrower = constructCombatant.abilities.find((a) => a.name === 'Flamethrower');
    expect(flamethrower).toBeDefined();
    expect(flamethrower?.sourceKind).toBe('construct');
    expect(flamethrower?.type).toBe('attack');
    expect(flamethrower?.range).toBe('C');

    const combatants = [pcCombatant, constructCombatant];
    expect(doesConstructHaveOwnerInEncounter(combatants, constructCombatant)).toBe(true);
    expect(isCombatantActiveInTurn({ activeCombatantId: null, combatants }, constructCombatant)).toBe(false);
    expect(isCombatantActiveInTurn({ activeCombatantId: pcCombatant.id, combatants }, constructCombatant)).toBe(true);
  });
});
