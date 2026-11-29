import { describe, expect, it } from 'vitest';
import { defaultCharacterData } from '../defaults';
import type { Character, CompendiumEntry } from '../types';
import {
  createCharacterSheetExport,
  findMissingCompendiumReferences,
  parseCharacterSheetExport,
} from './characterSheetTransfer';

function createCharacter(): Character {
  return {
    id: 'database-id',
    user_id: 'owner-id',
    name: 'Mira',
    data: defaultCharacterData(),
    allowed_editors: [{ user_id: 'editor-id', username: 'Editor', email: 'editor@example.test' }],
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
}

describe('character sheet transfer', () => {
  it('exports character data without database identity or editor permissions', () => {
    const character = createCharacter();
    character.data.allowedEditors = [
      { user_id: 'editor-id', username: 'Editor', email: 'editor@example.test' },
    ];

    const exported = createCharacterSheetExport(character, '2026-02-01T00:00:00.000Z');

    expect(exported).toMatchObject({
      format: 'reverie-character-sheet',
      version: 1,
      exportedAt: '2026-02-01T00:00:00.000Z',
      character: { name: 'Mira' },
    });
    expect(exported.character.data).not.toHaveProperty('allowedEditors');
    expect(exported).not.toHaveProperty('user_id');
    expect(exported).not.toHaveProperty('id');
  });

  it('parses a valid export while allowing the database to fill missing character fields', () => {
    const exported = createCharacterSheetExport(createCharacter());
    const partial = { ...exported, character: { ...exported.character, data: { notes: 'Imported note' } } };

    expect(parseCharacterSheetExport(JSON.stringify(partial))).toEqual({
      name: 'Mira',
      data: { notes: 'Imported note' },
    });
  });

  it('rejects invalid JSON, unrelated files, unsupported versions, and malformed character data', () => {
    expect(() => parseCharacterSheetExport('{')).toThrow('not valid JSON');
    expect(() => parseCharacterSheetExport('{}')).toThrow('not a Reverie character sheet export');

    const exported = createCharacterSheetExport(createCharacter());
    expect(() => parseCharacterSheetExport(JSON.stringify({ ...exported, version: 2 })))
      .toThrow('Unsupported character sheet export version');
    expect(() => parseCharacterSheetExport(JSON.stringify({
      ...exported,
      character: { ...exported.character, data: { identity: 'invalid' } },
    }))).toThrow('missing valid character data');
    expect(() => parseCharacterSheetExport(JSON.stringify({
      ...exported,
      character: { ...exported.character, data: {} },
    }))).toThrow('missing valid character data');
  });

  it('reports unresolved compendium-backed selections once and in stable order', () => {
    const data = defaultCharacterData();
    data.identity.origin = 'Missing Origin';
    data.identity.className = 'Known Class';
    data.abilities = [{ name: 'Missing Ability', equipped: true }];
    data.disciplines = ['Missing Discipline', 'Missing Ability'];

    const knownEntry: CompendiumEntry = { id: 'class-1', type: 'class', name: 'Known Class', data: {} };

    expect(findMissingCompendiumReferences(
      data,
      (name) => name === knownEntry.name ? knownEntry : undefined
    )).toEqual(['Missing Ability', 'Missing Discipline', 'Missing Origin']);
  });
});
