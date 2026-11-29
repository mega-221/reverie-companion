import type { Character, CharacterData, CompendiumEntry } from '../types';

export const CHARACTER_SHEET_EXPORT_FORMAT = 'reverie-character-sheet';
export const CHARACTER_SHEET_EXPORT_VERSION = 1;

export type CharacterSheetExport = {
  format: typeof CHARACTER_SHEET_EXPORT_FORMAT;
  version: typeof CHARACTER_SHEET_EXPORT_VERSION;
  exportedAt: string;
  character: {
    name: string;
    data: Omit<CharacterData, 'allowedEditors'>;
  };
};

export type ImportedCharacterSheet = {
  name: string;
  data: Partial<CharacterData>;
};

type CompendiumLookup = (name: string) => CompendiumEntry | undefined;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isNumberRecord(value: unknown): boolean {
  return isRecord(value) && Object.values(value).every((item) => typeof item === 'number');
}

function isStringRecord(value: unknown): boolean {
  return isRecord(value) && Object.values(value).every((item) => typeof item === 'string');
}

function isRecordArray(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.every(isRecord);
}

function isNamedRecordArray(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.name === 'string');
}

function hasStringFields(record: Record<string, unknown>, fields: string[]): boolean {
  return fields.every((field) => typeof record[field] === 'string');
}

function isOptionalField(
  record: Record<string, unknown>,
  key: string,
  validator: (value: unknown) => boolean
): boolean {
  return !(key in record) || validator(record[key]);
}

function isValidCharacterData(value: unknown): value is Partial<CharacterData> {
  if (!isRecord(value)) return false;
  const knownFields = [
    'identity', 'progression', 'attributes', 'skills', 'specialSkills', 'convictions',
    'failings', 'aspects', 'abilities', 'disciplines', 'items', 'possessions',
    'equipment', 'bonus', 'trackers', 'notes', 'journal', 'relationships',
  ];
  if (!knownFields.some((field) => field in value)) return false;

  const identityValid = !('identity' in value) || (
    isRecord(value.identity) &&
    isOptionalField(value.identity, 'origin', (field) => typeof field === 'string') &&
    isOptionalField(value.identity, 'className', (field) => typeof field === 'string') &&
    isOptionalField(value.identity, 'path', (field) => typeof field === 'string') &&
    isOptionalField(value.identity, 'quote', (field) => typeof field === 'string') &&
    isOptionalField(value.identity, 'inspirations', isStringArray) &&
    isOptionalField(value.identity, 'originChoices', isStringRecord)
  );
  const progressionValid = !('progression' in value) || (
    isRecord(value.progression) &&
    isOptionalField(value.progression, 'tier', (field) => typeof field === 'number') &&
    isOptionalField(value.progression, 'level', (field) => typeof field === 'number') &&
    isOptionalField(value.progression, 'xp', (field) => typeof field === 'number') &&
    isOptionalField(value.progression, 'spendableXp', (field) => typeof field === 'number') &&
    isOptionalField(value.progression, 'advancements', (field) =>
      Array.isArray(field) && field.every((entry) =>
        isRecord(entry) &&
        typeof entry.id === 'string' &&
        typeof entry.tier === 'number' &&
        typeof entry.type === 'string'
      )
    )
  );
  const attributesValid = !('attributes' in value) || isNumberRecord(value.attributes);
  const skillsValid = !('skills' in value) || isNumberRecord(value.skills);
  const itemsValid = (field: unknown) =>
    Array.isArray(field) && field.every((item) =>
      typeof item === 'string' || (
        isRecord(item) &&
        typeof item.name === 'string' &&
        isOptionalField(item, 'id', (entry) => typeof entry === 'string') &&
        typeof item.qty === 'number'
      )
    );
  const abilitiesValid = (field: unknown) =>
    Array.isArray(field) && field.every((item) =>
      typeof item === 'string' ||
      (isRecord(item) && typeof item.name === 'string' && typeof item.equipped === 'boolean')
    );
  const aspectsValid = (field: unknown) =>
    Array.isArray(field) && field.every((item) =>
      typeof item === 'string' || (isRecord(item) && typeof item.name === 'string')
    );
  const equipmentValid = !('equipment' in value) || (
    isRecord(value.equipment) &&
    isOptionalField(value.equipment, 'mainHand', (field) => typeof field === 'string') &&
    isOptionalField(value.equipment, 'mainHandMode', (field) => typeof field === 'string') &&
    isOptionalField(value.equipment, 'offHand', (field) => typeof field === 'string') &&
    isOptionalField(value.equipment, 'armour', (field) => typeof field === 'string') &&
    isOptionalField(value.equipment, 'extra', isStringArray)
  );
  const trackersValid = !('trackers' in value) || (
    isRecord(value.trackers) &&
    ['vigor', 'strain', 'dp', 'ap', 'acc'].every((key) =>
      isOptionalField(value.trackers as Record<string, unknown>, key, (field) => typeof field === 'number')
    ) &&
    isOptionalField(value.trackers, 'injuries', (field) =>
      isRecordArray(field) && field.every((injury) =>
        isOptionalField(injury, 'name', (entry) => typeof entry === 'string') &&
        isOptionalField(injury, 'part', (entry) => typeof entry === 'string') &&
        isOptionalField(injury, 'affectedAttributes', (entry) =>
          typeof entry === 'string' || isStringArray(entry)
        ) &&
        isOptionalField(injury, 'severity', (entry) => typeof entry === 'number') &&
        isOptionalField(injury, 'weeksLeft', (entry) => typeof entry === 'number')
      )
    )
  );

  return identityValid &&
    progressionValid &&
    attributesValid &&
    skillsValid &&
    (!('specialSkills' in value) || (
      isNamedRecordArray(value.specialSkills) &&
      value.specialSkills.every((entry) =>
        isRecord(entry) &&
        typeof entry.rank === 'number' &&
        typeof entry.attribute === 'string'
      )
    )) &&
    (!('convictions' in value) || (
      isNamedRecordArray(value.convictions) &&
      value.convictions.every((entry) =>
        isRecord(entry) &&
        typeof entry.season === 'string' &&
        typeof entry.statement === 'string' &&
        typeof entry.rank === 'number'
      )
    )) &&
    (!('failings' in value) || (
      isNamedRecordArray(value.failings) &&
      value.failings.every((entry) =>
        isRecord(entry) &&
        typeof entry.statement === 'string' &&
        typeof entry.rank === 'number'
      )
    )) &&
    (!('aspects' in value) || aspectsValid(value.aspects)) &&
    (!('abilities' in value) || abilitiesValid(value.abilities)) &&
    (!('disciplines' in value) || isStringArray(value.disciplines)) &&
    (!('items' in value) || itemsValid(value.items)) &&
    (!('possessions' in value) || itemsValid(value.possessions)) &&
    equipmentValid &&
    (!('bonus' in value) || isNumberRecord(value.bonus)) &&
    trackersValid &&
    isOptionalField(value, 'notes', (field) => typeof field === 'string') &&
    isOptionalField(value, 'journal', (field) =>
      isRecordArray(field) && field.every((entry) =>
        hasStringFields(entry, ['id', 'date', 'title', 'content'])
      )
    ) &&
    isOptionalField(value, 'relationships', (field) =>
      isRecordArray(field) && field.every((entry) =>
        hasStringFields(entry, ['id', 'name', 'faction', 'role', 'description'])
      )
    ) &&
    isOptionalField(value, 'dynamicTheme', (field) => typeof field === 'boolean');
}

export function createCharacterSheetExport(
  character: Character,
  exportedAt = new Date().toISOString()
): CharacterSheetExport {
  const data = { ...character.data };
  delete data.allowedEditors;

  return {
    format: CHARACTER_SHEET_EXPORT_FORMAT,
    version: CHARACTER_SHEET_EXPORT_VERSION,
    exportedAt,
    character: {
      name: character.name?.trim() || 'Unnamed Character',
      data,
    },
  };
}

export function parseCharacterSheetExport(contents: string): ImportedCharacterSheet {
  let value: unknown;
  try {
    value = JSON.parse(contents);
  } catch (error) {
    const detail = error instanceof Error ? ` ${error.message}` : '';
    throw new Error(`The selected file is not valid JSON.${detail}`);
  }

  if (!isRecord(value) || value.format !== CHARACTER_SHEET_EXPORT_FORMAT) {
    throw new Error('This file is not a Reverie character sheet export.');
  }
  if (value.version !== CHARACTER_SHEET_EXPORT_VERSION) {
    throw new Error(`Unsupported character sheet export version: ${String(value.version)}.`);
  }
  if (
    typeof value.exportedAt !== 'string' ||
    Number.isNaN(Date.parse(value.exportedAt)) ||
    !isRecord(value.character) ||
    typeof value.character.name !== 'string' ||
    !value.character.name.trim() ||
    !isValidCharacterData(value.character.data)
  ) {
    throw new Error('The character sheet export is missing valid character data.');
  }

  return {
    name: value.character.name.trim(),
    data: value.character.data,
  };
}

export function findMissingCompendiumReferences(
  data: CharacterData,
  getEntryByName: CompendiumLookup
): string[] {
  const names = [
    data.identity.origin,
    data.identity.className,
    data.identity.path,
    ...data.specialSkills.map((entry) => entry.name),
    ...data.convictions.map((entry) => entry.name),
    ...data.failings.map((entry) => entry.name),
    ...(data.aspects || []).map((entry) => entry.name),
    ...data.abilities.map((entry) => entry.name),
    ...data.disciplines,
  ];

  return [...new Set(names.filter((name) => name.trim() && !getEntryByName(name)))].sort();
}
