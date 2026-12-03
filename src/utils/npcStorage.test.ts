import { describe, expect, it } from 'vitest';
import { createBlankNpc, mergeNpcLists, normalizeNpc, parseNpcImportJson } from './npcStorage';

describe('normalizeNpc', () => {
  it('fills missing values with safe defaults', () => {
    const npc = normalizeNpc({
      name: '',
      stats: { vigorMax: -4 } as never,
      attributes: { grt: Number.NaN } as never,
      abilities: null as never,
    });

    expect(npc.name).toBe('Unnamed Creature');
    expect(npc.stats.vigorMax).toBe(1);
    expect(npc.attributes.grt).toBe(1);
    expect(npc.abilities).toEqual([]);
  });

  it('creates a complete blank NPC', () => {
    const npc = createBlankNpc();

    expect(npc.id).not.toBe('');
    expect(npc.name).toBe('New Creature');
    expect(npc.attributes).toEqual({ grt: 1, ref: 1, int: 1, psy: 1 });
    expect(npc.stats).toMatchObject({ acpMax: 3, reactionMax: 1, moveActionsMax: 1 });
  });

  it('normalizes NPC action resources to non-negative integer limits', () => {
    const npc = normalizeNpc({
      stats: { acpMax: 4.8, reactionMax: -1, moveActionsMax: 20 } as never,
    });

    expect(npc.stats).toMatchObject({ acpMax: 4, reactionMax: 0, moveActionsMax: 12 });
  });
});

describe('parseNpcImportJson', () => {
  it('parses single or array NPC JSON payloads and assigns fresh IDs', () => {
    const imported = parseNpcImportJson(JSON.stringify({ name: 'Ash Stalker', stats: { vigorMax: 12 } }));
    expect(imported).toHaveLength(1);
    expect(imported[0].name).toBe('Ash Stalker');
    expect(imported[0].stats.vigorMax).toBe(12);
  });

  it('throws descriptive errors for invalid JSON or non-NPC payloads', () => {
    expect(() => parseNpcImportJson('{not valid')).toThrow(/not valid JSON/i);
    expect(() => parseNpcImportJson('[]')).toThrow(/does not contain any NPC/i);
    expect(() => parseNpcImportJson(JSON.stringify({ foo: 'bar' }))).toThrow(/does not look like a Reverie NPC/i);
  });
});

describe('mergeNpcLists', () => {
  it('prefers the entry with the newer updatedAt timestamp', () => {
    const older = normalizeNpc({ id: 'npc-1', name: 'Old Name', updatedAt: '2026-01-01T00:00:00.000Z' });
    const newer = normalizeNpc({ id: 'npc-1', name: 'New Name', updatedAt: '2026-02-01T00:00:00.000Z' });
    const other = normalizeNpc({ id: 'npc-2', name: 'Second', updatedAt: '2026-01-15T00:00:00.000Z' });

    const merged = mergeNpcLists([older], [newer, other]);
    expect(merged).toHaveLength(2);
    expect(merged[0].name).toBe('New Name');
    expect(merged[1].name).toBe('Second');
  });
});
