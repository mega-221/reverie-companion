import OBR, {
  Command,
  buildPath,
  buildText,
  type Image,
  type Item,
  type Path,
  type PathCommand,
  type Text as ObrTextItem,
} from '@owlbear-rodeo/sdk';
import { getStoredThemeId, getThemeById, type ThemeColors } from '../theme/themes';
import { TOKEN_LINK_META_KEY, VITAL_BAR_META_KEY } from './constants';
import type {
  CombatTokenOutline,
  ObrVitalsSnapshot,
  TokenCharacterLink,
  VitalBarAttachmentMeta,
  VitalsBarPosition,
  VitalsPositionMode,
} from './types';
import {
  OBR_CANVAS_VALUE_FONT,
  TVG_SEGMENT_HEX,
  UNFILLED_SEGMENT_HEX,
  computeVitalsSignature,
  formatApCornerCounter,
  formatCanvasVitalsForToken,
} from './vitalsFormatter';

type ParsedCanvasColor = {
  hex: string;
  alpha: number;
};

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function byteToHex(n: number): string {
  return clampByte(n).toString(16).padStart(2, '0');
}

export function parseCssColorForCanvas(
  raw: string | undefined,
  fallbackHex = '#1d1f25',
  fallbackAlpha = 0.94
): ParsedCanvasColor {
  if (!raw || typeof raw !== 'string') {
    return { hex: fallbackHex, alpha: fallbackAlpha };
  }
  const s = raw.trim();
  if (s.startsWith('#')) {
    const body = s.slice(1);
    if (body.length === 3) {
      const hex = `#${body[0]}${body[0]}${body[1]}${body[1]}${body[2]}${body[2]}`;
      return { hex, alpha: 1 };
    }
    if (body.length === 6) {
      return { hex: `#${body}`, alpha: 1 };
    }
    if (body.length === 8) {
      const a = Number.parseInt(body.slice(6, 8), 16) / 255;
      return { hex: `#${body.slice(0, 6)}`, alpha: Number.isFinite(a) ? a : fallbackAlpha };
    }
  }
  const rgbMatch = s.match(
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i
  );
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    const a = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1;
    return {
      hex: `#${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`,
      alpha: Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : fallbackAlpha,
    };
  }
  return { hex: fallbackHex, alpha: fallbackAlpha };
}

function pushRectCommands(
  commands: PathCommand[],
  x: number,
  y: number,
  width: number,
  height: number
): void {
  if (width <= 0 || height <= 0) return;
  commands.push(
    [Command.MOVE, x, y],
    [Command.LINE, x + width, y],
    [Command.LINE, x + width, y + height],
    [Command.LINE, x, y + height],
    [Command.CLOSE]
  );
}

const CORNER_ARC_STEPS = 5;

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

function pushArcCornerCommands(
  commands: PathCommand[],
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number
): void {
  for (let step = 1; step <= CORNER_ARC_STEPS; step++) {
    const theta = startAngle + ((endAngle - startAngle) * step) / CORNER_ARC_STEPS;
    commands.push([
      Command.LINE,
      roundCoord(cx + Math.cos(theta) * r),
      roundCoord(cy + Math.sin(theta) * r),
    ]);
  }
}

export function pushRoundedRectCommands(
  commands: PathCommand[],
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  if (width <= 0 || height <= 0) return;
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  if (r <= 0.05) {
    pushRectCommands(commands, x, y, width, height);
    return;
  }

  // Approximate each quarter-circle corner using pure Command.LINE segments so
  // Owlbear Rodeo's path validator & renderer always accept the geometry cleanly.
  commands.push([Command.MOVE, roundCoord(x + r), roundCoord(y)]);
  commands.push([Command.LINE, roundCoord(x + width - r), roundCoord(y)]);
  pushArcCornerCommands(commands, x + width - r, y + r, r, -Math.PI / 2, 0);
  commands.push([Command.LINE, roundCoord(x + width), roundCoord(y + height - r)]);
  pushArcCornerCommands(commands, x + width - r, y + height - r, r, 0, Math.PI / 2);
  commands.push([Command.LINE, roundCoord(x + r), roundCoord(y + height)]);
  pushArcCornerCommands(commands, x + r, y + height - r, r, Math.PI / 2, Math.PI);
  commands.push([Command.LINE, roundCoord(x), roundCoord(y + r)]);
  pushArcCornerCommands(commands, x + r, y + r, r, Math.PI, (3 * Math.PI) / 2);
  commands.push([Command.CLOSE]);
}

export function resolveEffectiveVitalsPosition(
  link: Pick<TokenCharacterLink, 'position' | 'positionMode'>,
  universalPosition: VitalsBarPosition = 'bottom'
): VitalsBarPosition {
  return link.positionMode === 'override' ? link.position : universalPosition;
}

export function readTokenLink(item: Item): TokenCharacterLink | null {
  const raw = item.metadata?.[TOKEN_LINK_META_KEY];
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<TokenCharacterLink>;
  if (typeof candidate.characterId !== 'string' || !candidate.characterId) return null;

  const hasExplicitMode =
    candidate.positionMode === 'default' || candidate.positionMode === 'override';
  const position: VitalsBarPosition = candidate.position === 'top' ? 'top' : 'bottom';
  const positionMode: VitalsPositionMode = hasExplicitMode
    ? candidate.positionMode!
    : position === 'top'
      ? 'override'
      : 'default';

  return {
    characterId: candidate.characterId,
    characterName: typeof candidate.characterName === 'string' ? candidate.characterName : 'Character',
    entityKind:
      candidate.entityKind === 'npc'
        ? 'npc'
        : candidate.entityKind === 'construct'
          ? 'construct'
          : 'character',
    ownerCharacterId:
      typeof candidate.ownerCharacterId === 'string' ? candidate.ownerCharacterId : undefined,
    constructItemId:
      typeof candidate.constructItemId === 'string' ? candidate.constructItemId : undefined,
    partyId: typeof candidate.partyId === 'string' ? candidate.partyId : undefined,
    showVitals: candidate.showVitals !== false,
    showAp: Boolean(candidate.showAp),
    position,
    positionMode,
    updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : '',
  };
}

export function readVitalBarMeta(item: Item): VitalBarAttachmentMeta | null {
  const raw = item.metadata?.[VITAL_BAR_META_KEY];
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<VitalBarAttachmentMeta>;
  if (typeof candidate.tokenId !== 'string' || !candidate.tokenId) return null;
  if (!candidate.part) return null;
  return candidate as VitalBarAttachmentMeta;
}

function buildCanvasTextAttachment(params: {
  token: Image;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  fontFamily: string;
  fontSize: number;
  fillColor: string;
  align: 'LEFT' | 'CENTER' | 'RIGHT';
  zIndex: number;
  visible?: boolean;
  meta: VitalBarAttachmentMeta;
}): Item {
  return buildText()
    .name(`Reverie Vital Text (${params.text})`)
    .position({ x: params.x, y: params.y })
    .width(params.width)
    .height(params.height)
    .textType('PLAIN')
    .plainText(params.text)
    .fontFamily(params.fontFamily)
    .fontSize(params.fontSize)
    .fontWeight(700)
    .lineHeight(1)
    .padding(0)
    .textAlign(params.align)
    .textAlignVertical('MIDDLE')
    .fillColor(params.fillColor)
    .fillOpacity(1)
    .strokeOpacity(0)
    .strokeWidth(0)
    .layer('ATTACHMENT')
    .attachedTo(params.token.id)
    .disableAttachmentBehavior(['ROTATION', 'SCALE'])
    .locked(true)
    .disableHit(true)
    .visible(params.visible ?? params.token.visible)
    .zIndex(params.zIndex)
    .metadata({ [VITAL_BAR_META_KEY]: params.meta })
    .build();
}

function getAttachmentRoleKey(item: Item): string | null {
  const meta = readVitalBarMeta(item);
  if (!meta) return null;
  if (meta.slot) {
    return `${item.type}|${meta.slot}|${meta.vitalKey || ''}`;
  }
  return `${item.type}|${meta.part}|${meta.vitalKey || ''}|${meta.fillColor || ''}`;
}

function applyDesiredPropsToExistingItem(existing: Item, desired: Item): void {
  existing.position = desired.position;
  existing.rotation = desired.rotation;
  existing.scale = desired.scale;
  existing.visible = desired.visible;
  existing.zIndex = desired.zIndex;
  existing.locked = desired.locked;
  existing.disableHit = desired.disableHit;
  existing.disableAttachmentBehavior = desired.disableAttachmentBehavior;
  existing.metadata = desired.metadata;

  if (existing.type === 'PATH' && desired.type === 'PATH') {
    const ep = existing as Path;
    const dp = desired as Path;
    ep.commands = dp.commands;
    ep.style = dp.style;
  } else if (existing.type === 'TEXT' && desired.type === 'TEXT') {
    const et = existing as ObrTextItem;
    const dt = desired as ObrTextItem;
    et.text = dt.text;
  }
}

let syncInFlight = false;
let pendingSyncArgs: {
  vitalsByCharId: Map<string, ObrVitalsSnapshot>;
  force?: boolean;
  themeColors?: ThemeColors;
  universalPosition?: VitalsBarPosition;
  combatOutlineByEntityId?: Map<string, CombatTokenOutline>;
} | null = null;

export async function syncCanvasTokenVitals(
  vitalsByCharId: Map<string, ObrVitalsSnapshot>,
  force = false,
  themeColors?: ThemeColors,
  universalPosition: VitalsBarPosition = 'bottom',
  combatOutlineByEntityId: Map<string, CombatTokenOutline> = new Map()
): Promise<void> {
  if (!OBR.isAvailable || !OBR.isReady) return;

  if (syncInFlight) {
    pendingSyncArgs = {
      vitalsByCharId,
      force: force || pendingSyncArgs?.force,
      themeColors: themeColors ?? pendingSyncArgs?.themeColors,
      universalPosition: universalPosition ?? pendingSyncArgs?.universalPosition,
      combatOutlineByEntityId:
        combatOutlineByEntityId ?? pendingSyncArgs?.combatOutlineByEntityId,
    };
    return;
  }

  syncInFlight = true;
  try {
    const isSceneReady = await OBR.scene.isReady();
    if (!isSceneReady) return;

    const resolvedColors = themeColors ?? getThemeById(getStoredThemeId()).colors;
    const themeKey = `${resolvedColors.surface}|${resolvedColors.border}|${resolvedColors.surfaceInset}`;

    const [items, gridDpi] = await Promise.all([
      OBR.scene.items.getItems(),
      OBR.scene.grid.getDpi(),
    ]);

    const tokenById = new Map<string, Image>();
    const existingAttachmentsByToken = new Map<string, Item[]>();

    for (const item of items) {
      const barMeta = readVitalBarMeta(item);
      if (barMeta) {
        const list = existingAttachmentsByToken.get(barMeta.tokenId) || [];
        list.push(item);
        existingAttachmentsByToken.set(barMeta.tokenId, list);
        continue;
      }
      if (item.type === 'IMAGE') {
        tokenById.set(item.id, item as Image);
      }
    }

    const updatesByItemId = new Map<string, Item>();
    const idsToDelete: string[] = [];
    const itemsToAdd: Item[] = [];

    const activeTokens: {
      token: Image;
      link: TokenCharacterLink;
      snapshot: ObrVitalsSnapshot | undefined;
      combatOutline: CombatTokenOutline;
    }[] = [];

    for (const token of tokenById.values()) {
      const link = readTokenLink(token);
      if (!link) continue;
      const snapshot = vitalsByCharId.get(link.characterId);
      const combatOutline = combatOutlineByEntityId.get(link.characterId) ?? 'none';
      const needsBars = link.showVitals && Boolean(snapshot);
      if (needsBars || combatOutline !== 'none') {
        activeTokens.push({ token, link, snapshot, combatOutline });
      }
    }

    const activeTokenIds = new Set(activeTokens.map((entry) => entry.token.id));

    // 1. Clean up orphaned vital/outline attachments (deleted tokens, unlinked tokens, or hidden with no outline)
    for (const [tokenId, attachments] of existingAttachmentsByToken.entries()) {
      if (!activeTokenIds.has(tokenId)) {
        for (const att of attachments) {
          idsToDelete.push(att.id);
        }
      }
    }

    // Fetch all needed token bounds in parallel
    const boundsList = await Promise.all(
      activeTokens.map((entry) => OBR.scene.items.getItemBounds([entry.token.id]))
    );

    // 2. Build / refresh per-bar encapsulated cards + fixed-slot segments + combat turn outlines
    activeTokens.forEach(({ token, link, snapshot, combatOutline }, idx) => {
      const bounds = boundsList[idx];
      const boundsKey = `${Math.round(bounds.width)}x${Math.round(bounds.height)}@${gridDpi}`;
      const effectivePosition = resolveEffectiveVitalsPosition(link, universalPosition);
      const signature = computeVitalsSignature(
        snapshot,
        link,
        boundsKey,
        themeKey,
        effectivePosition,
        combatOutline
      );

      const existing = existingAttachmentsByToken.get(token.id) || [];
      const existingSigItem = existing.find((att) => Boolean(readVitalBarMeta(att)?.signature));
      const existingSig = existingSigItem ? readVitalBarMeta(existingSigItem)?.signature : undefined;

      if (!force && existing.length > 0 && existingSig === signature) {
        return;
      }

      const desiredItems = buildTokenVitalItems(
        token,
        link,
        snapshot,
        bounds,
        gridDpi,
        signature,
        resolvedColors,
        universalPosition,
        combatOutline
      );

      // Zero-flicker deterministic slot matching: fixed slots update in place without add/delete churn
      const remainingExistingByRole = new Map<string, Item[]>();
      for (const att of existing) {
        const key = getAttachmentRoleKey(att);
        if (!key) {
          idsToDelete.push(att.id);
          continue;
        }
        const bucket = remainingExistingByRole.get(key) || [];
        bucket.push(att);
        remainingExistingByRole.set(key, bucket);
      }

      for (const desired of desiredItems) {
        const key = getAttachmentRoleKey(desired);
        const bucket = key ? remainingExistingByRole.get(key) : undefined;
        const match = bucket?.shift();
        if (match) {
          updatesByItemId.set(match.id, desired);
        } else {
          itemsToAdd.push(desired);
        }
      }

      for (const leftoverList of remainingExistingByRole.values()) {
        for (const leftover of leftoverList) {
          idsToDelete.push(leftover.id);
        }
      }
    });

    if (updatesByItemId.size > 0) {
      try {
        await OBR.scene.items.updateItems(Array.from(updatesByItemId.keys()), (mutableItems) => {
          for (const item of mutableItems) {
            const desired = updatesByItemId.get(item.id);
            if (desired) {
              applyDesiredPropsToExistingItem(item, desired);
            }
          }
        });
      } catch (err) {
        console.warn('[Reverie OBR] Failed updating vital attachments, rebuilding affected items:', err);
        for (const [oldId, desired] of updatesByItemId.entries()) {
          idsToDelete.push(oldId);
          itemsToAdd.push(desired);
        }
      }
    }

    // Add new attachments BEFORE removing replaced ones so no blank intermediate frame renders
    if (itemsToAdd.length > 0) {
      await OBR.scene.items.addItems(itemsToAdd);
    }

    if (idsToDelete.length > 0) {
      try {
        await OBR.scene.items.deleteItems(Array.from(new Set(idsToDelete)));
      } catch (err) {
        console.warn('[Reverie OBR] Failed deleting obsolete vital attachments:', err);
      }
    }
  } catch (err) {
    console.warn('[Reverie OBR] Failed syncing canvas token vitals:', err);
  } finally {
    syncInFlight = false;
    if (pendingSyncArgs) {
      const next = pendingSyncArgs;
      pendingSyncArgs = null;
      await syncCanvasTokenVitals(
        next.vitalsByCharId,
        next.force,
        next.themeColors,
        next.universalPosition,
        next.combatOutlineByEntityId
      );
    }
  }
}

export async function removeCanvasVitalsForToken(tokenId: string): Promise<void> {
  if (!OBR.isAvailable || !OBR.isReady) return;
  const isSceneReady = await OBR.scene.isReady();
  if (!isSceneReady) return;

  const items = await OBR.scene.items.getItems();
  const idsToDelete = items
    .filter((item) => readVitalBarMeta(item)?.tokenId === tokenId)
    .map((item) => item.id);

  if (idsToDelete.length > 0) {
    await OBR.scene.items.deleteItems(idsToDelete);
  }
}

function buildEmptySlotCommands(): PathCommand[] {
  const cmds: PathCommand[] = [];
  pushRectCommands(cmds, 0, 0, 1, 1);
  return cmds;
}

export function buildTokenVitalItems(
  token: Image,
  link: TokenCharacterLink,
  snapshot: ObrVitalsSnapshot | undefined,
  bounds: {
    min: { x: number; y: number };
    max: { x: number; y: number };
    center: { x: number; y: number };
    width: number;
    height: number;
  },
  _gridDpi: number,
  signature: string,
  themeColors: ThemeColors,
  universalPosition: VitalsBarPosition = 'bottom',
  combatOutline: CombatTokenOutline = 'none'
): Item[] {
  const minDim = Math.max(48, Math.min(bounds.width, bounds.height));
  const u = Math.max(0.45, minDim / 150);

  const items: Item[] = [];
  let signatureAttached = false;
  const consumeSignature = (): string | undefined => {
    if (signatureAttached) return undefined;
    signatureAttached = true;
    return signature;
  };

  // Combat turn outline (active = green, unacted this round = cyan, otherwise hidden)
  const outlineCommands: PathCommand[] = [];
  const outlineRadius = Math.min(bounds.width, bounds.height) * 0.08;
  pushRoundedRectCommands(outlineCommands, 0, 0, bounds.width, bounds.height, outlineRadius);
  const outlineColor = combatOutline === 'active' ? '#22c55e' : '#22d3ee';
  const showOutline = combatOutline !== 'none';

  items.push(
    buildPath()
      .commands(outlineCommands)
      .position({ x: bounds.min.x, y: bounds.min.y })
      .fillColor('#000000')
      .fillOpacity(0)
      .strokeColor(outlineColor)
      .strokeOpacity(showOutline ? 0.96 : 0)
      .strokeWidth(showOutline ? Math.max(2.5, 4.2 * u) : 0)
      .layer('ATTACHMENT')
      .attachedTo(token.id)
      .disableAttachmentBehavior(['ROTATION', 'SCALE'])
      .locked(true)
      .disableHit(true)
      .visible(token.visible && showOutline)
      .zIndex(0)
      .metadata({
        [VITAL_BAR_META_KEY]: {
          tokenId: token.id,
          part: 'combat_outline',
          slot: 'combat_outline',
          signature: consumeSignature(),
        } satisfies VitalBarAttachmentMeta,
      })
      .build()
  );

  if (!link.showVitals || !snapshot) {
    return items;
  }

  // Canvas bars show only VG and SN (DP is in panel breakdown; AP is a compact corner counter)
  const bars = formatCanvasVitalsForToken(snapshot);
  const cardSurface = parseCssColorForCanvas(themeColors.surface, '#1d1f25', 1);
  const cardBorder = parseCssColorForCanvas(themeColors.border, '#3a3e47', 1);

  // Per-bar horizontal row: [ thin sheet card wrapping ONLY the bar ]  [7/6]
  const outerInsetX = Math.max(3 * u, bounds.width * 0.042);
  const outerInsetY = Math.max(2.5 * u, bounds.height * 0.036);
  const rowWidth = Math.max(32, bounds.width - outerInsetX * 2);
  const rowLeft = bounds.center.x - rowWidth / 2;

  const valueWidth = Math.min(46 * u, Math.max(28 * u, rowWidth * 0.30));
  const valueGap = Math.max(2 * u, rowWidth * 0.02);

  const cardWidth = Math.max(22, rowWidth - valueWidth - valueGap);
  const cardLeft = rowLeft;
  const valueLeft = cardLeft + cardWidth + valueGap;

  const cardPadX = Math.max(1.8 * u, 2.5 * u);
  const cardPadY = Math.max(1.6 * u, 2.0 * u);
  const trackWidth = Math.max(14, cardWidth - cardPadX * 2);
  const trackLeft = cardLeft + cardPadX;

  const barHeight = Math.min(5.8 * u, bounds.height * 0.052);
  const barCardHeight = barHeight + cardPadY * 2;
  const sheetCardRadius = Math.min(barCardHeight * 0.38, 3.8 * u);
  const rowGap = Math.max(2.2 * u, 2.8 * u);
  const totalStackHeight =
    bars.length * barCardHeight + Math.max(0, bars.length - 1) * rowGap;

  const effectivePosition = resolveEffectiveVitalsPosition(link, universalPosition);
  const stackTop =
    effectivePosition === 'top'
      ? bounds.min.y + outerInsetY
      : bounds.max.y - outerInsetY - totalStackHeight;

  const valueFontSize = Math.min(13.5 * u, Math.max(10.5 * u, barCardHeight * 1.18));
  const labelBoxHeight = Math.max(barCardHeight, valueFontSize * 1.35);

  bars.forEach((bar, rowIdx) => {
    const barCardTop = stackTop + rowIdx * (barCardHeight + rowGap);
    const trackTop = barCardTop + cardPadY;
    const textBoxTop = barCardTop + (barCardHeight - labelBoxHeight) / 2;

    // 1. Thin card wrapping ONLY this bar track — visually identical to sheet cards
    const barCardCommands: PathCommand[] = [];
    pushRoundedRectCommands(barCardCommands, 0, 0, cardWidth, barCardHeight, sheetCardRadius);
    items.push(
      buildPath()
        .commands(barCardCommands)
        .position({ x: cardLeft, y: barCardTop })
        .fillColor(cardSurface.hex)
        .fillOpacity(cardSurface.alpha)
        .strokeColor(cardBorder.hex)
        .strokeOpacity(cardBorder.alpha)
        .strokeWidth(Math.max(0.8, 0.95 * u))
        .layer('ATTACHMENT')
        .attachedTo(token.id)
        .disableAttachmentBehavior(['ROTATION', 'SCALE'])
        .locked(true)
        .disableHit(true)
        .visible(token.visible)
        .zIndex(1)
        .metadata({
          [VITAL_BAR_META_KEY]: {
            tokenId: token.id,
            part: 'backdrop',
            slot: 'backdrop',
            vitalKey: bar.kind,
            signature: consumeSignature(),
          } satisfies VitalBarAttachmentMeta,
        })
        .build()
    );

    // 2. Fixed segment layers (unfilled + primary fill + secondary TVG/overflow fill)
    // Keeping deterministic slots ensures single-call atomic updates with zero flicker and guaranteed overflow z-order.
    const unfilledCommands: PathCommand[] = [];
    const primaryCommands: PathCommand[] = [];
    let primaryColor = bar.segmentColor;
    const secondaryCommands: PathCommand[] = [];
    let secondaryColor =
      bar.kind === 'vigor'
        ? TVG_SEGMENT_HEX
        : bar.current >= bar.max * 2
          ? '#9333ea'
          : '#a855f7';

    if (!bar.useContinuousFallback && bar.segments.length > 0) {
      const segCount = bar.segments.length;
      const segGap = Math.max(0.9 * u, Math.min(1.8 * u, trackWidth * 0.018));
      const segWidth = Math.max(1.2 * u, (trackWidth - segGap * (segCount - 1)) / segCount);
      const segRadius = Math.min(barHeight * 0.16, segWidth * 0.25, 1.15 * u);

      bar.segments.forEach((seg, segIdx) => {
        const sx = segIdx * (segWidth + segGap);
        if (!seg.filled) {
          pushRoundedRectCommands(unfilledCommands, sx, 0, segWidth, barHeight, segRadius);
        } else if (seg.isTemporary || seg.isOverflow) {
          secondaryColor = seg.color;
          pushRoundedRectCommands(secondaryCommands, sx, 0, segWidth, barHeight, segRadius);
        } else {
          primaryColor = seg.color;
          pushRoundedRectCommands(primaryCommands, sx, 0, segWidth, barHeight, segRadius);
        }
      });
    } else if (bar.kind === 'vigor' && bar.tvg > 0) {
      const segRadius = Math.min(barHeight * 0.16, 1.15 * u);
      const baseShare = (bar.max / bar.totalBars) * trackWidth;
      const tvgShare = (bar.tvg / bar.totalBars) * trackWidth - 1 * u;
      pushRoundedRectCommands(unfilledCommands, 0, 0, baseShare, barHeight, segRadius);
      if (bar.fillRatio > 0) {
        pushRoundedRectCommands(
          primaryCommands,
          0,
          0,
          baseShare * bar.fillRatio,
          barHeight,
          segRadius
        );
      }
      if (tvgShare > 0) {
        secondaryColor = TVG_SEGMENT_HEX;
        pushRoundedRectCommands(
          secondaryCommands,
          baseShare + 1 * u,
          0,
          tvgShare,
          barHeight,
          segRadius
        );
      }
    } else {
      const segRadius = Math.min(barHeight * 0.16, 1.15 * u);
      pushRoundedRectCommands(unfilledCommands, 0, 0, trackWidth, barHeight, segRadius);
      if (bar.fillRatio > 0) {
        pushRoundedRectCommands(
          primaryCommands,
          0,
          0,
          trackWidth * bar.fillRatio,
          barHeight,
          segRadius
        );
      }
      if (bar.kind === 'strain' && bar.overflowRatio > 0) {
        secondaryColor = bar.current >= bar.max * 2 ? '#9333ea' : '#a855f7';
        pushRoundedRectCommands(
          secondaryCommands,
          0,
          0,
          trackWidth * bar.overflowRatio,
          barHeight,
          segRadius
        );
      }
    }

    const hasUnfilled = unfilledCommands.length > 0;
    items.push(
      buildPath()
        .commands(hasUnfilled ? unfilledCommands : buildEmptySlotCommands())
        .position({ x: trackLeft, y: trackTop })
        .fillColor(UNFILLED_SEGMENT_HEX)
        .fillOpacity(hasUnfilled ? 0.5 : 0)
        .strokeOpacity(0)
        .strokeWidth(0)
        .layer('ATTACHMENT')
        .attachedTo(token.id)
        .disableAttachmentBehavior(['ROTATION', 'SCALE'])
        .locked(true)
        .disableHit(true)
        .visible(token.visible && hasUnfilled)
        .zIndex(2)
        .metadata({
          [VITAL_BAR_META_KEY]: {
            tokenId: token.id,
            part: 'unfilled',
            slot: 'unfilled',
            vitalKey: bar.kind,
          } satisfies VitalBarAttachmentMeta,
        })
        .build()
    );

    const hasPrimary = primaryCommands.length > 0;
    items.push(
      buildPath()
        .commands(hasPrimary ? primaryCommands : buildEmptySlotCommands())
        .position({ x: trackLeft, y: trackTop })
        .fillColor(primaryColor)
        .fillOpacity(hasPrimary ? 1 : 0)
        .strokeOpacity(0)
        .strokeWidth(0)
        .layer('ATTACHMENT')
        .attachedTo(token.id)
        .disableAttachmentBehavior(['ROTATION', 'SCALE'])
        .locked(true)
        .disableHit(true)
        .visible(token.visible && hasPrimary)
        .zIndex(3)
        .metadata({
          [VITAL_BAR_META_KEY]: {
            tokenId: token.id,
            part: 'fill',
            slot: 'fill_primary',
            vitalKey: bar.kind,
            fillColor: primaryColor,
          } satisfies VitalBarAttachmentMeta,
        })
        .build()
    );

    const hasSecondary = secondaryCommands.length > 0;
    items.push(
      buildPath()
        .commands(hasSecondary ? secondaryCommands : buildEmptySlotCommands())
        .position({ x: trackLeft, y: trackTop })
        .fillColor(secondaryColor)
        .fillOpacity(hasSecondary ? 1 : 0)
        .strokeOpacity(0)
        .strokeWidth(0)
        .layer('ATTACHMENT')
        .attachedTo(token.id)
        .disableAttachmentBehavior(['ROTATION', 'SCALE'])
        .locked(true)
        .disableHit(true)
        .visible(token.visible && hasSecondary)
        .zIndex(4)
        .metadata({
          [VITAL_BAR_META_KEY]: {
            tokenId: token.id,
            part: 'fill',
            slot: 'fill_secondary',
            vitalKey: bar.kind,
            fillColor: secondaryColor,
          } satisfies VitalBarAttachmentMeta,
        })
        .build()
    );

    // 3. Value text (e.g. 7/6 when TVG active) OUTSIDE to the right of the bar card — Lora, no outline
    items.push(
      buildCanvasTextAttachment({
        token,
        x: valueLeft,
        y: textBoxTop,
        width: valueWidth,
        height: labelBoxHeight,
        text: bar.valueText,
        fontFamily: OBR_CANVAS_VALUE_FONT,
        fontSize: valueFontSize,
        fillColor: bar.valueColor,
        align: 'RIGHT',
        zIndex: 5,
        meta: {
          tokenId: token.id,
          part: 'value',
          slot: 'value',
          vitalKey: bar.kind,
        },
      })
    );
  });

  // Compact AP corner counter box using matching rounded sheet card background & state border (no text outline)
  if (link.showAp && (snapshot.apMax > 0 || snapshot.ap > 0)) {
    const ap = formatApCornerCounter(snapshot);
    const badgeW = Math.min(bounds.width * 0.28, Math.max(21 * u, bounds.width * 0.21));
    const badgeH = Math.min(bounds.height * 0.13, Math.max(11 * u, bounds.height * 0.105));
    const badgeX = bounds.max.x - outerInsetX - badgeW;
    const badgeY =
      effectivePosition === 'top'
        ? bounds.max.y - outerInsetY - badgeH
        : bounds.min.y + outerInsetY;

    const badgeCommands: PathCommand[] = [];
    pushRoundedRectCommands(badgeCommands, 0, 0, badgeW, badgeH, Math.min(badgeH * 0.35, 3.4 * u));

    const badgeBorderColor = ap.value === ap.max ? cardBorder.hex : ap.borderColor;
    const badgeBorderOpacity = ap.value === ap.max ? cardBorder.alpha : 0.95;

    items.push(
      buildPath()
        .commands(badgeCommands)
        .position({ x: badgeX, y: badgeY })
        .fillColor(cardSurface.hex)
        .fillOpacity(cardSurface.alpha)
        .strokeColor(badgeBorderColor)
        .strokeOpacity(badgeBorderOpacity)
        .strokeWidth(Math.max(0.8, 0.95 * u))
        .layer('ATTACHMENT')
        .attachedTo(token.id)
        .disableAttachmentBehavior(['ROTATION', 'SCALE'])
        .locked(true)
        .disableHit(true)
        .visible(token.visible)
        .zIndex(6)
        .metadata({
          [VITAL_BAR_META_KEY]: {
            tokenId: token.id,
            part: 'ap_badge',
            slot: 'ap_badge',
            vitalKey: 'ap',
          } satisfies VitalBarAttachmentMeta,
        })
        .build(),
      buildCanvasTextAttachment({
        token,
        x: badgeX,
        y: badgeY,
        width: badgeW,
        height: badgeH,
        text: ap.labelText,
        fontFamily: OBR_CANVAS_VALUE_FONT,
        fontSize: Math.min(7.8 * u, badgeH * 0.68),
        fillColor: ap.textColor,
        align: 'CENTER',
        zIndex: 7,
        meta: {
          tokenId: token.id,
          part: 'ap_text',
          slot: 'ap_text',
          vitalKey: 'ap',
        },
      })
    );
  }

  return items;
}
