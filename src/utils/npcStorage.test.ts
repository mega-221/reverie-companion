import { describe, expect, it } from 'vitest';
import {
  createBlankNpc,
  createPartyNpc,
  getNumberedNpcInstanceName,
  mergeNpcLists,
  normalizeNpc,
  parseNpcImportJson,
  reconcileCloudAndLocalNpcs,
  toAccountNpcTemplate,
} from './npcStorage';

describe('normalizeNpc', () => {
  it('fills missing values with safe defaults', () => {
    const npc = normalizeNpc({
      name: '',
      folder: '  Skirmishers  ',
      stats: { vigorMax: -4 } as never,
      attributes: { grt: Number.NaN } as never,
      abilities: null as never,
    });

    expect(npc.name).toBe('Unnamed Creature');
    expect(npc.folder).toBe('Skirmishers');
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

describe('account template vs party NPC instance separation', () => {
  it('strips partyId and live trackers while preserving folder on account template', () => {
    const instance = createPartyNpc('party-42', {
      id: 'tpl-1',
      name: 'Ash Warden',
      folder: 'Bosses',
      stats: {
        vigorMax: 12,
        strainMax: 8,
        dpMax: 2,
        apMax: 3,
        eva: 12,
        acc: 2,
        mov: 4,
        acpMax: 3,
        reactionMax: 1,
        moveActionsMax: 1,
        resists: '',
        armourName: '',
      },
    });
    expect(instance.partyId).toBe('party-42');
    expect(instance.templateId).toBe('tpl-1');
    expect(instance.trackers).toMatchObject({ vigor: 12, tvg: 0, strain: 0, dp: 2, ap: 3 });

    const accountTemplate = toAccountNpcTemplate(instance);
    expect(accountTemplate.partyId).toBeUndefined();
    expect(accountTemplate.trackers).toBeUndefined();
    expect(accountTemplate.folder).toBe('Bosses');
    expect(accountTemplate.stats.vigorMax).toBe(12);
  });

  it('assigns defaultInstanceFolder when instancing an account template into party NPCs', () => {
    const tpl = normalizeNpc({
      id: 'tpl-goblin',
      name: 'Goblin Raider',
      folder: 'Humanoids',
      defaultInstanceFolder: '  Enemies ',
    });
    expect(tpl.defaultInstanceFolder).toBe('Enemies');

    const instanced = createPartyNpc('party-9', tpl);
    expect(instanced.folder).toBe('Enemies');
    expect(instanced.defaultInstanceFolder).toBeUndefined();
    expect(instanced.templateId).toBe('tpl-goblin');
  });
});

describe('reconcileCloudAndLocalNpcs', () => {
  it('drops locally cached items deleted remotely while keeping offline pending uploads', () => {
    const keptRemote = normalizeNpc({ id: 'remote-1', name: 'Raider', updatedAt: '2026-02-01T00:00:00.000Z' });
    const deletedRemotely = normalizeNpc({ id: 'stale-2', name: 'Deleted Goblin', updatedAt: '2026-01-01T00:00:00.000Z' });
    const createdOffline = normalizeNpc({ id: 'offline-3', name: 'Offline Hound', updatedAt: '2026-02-02T00:00:00.000Z' });

    const { merged, toUpload } = reconcileCloudAndLocalNpcs({
      local: [keptRemote, deletedRemotely, createdOffline],
      remote: [keptRemote],
      pendingUpsertIds: new Set(['offline-3']),
      pendingDeleteIds: new Set(),
      hadPriorCloudSync: true,
    });

    expect(merged.map((n) => n.id)).toEqual(['offline-3', 'remote-1']);
    expect(toUpload.map((n) => n.id)).toEqual(['offline-3']);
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

describe('getNumberedNpcInstanceName', () => {
  it('numbers instanced NPC names sequentially starting at 1', () => {
    expect(getNumberedNpcInstanceName('Goblin', [])).toBe('Goblin 1');
    expect(getNumberedNpcInstanceName('Goblin', ['Goblin 1'])).toBe('Goblin 2');
    expect(getNumberedNpcInstanceName('Goblin', ['goblin 1', 'Goblin 2'])).toBe('Goblin 3');
    expect(getNumberedNpcInstanceName('Goblin 1', ['Goblin 1', 'Goblin 2'])).toBe('Goblin 3');
    expect(getNumberedNpcInstanceName('Ash Warden', ['Ash Warden', 'Ash Warden 1'])).toBe('Ash Warden 2');
  });
});
