import type { Combatant, CombatEncounterState, CombatLogEntry } from '../types';

export function createInitialCombatEncounter(): CombatEncounterState {
  return {
    id: `combat-${Date.now()}`,
    active: false,
    round: 1,
    activeSide: 'ally',
    activeCombatantId: null,
    combatants: [],
    logs: [],
    updatedAt: new Date().toISOString(),
  };
}

export function getCombatStorageKey(partyId: string): string {
  return `reverie_party_combat_v1_${partyId}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readResourceCount(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(12, Math.trunc(parsed))) : fallback;
}

export function normalizeCombatEncounter(value: unknown): CombatEncounterState {
  const initial = createInitialCombatEncounter();
  if (!isRecord(value)) return initial;

  const combatants: Combatant[] = Array.isArray(value.combatants)
    ? value.combatants.filter(isRecord).map((combatant) => {
        const acpMax = readResourceCount(combatant.acpMax, 3);
        const reactionMax = readResourceCount(combatant.reactionMax, 1);
        const moveActionsMax = readResourceCount(combatant.moveActionsMax, 1);
        const legacyMoveUsed = combatant.moveUsed === true;
        const legacyReactionUsed = combatant.reactionUsed === true;
        const rest = { ...combatant };
        delete rest.moveUsed;
        delete rest.reactionUsed;

        return {
          ...rest,
          acpMax,
          acpRemaining: Math.min(acpMax, readResourceCount(combatant.acpRemaining, acpMax)),
          reactionMax,
          reactionsRemaining: Math.min(
            reactionMax,
            readResourceCount(combatant.reactionsRemaining, legacyReactionUsed ? 0 : reactionMax)
          ),
          moveActionsMax,
          moveActionsRemaining: Math.min(
            moveActionsMax,
            readResourceCount(combatant.moveActionsRemaining, legacyMoveUsed ? 0 : moveActionsMax)
          ),
        } as unknown as Combatant;
      })
    : [];

  return {
    id: typeof value.id === 'string' ? value.id : initial.id,
    active: value.active === true,
    round: Number.isFinite(Number(value.round))
      ? Math.max(1, Math.trunc(Number(value.round)))
      : initial.round,
    activeSide: value.activeSide === 'enemy' ? 'enemy' : 'ally',
    activeCombatantId: typeof value.activeCombatantId === 'string' ? value.activeCombatantId : null,
    combatants,
    logs: Array.isArray(value.logs) ? value.logs as CombatLogEntry[] : [],
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : initial.updatedAt,
  };
}
