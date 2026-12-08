import type { Character, CustomNpc } from '../types';

export type VitalsBarPosition = 'bottom' | 'top';
export type VitalsPositionMode = 'default' | 'override';
export type TokenEntityKind = 'character' | 'npc' | 'construct';

export type TokenCharacterLink = {
  characterId: string;
  characterName: string;
  entityKind: TokenEntityKind;
  ownerCharacterId?: string;
  constructItemId?: string;
  partyId?: string;
  showVitals: boolean;
  showAp: boolean;
  position: VitalsBarPosition;
  positionMode?: VitalsPositionMode;
  updatedAt: string;
};

export type VitalKind = 'vigor' | 'strain' | 'dp' | 'ap';

export type CombatTokenOutline = 'none' | 'active' | 'pending';

export type VitalBarAttachmentPart =
  | 'backdrop'
  | 'unfilled'
  | 'fill'
  | 'label'
  | 'value'
  | 'ap_badge'
  | 'ap_text'
  | 'combat_outline';

export type VitalBarAttachmentSlot =
  | 'backdrop'
  | 'unfilled'
  | 'fill_primary'
  | 'fill_secondary'
  | 'value'
  | 'ap_badge'
  | 'ap_text'
  | 'combat_outline';

export type VitalBarAttachmentMeta = {
  tokenId: string;
  part: VitalBarAttachmentPart;
  slot?: VitalBarAttachmentSlot;
  vitalKey?: VitalKind;
  fillColor?: string;
  signature?: string;
};

export type ObrVitalsSnapshot = {
  characterId: string;
  entityKind: TokenEntityKind;
  name: string;
  vigor: number;
  tvg: number;
  vigorMax: number;
  strain: number;
  strainMax: number;
  dp: number;
  dpMax: number;
  ap: number;
  apMax: number;
  updatedAt: string;
};

export type AssignableEntityEntry = {
  id: string;
  entityKind: TokenEntityKind;
  name: string;
  subtitle: string;
  badge: string;
  partyId?: string;
  canEdit: boolean;
  ownerCharacterId?: string;
  constructItemId?: string;
  character?: Character;
  npc?: CustomNpc;
};

export type LinkedTokenInfo = {
  tokenId: string;
  tokenName: string;
  tokenImageUrl?: string;
  link: TokenCharacterLink;
};
