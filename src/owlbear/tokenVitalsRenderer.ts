import OBR, {
  Command,
  buildPath,
  buildText,
  type Image,
  type Item,
  type PathCommand,
} from '@owlbear-rodeo/sdk';
import { TOKEN_LINK_META_KEY, VITAL_BAR_META_KEY } from './constants';
import type { ObrVitalsSnapshot, TokenCharacterLink, VitalBarAttachmentMeta } from './types';
import {
  TVG_SEGMENT_HEX,
  computeVitalsSignature,
  formatApCornerCounter,
  formatCanvasVitalsForToken,
} from './vitalsFormatter';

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

function pushChamferedRectCommands(
  commands: PathCommand[],
  x: number,
  y: number,
  width: number,
  height: number,
  cut: number
): void {
  if (width <= 0 || height <= 0) return;
  const c = Math.max(0, Math.min(cut, width * 0.25, height * 0.3));
  commands.push(
    [Command.MOVE, x + c, y],
    [Command.LINE, x + width - c, y],
    [Command.LINE, x + width, y + c],
    [Command.LINE, x + width, y + height - c],
    [Command.LINE, x + width - c, y + height],
    [Command.LINE, x + c, y + height],
    [Command.LINE, x, y + height - c],
    [Command.LINE, x, y + c],
    [Command.CLOSE]
  );
}

export function readTokenLink(item: Item): TokenCharacterLink | null {
  const raw = item.metadata?.[TOKEN_LINK_META_KEY];
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<TokenCharacterLink>;
  if (typeof candidate.characterId !== 'string' || !candidate.characterId) return null;
  return {
    characterId: candidate.characterId,
    characterName: typeof candidate.characterName === 'string' ? candidate.characterName : 'Character',
    entityKind: candidate.entityKind === 'npc' ? 'npc' : 'character',
    partyId: typeof candidate.partyId === 'string' ? candidate.partyId : undefined,
    showVitals: candidate.showVitals !== false,
    showAp: Boolean(candidate.showAp),
    position: candidate.position === 'top' ? 'top' : 'bottom',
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

let syncInFlight = false;
let pendingSyncArgs: {
  vitalsByCharId: Map<string, ObrVitalsSnapshot>;
  force?: boolean;
} | null = null;

export async function syncCanvasTokenVitals(
  vitalsByCharId: Map<string, ObrVitalsSnapshot>,
  force = false
): Promise<void> {
  if (!OBR.isAvailable || !OBR.isReady) return;

  if (syncInFlight) {
    pendingSyncArgs = { vitalsByCharId, force: force || pendingSyncArgs?.force };
    return;
  }

  syncInFlight = true;
  try {
    const isSceneReady = await OBR.scene.isReady();
    if (!isSceneReady) return;

    const [items, gridDpi] = await Promise.all([
      OBR.scene.items.getItems(),
      OBR.scene.grid.getDpi(),
    ]);

    const tokenById = new Map<string, Image>();
    const existingAttachmentsByToken = new Map<string, Item[]>();

    for (const item of items) {
      if (item.type === 'IMAGE') {
        tokenById.set(item.id, item as Image);
      }
      const barMeta = readVitalBarMeta(item);
      if (barMeta) {
        const list = existingAttachmentsByToken.get(barMeta.tokenId) || [];
        list.push(item);
        existingAttachmentsByToken.set(barMeta.tokenId, list);
      }
    }

    const idsToDelete: string[] = [];
    const itemsToAdd: Item[] = [];

    // 1. Clean up orphaned vital attachments (deleted tokens, unlinked tokens, or hidden vitals)
    for (const [tokenId, attachments] of existingAttachmentsByToken.entries()) {
      const token = tokenById.get(tokenId);
      const link = token ? readTokenLink(token) : null;
      if (!token || !link || !link.showVitals) {
        for (const att of attachments) {
          idsToDelete.push(att.id);
        }
      }
    }

    // 2. Build / refresh standalone inside-token vital bars + AP corner counter
    for (const token of tokenById.values()) {
      const link = readTokenLink(token);
      if (!link || !link.showVitals) continue;

      const snapshot = vitalsByCharId.get(link.characterId);
      if (!snapshot) continue;

      const bounds = await OBR.scene.items.getItemBounds([token.id]);
      const boundsKey = `${Math.round(bounds.width)}x${Math.round(bounds.height)}@${gridDpi}`;
      const signature = computeVitalsSignature(snapshot, link, boundsKey);

      const existing = existingAttachmentsByToken.get(token.id) || [];
      const existingSigItem = existing.find((att) => Boolean(readVitalBarMeta(att)?.signature));
      const existingSig = existingSigItem ? readVitalBarMeta(existingSigItem)?.signature : undefined;

      if (!force && existing.length > 0 && existingSig === signature) {
        continue;
      }

      for (const att of existing) {
        idsToDelete.push(att.id);
      }

      const built = buildTokenVitalItems(token, link, snapshot, bounds, signature);
      itemsToAdd.push(...built);
    }

    if (idsToDelete.length > 0) {
      await OBR.scene.items.deleteItems(Array.from(new Set(idsToDelete)));
    }
    if (itemsToAdd.length > 0) {
      await OBR.scene.items.addItems(itemsToAdd);
    }
  } finally {
    syncInFlight = false;
    if (pendingSyncArgs) {
      const next = pendingSyncArgs;
      pendingSyncArgs = null;
      await syncCanvasTokenVitals(next.vitalsByCharId, next.force);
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

function buildTokenVitalItems(
  token: Image,
  link: TokenCharacterLink,
  snapshot: ObrVitalsSnapshot,
  bounds: {
    min: { x: number; y: number };
    max: { x: number; y: number };
    center: { x: number; y: number };
    width: number;
    height: number;
  },
  signature: string
): Item[] {
  // Canvas bars show only VG and SN (DP is visible in breakdown; AP is a corner counter)
  const bars = formatCanvasVitalsForToken(snapshot);
  const minDim = Math.max(48, Math.min(bounds.width, bounds.height));
  const u = Math.max(0.45, minDim / 150);

  // Position strictly inside token bounds with inset padding
  const insetX = Math.max(4 * u, bounds.width * 0.06);
  const insetY = Math.max(3.5 * u, bounds.height * 0.05);
  const trackWidth = Math.max(16, bounds.width - insetX * 2);
  const barLeft = bounds.center.x - trackWidth / 2;

  const labelRowHeight = Math.min(9.5 * u, bounds.height * 0.09);
  const labelToBarGap = 1.5 * u;
  const barHeight = Math.min(5.5 * u, bounds.height * 0.055);
  const rowHeight = labelRowHeight + labelToBarGap + barHeight;
  const rowGap = 2.5 * u;
  const totalBarsHeight =
    bars.length * rowHeight + Math.max(0, bars.length - 1) * rowGap;

  const barsTop =
    link.position === 'top'
      ? bounds.min.y + insetY
      : bounds.max.y - insetY - totalBarsHeight;

  const basePos = { x: barLeft, y: barsTop };

  const unfilledCommands: PathCommand[] = [];
  const colorCommands = new Map<string, PathCommand[]>();
  const addFillRect = (color: string, x: number, y: number, w: number, h: number) => {
    let list = colorCommands.get(color);
    if (!list) {
      list = [];
      colorCommands.set(color, list);
    }
    pushRectCommands(list, x, y, w, h);
  };

  const textItems: Item[] = [];
  const strokeWidth = Math.max(0.8, 1.15 * u);
  const textStrokeWidth = Math.max(1.4, 2.5 * u);
  const fontSize = Math.min(8.5 * u, labelRowHeight * 0.92);

  bars.forEach((bar, rowIdx) => {
    const rowTop = rowIdx * (rowHeight + rowGap);
    const barTop = rowTop + labelRowHeight + labelToBarGap;

    if (!bar.useContinuousFallback && bar.segments.length > 0) {
      const segCount = bar.segments.length;
      const segGap = Math.max(0.8 * u, Math.min(2 * u, trackWidth * 0.015));
      const segWidth = Math.max(1.2 * u, (trackWidth - segGap * (segCount - 1)) / segCount);

      bar.segments.forEach((seg, segIdx) => {
        const sx = segIdx * (segWidth + segGap);
        if (seg.filled) {
          addFillRect(seg.color, sx, barTop, segWidth, barHeight);
        } else {
          pushRectCommands(unfilledCommands, sx, barTop, segWidth, barHeight);
        }
      });
    } else {
      if (bar.kind === 'vigor' && bar.tvg > 0) {
        const baseShare = (bar.max / bar.totalBars) * trackWidth;
        const tvgShare = (bar.tvg / bar.totalBars) * trackWidth - 1 * u;
        pushRectCommands(unfilledCommands, 0, barTop, baseShare, barHeight);
        addFillRect(bar.segmentColor, 0, barTop, baseShare * bar.fillRatio, barHeight);
        if (tvgShare > 0) {
          addFillRect(TVG_SEGMENT_HEX, baseShare + 1 * u, barTop, tvgShare, barHeight);
        }
      } else {
        pushRectCommands(unfilledCommands, 0, barTop, trackWidth, barHeight);
        addFillRect(bar.segmentColor, 0, barTop, trackWidth * bar.fillRatio, barHeight);
      }
    }

    // Standalone outlined label (VG / SN)
    textItems.push(
      buildText()
        .position({ x: barLeft, y: barsTop + rowTop })
        .width(trackWidth)
        .height(labelRowHeight)
        .textType('PLAIN')
        .plainText(bar.shortLabel)
        .fontFamily('Cinzel, Georgia, serif')
        .fontSize(fontSize)
        .fontWeight(700)
        .lineHeight(1)
        .padding(0)
        .textAlign('LEFT')
        .textAlignVertical('MIDDLE')
        .fillColor(bar.titleColor)
        .fillOpacity(1)
        .strokeColor('#090a0f')
        .strokeOpacity(0.96)
        .strokeWidth(textStrokeWidth)
        .layer('ATTACHMENT')
        .attachedTo(token.id)
        .disableAttachmentBehavior(['ROTATION', 'SCALE'])
        .locked(true)
        .disableHit(true)
        .visible(token.visible)
        .zIndex(4)
        .metadata({
          [VITAL_BAR_META_KEY]: {
            tokenId: token.id,
            part: 'label',
            vitalKey: bar.kind,
          } satisfies VitalBarAttachmentMeta,
        })
        .build()
    );

    // Standalone outlined value (e.g. 5+2/6 or -2/6)
    textItems.push(
      buildText()
        .position({ x: barLeft, y: barsTop + rowTop })
        .width(trackWidth)
        .height(labelRowHeight)
        .textType('PLAIN')
        .plainText(bar.valueText)
        .fontFamily('system-ui, -apple-system, sans-serif')
        .fontSize(fontSize)
        .fontWeight(700)
        .lineHeight(1)
        .padding(0)
        .textAlign('RIGHT')
        .textAlignVertical('MIDDLE')
        .fillColor(bar.valueColor)
        .fillOpacity(1)
        .strokeColor('#090a0f')
        .strokeOpacity(0.96)
        .strokeWidth(textStrokeWidth)
        .layer('ATTACHMENT')
        .attachedTo(token.id)
        .disableAttachmentBehavior(['ROTATION', 'SCALE'])
        .locked(true)
        .disableHit(true)
        .visible(token.visible)
        .zIndex(4)
        .metadata({
          [VITAL_BAR_META_KEY]: {
            tokenId: token.id,
            part: 'value',
            vitalKey: bar.kind,
          } satisfies VitalBarAttachmentMeta,
        })
        .build()
    );
  });

  const items: Item[] = [];
  let signatureAttached = false;
  const consumeSignature = (): string | undefined => {
    if (signatureAttached) return undefined;
    signatureAttached = true;
    return signature;
  };

  if (unfilledCommands.length > 0) {
    items.push(
      buildPath()
        .commands(unfilledCommands)
        .position(basePos)
        .fillColor('#0b0d12')
        .fillOpacity(0.72)
        .strokeColor('#090a0f')
        .strokeOpacity(0.95)
        .strokeWidth(strokeWidth)
        .layer('ATTACHMENT')
        .attachedTo(token.id)
        .disableAttachmentBehavior(['ROTATION', 'SCALE'])
        .locked(true)
        .disableHit(true)
        .visible(token.visible)
        .zIndex(2)
        .metadata({
          [VITAL_BAR_META_KEY]: {
            tokenId: token.id,
            part: 'unfilled',
            signature: consumeSignature(),
          } satisfies VitalBarAttachmentMeta,
        })
        .build()
    );
  }

  for (const [color, cmds] of colorCommands.entries()) {
    if (cmds.length === 0) continue;
    items.push(
      buildPath()
        .commands(cmds)
        .position(basePos)
        .fillColor(color)
        .fillOpacity(1)
        .strokeColor('#090a0f')
        .strokeOpacity(0.95)
        .strokeWidth(strokeWidth)
        .layer('ATTACHMENT')
        .attachedTo(token.id)
        .disableAttachmentBehavior(['ROTATION', 'SCALE'])
        .locked(true)
        .disableHit(true)
        .visible(token.visible)
        .zIndex(3)
        .metadata({
          [VITAL_BAR_META_KEY]: {
            tokenId: token.id,
            part: 'fill',
            fillColor: color,
            signature: consumeSignature(),
          } satisfies VitalBarAttachmentMeta,
        })
        .build()
    );
  }

  // AP corner counter (positioned inside the opposite right corner so it never overlaps bars)
  if (link.showAp && (snapshot.apMax > 0 || snapshot.ap > 0)) {
    const ap = formatApCornerCounter(snapshot);
    const badgeW = Math.min(bounds.width * 0.42, Math.max(28 * u, bounds.width * 0.28));
    const badgeH = Math.min(bounds.height * 0.18, Math.max(12.5 * u, bounds.height * 0.13));
    const badgeX = bounds.max.x - insetX - badgeW;
    const badgeY =
      link.position === 'top'
        ? bounds.max.y - insetY - badgeH
        : bounds.min.y + insetY;

    const badgeCommands: PathCommand[] = [];
    pushChamferedRectCommands(badgeCommands, 0, 0, badgeW, badgeH, 2.5 * u);

    items.push(
      buildPath()
        .commands(badgeCommands)
        .position({ x: badgeX, y: badgeY })
        .fillColor('#0b0d12')
        .fillOpacity(0.88)
        .strokeColor(ap.borderColor)
        .strokeOpacity(0.95)
        .strokeWidth(Math.max(1, 1.4 * u))
        .layer('ATTACHMENT')
        .attachedTo(token.id)
        .disableAttachmentBehavior(['ROTATION', 'SCALE'])
        .locked(true)
        .disableHit(true)
        .visible(token.visible)
        .zIndex(5)
        .metadata({
          [VITAL_BAR_META_KEY]: {
            tokenId: token.id,
            part: 'ap_badge',
            vitalKey: 'ap',
            signature: consumeSignature(),
          } satisfies VitalBarAttachmentMeta,
        })
        .build(),
      buildText()
        .position({ x: badgeX, y: badgeY })
        .width(badgeW)
        .height(badgeH)
        .textType('PLAIN')
        .plainText(ap.labelText)
        .fontFamily('system-ui, -apple-system, sans-serif')
        .fontSize(Math.min(8.2 * u, badgeH * 0.64))
        .fontWeight(700)
        .lineHeight(1)
        .padding(0)
        .textAlign('CENTER')
        .textAlignVertical('MIDDLE')
        .fillColor(ap.textColor)
        .fillOpacity(1)
        .strokeColor('#090a0f')
        .strokeOpacity(0.95)
        .strokeWidth(Math.max(1.1, 1.8 * u))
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
            part: 'ap_text',
            vitalKey: 'ap',
          } satisfies VitalBarAttachmentMeta,
        })
        .build()
    );
  }

  // Ensure signature is guaranteed on at least one item
  if (!signatureAttached && textItems.length > 0) {
    const firstMeta = textItems[0].metadata[VITAL_BAR_META_KEY] as VitalBarAttachmentMeta;
    textItems[0].metadata[VITAL_BAR_META_KEY] = { ...firstMeta, signature };
  }

  items.push(...textItems);
  return items;
}
