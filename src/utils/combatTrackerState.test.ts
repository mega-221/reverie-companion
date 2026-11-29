import { describe, expect, it } from 'vitest';
import { normalizeCombatEncounter } from './combatTrackerState';

describe('normalizeCombatEncounter', () => {
  it('migrates legacy spent flags into action resource counters', () => {
    const encounter = normalizeCombatEncounter({
      active: true,
      round: 15,
      combatants: [
        {
          id: 'legacy',
          moveUsed: true,
          reactionUsed: false,
          acpRemaining: 2,
        },
      ],
    });

    expect(encounter.round).toBe(15);
    expect(encounter.combatants[0]).toMatchObject({
      acpMax: 3,
      acpRemaining: 2,
      reactionMax: 1,
      reactionsRemaining: 1,
      moveActionsMax: 1,
      moveActionsRemaining: 0,
    });
    expect(encounter.combatants[0]).not.toHaveProperty('moveUsed');
    expect(encounter.combatants[0]).not.toHaveProperty('reactionUsed');
  });

  it('preserves custom NPC action capacities and clamps their remaining amounts', () => {
    const encounter = normalizeCombatEncounter({
      combatants: [
        {
          id: 'custom',
          acpMax: 5,
          acpRemaining: 8,
          reactionMax: 2,
          reactionsRemaining: -1,
          moveActionsMax: 3,
          moveActionsRemaining: 2,
        },
      ],
    });

    expect(encounter.combatants[0]).toMatchObject({
      acpMax: 5,
      acpRemaining: 5,
      reactionMax: 2,
      reactionsRemaining: 0,
      moveActionsMax: 3,
      moveActionsRemaining: 2,
    });
  });
});
