import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../supabase', () => ({ supabase: {} }));

let normalizeCharacter: typeof import('./characterSync')['normalizeCharacter'];
let isTextInputPatch: typeof import('./characterSync')['isTextInputPatch'];
let safeCharacterData: typeof import('./characterSync')['safeCharacterData'];
let defaultCharacterData: typeof import('../defaults')['defaultCharacterData'];

beforeAll(async () => {
  ({ normalizeCharacter, isTextInputPatch, safeCharacterData } = await import('./characterSync'));
  ({ defaultCharacterData } = await import('../defaults'));
});

describe('character synchronization helpers', () => {
  it('migrates legacy Vigor overflow into separate Temporary Vigor', () => {
    const data = defaultCharacterData();
    data.trackers.vigor = 7;
    delete (data.trackers as Partial<typeof data.trackers>).tvg;

    const normalized = safeCharacterData(data);

    expect(normalized.trackers.vigor).toBe(5);
    expect(normalized.trackers.tvg).toBe(2);
  });

  it('preserves Vigor below its limit when Temporary Vigor is present', () => {
    const data = defaultCharacterData();
    data.trackers.vigor = 3;
    data.trackers.tvg = 2;

    const normalized = safeCharacterData(data);

    expect(normalized.trackers.vigor).toBe(3);
    expect(normalized.trackers.tvg).toBe(2);
  });

  it('normalizes legacy notes into a journal entry', () => {
    const data = defaultCharacterData();
    data.notes = 'Remember the gate.';

    const normalized = normalizeCharacter({
      id: 'char-1',
      user_id: 'user-1',
      name: 'Test',
      data,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    }, () => undefined);

    expect(normalized.data.journal).toHaveLength(1);
    expect(normalized.data.journal?.[0].content).toBe('Remember the gate.');
  });

  it('identifies text patches for delayed broadcasting', () => {
    const data = defaultCharacterData();
    expect(isTextInputPatch({ notes: 'new note' }, data)).toBe(true);
    expect(isTextInputPatch({ trackers: { ...data.trackers, vigor: 4 } }, data)).toBe(false);
  });

  it('migrates string abilities to equipped ability objects', () => {
    const data = defaultCharacterData();
    data.abilities = ['Dodge' as never];

    const normalized = normalizeCharacter({
      id: 'char-1',
      user_id: 'user-1',
      name: 'Test',
      data,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    }, () => undefined);

    expect(normalized.data.abilities).toEqual([{ name: 'Dodge', equipped: true }]);
  });
});
